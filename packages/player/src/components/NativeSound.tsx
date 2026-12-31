import { useCallback, useEffect, useRef } from 'react';

import type { SoundProps } from '@nuclearplayer/hifi';

import {
  handleAndroidAutoPlayEvent,
  installAndroidAutoPlayFallback,
} from '../services/androidMediaBridge';
import { recordNativeFailure } from '../services/diagnostics';
import { Logger } from '../services/logger';
import {
  getPreampDb,
  isBitPerfectMode,
  useMobileEnhancementsStore,
} from '../services/mobileEnhancements';
import { nativeDspWiringFor } from '../services/nativeDsp';
import { consumeRestoredPausedNativeSession } from '../services/nativePlaybackRestore';
import {
  applyNativeTrackChange,
  buildNativeQueueWindow,
  NATIVE_QUEUE_LOOKAHEAD,
  nativeQueueWindowSignature,
} from '../services/nativeQueue';
import { playbackSettings } from '../services/playbackSettings';
import { isRequestBlocked, StrictOfflineError } from '../services/privacyGuard';
import { describeRequestUrl } from '../services/privacyLog';
import {
  configureNativeUsbExclusive,
  readUsbExclusiveSettings,
} from '../services/usbExclusive';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';

/**
 * Native Android audio output (Media3/ExoPlayer inside SonariumMediaService).
 *
 * Implements the same prop contract as hifi's <Sound> (HTML5 audio element),
 * but audio itself plays natively: background playback survives activity
 * teardown, audio focus / system media controls are handled by the service.
 * The WebView remains the owner of the queue and of all playback logic.
 */
// A play request is only a request; the UI must wait for native confirmation
// (a native state event or playbackIsPlaying()) before treating it as playing.
const NATIVE_PLAY_CONFIRM_TIMEOUT_MS = 4_000;

const finiteOrZero = (value: number): number =>
  Number.isFinite(value) ? value : 0;

export const nativePlaybackAvailable = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.SonariumAndroid?.playbackSetSource === 'function';

export const NativeSound: React.FC<SoundProps> = ({
  src,
  status,
  seek,
  seekVersion,
  volume,
  onTimeUpdate,
  onEnd,
  onCanPlay,
  onError,
}) => {
  const eventsRef = useRef({ onTimeUpdate, onEnd, onCanPlay, onError });
  eventsRef.current = { onTimeUpdate, onEnd, onCanPlay, onError };
  const sourceSetAtRef = useRef(0);
  const sourceReadyRef = useRef(false);
  const playStartedAtRef = useRef(0);
  // Last transport state known to be reflected by the native service. Used so
  // native-origin state events are not echoed back as commands; an echoed
  // pause arriving after a quick resume made the media key look ignored.
  const nativeStatusRef = useRef<'playing' | 'paused' | null>(null);
  const playConfirmTimerRef = useRef<number | null>(null);
  // Queue sync bookkeeping lives in refs so a new src object with the same url
  // (or any effect re-run) does not look like a source swap and re-seek.
  const lastWindowSignatureRef = useRef<string | null>(null);
  const syncedUrlRef = useRef<string | null>(null);
  const syncedItemIdRef = useRef<string | null>(null);
  // Set when ExoPlayer ends a source that the JS side restarts in place
  // (repeat-one / repeat-all single item). The next seek restarts playback.
  const restartAfterEndRef = useRef(false);
  // Last source URL rejected by strict offline, so the error is reported once.
  const blockedUrlRef = useRef<string | null>(null);

  const clearPlayConfirmTimer = useCallback(() => {
    if (playConfirmTimerRef.current !== null) {
      window.clearTimeout(playConfirmTimerRef.current);
      playConfirmTimerRef.current = null;
    }
  }, []);

  const armPlayConfirmTimer = useCallback(() => {
    clearPlayConfirmTimer();
    playConfirmTimerRef.current = window.setTimeout(() => {
      playConfirmTimerRef.current = null;
      if (useSoundStore.getState().status !== 'playing') {
        return;
      }
      let playing: boolean;
      try {
        playing = window.SonariumAndroid?.playbackIsPlaying?.() === true;
      } catch {
        playing = false;
      }
      if (playing) {
        return;
      }
      // The play request never became native playback (for example a denied
      // background foreground-service start). Revert the derived UI without
      // echoing a pause command that would cancel a delayed focus request.
      nativeStatusRef.current = 'paused';
      useSoundStore.getState().syncStatus('paused');
    }, NATIVE_PLAY_CONFIRM_TIMEOUT_MS);
  }, [clearPlayConfirmTimer]);

  const requestNativePlay = useCallback(
    (android: NonNullable<Window['SonariumAndroid']>) => {
      playStartedAtRef.current = Date.now();
      nativeStatusRef.current = 'playing';
      try {
        android.playbackPlay?.();
      } catch {
        nativeStatusRef.current = 'paused';
        useSoundStore.getState().syncStatus('paused');
        return;
      }
      armPlayConfirmTimer();
    },
    [armPlayConfirmTimer],
  );

  // Hand the current track and a small resolved lookahead to ExoPlayer. When
  // the bridge has no queue support, or the next url is not resolved, this
  // degrades to today's single-source behaviour.
  useEffect(() => {
    const android = window.SonariumAndroid;
    if (!android) {
      return;
    }

    const sync = (force: boolean): void => {
      const state = useQueueStore.getState();
      const item = state.getCurrentItem();
      if (!item || !src.url?.trim()) {
        return;
      }

      if (isRequestBlocked(src.url)) {
        if (blockedUrlRef.current !== src.url) {
          blockedUrlRef.current = src.url;
          syncedUrlRef.current = null;
          syncedItemIdRef.current = null;
          lastWindowSignatureRef.current = null;
          clearPlayConfirmTimer();
          nativeStatusRef.current = 'paused';
          try {
            if (android.playbackClearQueue) {
              android.playbackClearQueue();
            } else {
              android.playbackStop?.();
            }
          } catch {
            // bridge may be gone during reload
          }
          eventsRef.current.onError?.(
            new StrictOfflineError(describeRequestUrl(src.url).host),
          );
        }
        return;
      }
      blockedUrlRef.current = null;

      const srcChanged = syncedUrlRef.current !== src.url;
      const currentSourceChanged =
        srcChanged || syncedItemIdRef.current !== item.id;
      // A native auto advance changes the current queue item but leaves
      // src.url on the previous track until JS resolves the new one. Do not
      // rebuild a window from that stale url.
      if (!srcChanged && !force && syncedItemIdRef.current !== item.id) {
        restartAfterEndRef.current = false;
        return;
      }

      const window = buildNativeQueueWindow(
        state.items,
        state.currentIndex,
        src.url,
        {
          maxAhead: NATIVE_QUEUE_LOOKAHEAD,
          shuffleEnabled: playbackSettings.shuffleEnabled,
          repeatMode: playbackSettings.repeatMode,
        },
      );

      if (window && android.playbackSetQueue) {
        const signature = nativeQueueWindowSignature(window);
        if (!srcChanged && signature === lastWindowSignatureRef.current) {
          return;
        }
        try {
          android.playbackSetQueue(
            JSON.stringify(window.items),
            window.startIndex,
          );
        } catch {
          // Bridge may be gone during reload; retry on the next state change.
          return;
        }
        lastWindowSignatureRef.current = signature;
        syncedUrlRef.current = src.url;
        syncedItemIdRef.current = item.id;
        if (currentSourceChanged) {
          restartAfterEndRef.current = false;
          sourceSetAtRef.current = Date.now();
          sourceReadyRef.current = false;
          playStartedAtRef.current = Date.now();
        }
        const startMs = (src.startPositionSeconds ?? 0) * 1000;
        // Only apply the initial position when the source itself changed.
        // Queue/window resyncs keep the same source and must not jump a
        // resumed track back to its saved start position.
        if (currentSourceChanged && Number.isFinite(startMs) && startMs > 0) {
          try {
            android.playbackSeek?.(startMs);
          } catch {
            // bridge may be gone during reload
          }
        }
        // A source swap can arrive while the service is paused by the old
        // component teardown; keep the transport in step with the store. A
        // lookahead-only window resync must not re-request playback: that
        // could steal focus back while the service is paused for a call.
        if (
          currentSourceChanged &&
          useSoundStore.getState().status === 'playing'
        ) {
          requestNativePlay(android);
        }
        return;
      }

      if (!currentSourceChanged) {
        return;
      }
      try {
        android.playbackSetSource?.(
          src.url,
          (src.startPositionSeconds ?? 0) * 1000,
        );
      } catch {
        return;
      }
      syncedUrlRef.current = src.url;
      syncedItemIdRef.current = item.id;
      lastWindowSignatureRef.current = null;
      restartAfterEndRef.current = false;
      sourceSetAtRef.current = Date.now();
      sourceReadyRef.current = false;
      playStartedAtRef.current = Date.now();
      if (useSoundStore.getState().status === 'playing') {
        requestNativePlay(android);
      }
    };

    sync(true);
    const unsubscribe = useQueueStore.subscribe(() => sync(false));
    const unsubscribeSettings = useSettingsStore.subscribe(() => sync(false));
    return () => {
      unsubscribe();
      unsubscribeSettings();
    };
  }, [src, requestNativePlay, clearPlayConfirmTimer]);

  // Only tear the native queue down when the native engine itself unmounts
  // (engine switch or app teardown). Doing this on every src.url change
  // stopped the newly started track during transitions.
  useEffect(() => {
    const android = window.SonariumAndroid;
    if (!android) {
      return;
    }
    return () => {
      try {
        if (android.playbackClearQueue) {
          android.playbackClearQueue();
        } else {
          android.playbackStop?.();
        }
      } catch {
        // bridge may already be gone during reload
      }
    };
  }, []);

  // Play / pause mirror.
  useEffect(() => {
    const android = window.SonariumAndroid;
    if (!android) {
      return;
    }
    const restoredPaused = consumeRestoredPausedNativeSession(
      useSoundStore.getState().srcItemId,
    );
    if (status === 'playing') {
      if (nativeStatusRef.current === 'playing') {
        return;
      }
      requestNativePlay(android);
    } else if (status === 'paused' || status === 'stopped') {
      clearPlayConfirmTimer();
      if (nativeStatusRef.current === 'paused') {
        return;
      }
      nativeStatusRef.current = 'paused';
      // The service already owns this restored paused session; a pause command
      // would turn a transient focus loss into a user pause and cancel resume.
      if (status === 'paused' && restoredPaused) {
        return;
      }
      try {
        android.playbackPause?.();
      } catch {
        // bridge may be gone during reload
      }
    }
  }, [status, requestNativePlay, clearPlayConfirmTimer]);

  // Seek: only fires when the seek command version changes, mirroring hifi.
  // Version 0 is the initial store state, not a user seek; replaying it on
  // mount would seek a restored native session away from its live position.
  const appliedSeekVersionRef = useRef<number | undefined>(
    seekVersion === 0 ? 0 : undefined,
  );
  useEffect(() => {
    if (
      seekVersion === undefined ||
      seekVersion === appliedSeekVersionRef.current
    ) {
      return;
    }
    appliedSeekVersionRef.current = seekVersion;
    if (seek === undefined || !Number.isFinite(seek) || seek < 0) {
      restartAfterEndRef.current = false;
      return;
    }
    const android = window.SonariumAndroid;
    if (!android) {
      return;
    }
    try {
      android.playbackSeek?.(seek * 1000);
    } catch {
      return;
    }
    if (restartAfterEndRef.current) {
      restartAfterEndRef.current = false;
      if (useSoundStore.getState().status === 'playing') {
        requestNativePlay(android);
      }
    }
  }, [seekVersion, seek, requestNativePlay]);

  // Keep the native effects in step with the DSP settings.
  useEffect(() => {
    const push = () => {
      const state = useMobileEnhancementsStore.getState();
      const bitPerfect = isBitPerfectMode();
      // DSP bypass applies to the native engine as well; otherwise switching
      // to the default native path would silently keep EQ/bass/speed active.
      const eqBands = bitPerfect
        ? [0, 0, 0, 0, 0]
        : state.eqBands.map(finiteOrZero);
      const speed =
        !bitPerfect &&
        Number.isFinite(state.playbackSpeed) &&
        state.playbackSpeed > 0
          ? state.playbackSpeed
          : 1;
      window.SonariumAndroid?.playbackSetDsp?.(
        JSON.stringify(eqBands),
        bitPerfect ? 0 : finiteOrZero(state.bassBoostDb),
        bitPerfect ? 0 : finiteOrZero(state.loudnessBoostDb),
      );
      window.SonariumAndroid?.playbackSetSpeed?.(
        speed,
        Boolean(state.preservePitch),
      );
    };
    push();
    const unsubscribeDsp = useMobileEnhancementsStore.subscribe(push);
    const unsubscribeSettings = useSettingsStore.subscribe(push);
    return () => {
      unsubscribeDsp();
      unsubscribeSettings();
    };
  }, [src.url]);

  // Opt-in exclusive USB output config follows the same settings store as
  // the DSP settings. When the bridge lacks the call this is a no-op, so
  // older Android builds and desktop keep the default Android mixer path.
  useEffect(() => {
    const android = window.SonariumAndroid;
    if (!android) {
      return;
    }
    let lastSignature: string | null = null;
    const push = () => {
      const settings = readUsbExclusiveSettings();
      const signature = `${settings.enabled}:${settings.preferredDeviceId}`;
      if (signature === lastSignature) {
        return;
      }
      lastSignature = signature;
      configureNativeUsbExclusive(android, settings);
    };
    push();
    const unsubscribe = useSettingsStore.subscribe(push);
    return () => unsubscribe();
  }, []);

  // ReplayGain follows the current track, the gain setting and the DSP state;
  // the limiter follows the same signal. Native engine only: NativeSound is
  // only mounted when that engine is selected.
  useEffect(() => {
    const android = window.SonariumAndroid;
    if (!android) {
      return;
    }
    const push = () => {
      const dsp = useMobileEnhancementsStore.getState();
      const track = useQueueStore.getState().getCurrentItem()?.track;
      const wiring = nativeDspWiringFor({
        track,
        eqBands: dsp.eqBands,
        bassBoostDb: dsp.bassBoostDb,
        loudnessBoostDb: dsp.loudnessBoostDb,
      });
      const bitPerfect = isBitPerfectMode();
      android.playbackSetReplayGain?.(bitPerfect ? 1 : wiring.replayGainLinear);
      android.playbackSetLimiter?.(!bitPerfect && wiring.limiterEnabled);
      android.playbackSetPreamp?.(bitPerfect ? 0 : getPreampDb());
    };
    push();
    const unsubscribeDsp = useMobileEnhancementsStore.subscribe(push);
    const unsubscribeQueue = useQueueStore.subscribe(push);
    const unsubscribeSettings = useSettingsStore.subscribe(push);
    return () => {
      unsubscribeDsp();
      unsubscribeQueue();
      unsubscribeSettings();
    };
  }, [src.url]);

  // Volume (0-100 in props, 0-1 for ExoPlayer).
  useEffect(() => {
    if (volume === undefined || !Number.isFinite(volume)) {
      return;
    }
    window.SonariumAndroid?.playbackSetVolume?.(
      Math.max(0, Math.min(100, volume)) / 100,
    );
  }, [volume]);

  // Native playback events -> the same callbacks Sound provides from
  // HTMLAudioElement events.
  useEffect(() => {
    // The service may already be playing when this component mounts (app
    // restore), so ask once instead of waiting for the next state event.
    // NativeSound remounts whenever the source changes (key={soundKey}).
    // At that point the service may not have started the new source yet, so a
    // false answer must not pause the track the store has just asked to play.
    // Real pauses arrive through the state event above.
    const playing = window.SonariumAndroid?.playbackIsPlaying?.();
    if (playing === true) {
      nativeStatusRef.current = 'playing';
      useSoundStore.getState().syncStatus('playing');
    }
    const handler: NonNullable<Window['__NUCLEAR_NATIVE_PLAYBACK__']> = (
      event,
    ) => {
      const handlers = eventsRef.current;
      switch (event.type) {
        case 'ready':
          sourceReadyRef.current = true;
          handlers.onCanPlay?.();
          break;
        case 'ended': {
          // A source that fails right after it is handed to ExoPlayer can
          // report ENDED before ever becoming ready. Ignore only that case so
          // short tracks and tracks that reached READY still advance normally.
          if (
            !sourceReadyRef.current &&
            Date.now() - sourceSetAtRef.current < 2_500
          ) {
            break;
          }
          restartAfterEndRef.current = true;
          handlers.onEnd?.();
          const current = useQueueStore.getState().getCurrentItem();
          const sound = useSoundStore.getState();
          if (
            !current ||
            sound.status !== 'playing' ||
            (sound.srcItemId !== null && sound.srcItemId !== current.id) ||
            syncedItemIdRef.current !== current.id
          ) {
            restartAfterEndRef.current = false;
          }
          break;
        }
        case 'state': {
          if (event.reason === 'background-start') {
            const message =
              event.message || 'Native playback service could not start';
            recordNativeFailure({
              kind: 'service',
              code: 'background-start',
              message,
            });
            void Logger.playback.error(
              `Native playback service failure: ${message}`,
            );
          }
          // A pause caused by another app taking audio focus is temporary;
          // mirroring it as a user pause would cancel the delayed focus
          // request that resumes playback when the other app finishes.
          if (event.reason === 'focus') {
            break;
          }
          clearPlayConfirmTimer();
          const next = event.playing ? 'playing' : 'paused';
          if (
            nativeStatusRef.current === next &&
            useSoundStore.getState().status === next
          ) {
            break;
          }
          if (next === 'playing') {
            playStartedAtRef.current = Date.now();
          }
          // The service only emits a non-focus pause when playback was
          // explicitly paused (user, system media button, focus refusal or
          // a denied background service start), never for a transient
          // buffer underrun, so sync it immediately.
          nativeStatusRef.current = next;
          useSoundStore.getState().syncStatus(next);
          break;
        }
        case 'position':
          handlers.onTimeUpdate?.({
            position:
              typeof event.positionMs === 'number' &&
              Number.isFinite(event.positionMs)
                ? Math.max(0, event.positionMs) / 1000
                : 0,
            duration:
              typeof event.durationMs === 'number' &&
              Number.isFinite(event.durationMs)
                ? Math.max(0, event.durationMs) / 1000
                : 0,
          });
          break;
        case 'track-changed': {
          const changed = applyNativeTrackChange(
            event.index,
            event.mediaId,
            event.positionMs,
          );
          if (changed) {
            restartAfterEndRef.current = false;
            sourceSetAtRef.current = Date.now();
            sourceReadyRef.current = false;
            playStartedAtRef.current = Date.now();
          }
          break;
        }
        case 'auto-play':
          handleAndroidAutoPlayEvent(event);
          break;
        case 'error': {
          clearPlayConfirmTimer();
          const message = event.message || event.code || 'Playback error';
          recordNativeFailure({
            kind: 'playback',
            code: event.code,
            message,
          });
          handlers.onError?.(new Error(message));
          break;
        }
      }
    };
    window.__NUCLEAR_NATIVE_PLAYBACK__ = handler;
    return () => {
      clearPlayConfirmTimer();
      if (window.__NUCLEAR_NATIVE_PLAYBACK__ === handler) {
        delete window.__NUCLEAR_NATIVE_PLAYBACK__;
      }
      installAndroidAutoPlayFallback();
    };
  }, [clearPlayConfirmTimer]);

  return null;
};
