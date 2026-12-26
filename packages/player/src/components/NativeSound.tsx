import { useCallback, useEffect, useRef } from 'react';

import type { SoundProps } from '@nuclearplayer/hifi';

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
      if (window.SonariumAndroid?.playbackIsPlaying?.() === true) {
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
      android.playbackPlay?.();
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

    let lastSignature: string | null = null;
    let syncedUrl: string | null = null;
    let syncedItemId: string | null = null;

    const sync = (force: boolean): void => {
      const state = useQueueStore.getState();
      const item = state.getCurrentItem();
      if (!item) {
        return;
      }

      const srcChanged = syncedUrl !== src.url;
      const currentSourceChanged = srcChanged || syncedItemId !== item.id;
      // A native auto advance changes the current queue item but leaves
      // src.url on the previous track until JS resolves the new one. Do not
      // rebuild a window from that stale url.
      if (!srcChanged && !force && syncedItemId !== item.id) {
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
        if (!srcChanged && signature === lastSignature) {
          return;
        }
        lastSignature = signature;
        syncedUrl = src.url;
        syncedItemId = item.id;
        if (currentSourceChanged) {
          sourceSetAtRef.current = Date.now();
          sourceReadyRef.current = false;
          playStartedAtRef.current = Date.now();
        }
        android.playbackSetQueue(
          JSON.stringify(window.items),
          window.startIndex,
        );
        const startMs = (src.startPositionSeconds ?? 0) * 1000;
        // Only apply the initial position when the source itself changed.
        // Queue/window resyncs keep the same source and must not jump a
        // resumed track back to its saved start position.
        if (currentSourceChanged && startMs > 0) {
          android.playbackSeek?.(startMs);
        }
        // A source swap can arrive while the service is paused by the old
        // component teardown; keep the transport in step with the store.
        if (useSoundStore.getState().status === 'playing') {
          requestNativePlay(android);
        }
        return;
      }

      if (!srcChanged) {
        return;
      }
      syncedUrl = src.url;
      syncedItemId = item.id;
      if (currentSourceChanged) {
        sourceSetAtRef.current = Date.now();
        sourceReadyRef.current = false;
        playStartedAtRef.current = Date.now();
      }
      android.playbackSetSource?.(
        src.url,
        (src.startPositionSeconds ?? 0) * 1000,
      );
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
  }, [src, requestNativePlay]);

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
      android.playbackPause?.();
    }
  }, [status, requestNativePlay, clearPlayConfirmTimer]);

  // Seek: only fires when the seek command version changes, mirroring hifi.
  const appliedSeekVersionRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (
      seekVersion === undefined ||
      seekVersion === appliedSeekVersionRef.current
    ) {
      return;
    }
    appliedSeekVersionRef.current = seekVersion;
    if (seek === undefined || seek < 0) {
      return;
    }
    window.SonariumAndroid?.playbackSeek?.(seek * 1000);
  }, [seekVersion, seek]);

  // Keep the native effects in step with the DSP settings.
  useEffect(() => {
    const push = () => {
      const state = useMobileEnhancementsStore.getState();
      const bitPerfect = isBitPerfectMode();
      // DSP bypass applies to the native engine as well; otherwise switching
      // to the default native path would silently keep EQ/bass/speed active.
      window.SonariumAndroid?.playbackSetDsp?.(
        JSON.stringify(bitPerfect ? [0, 0, 0, 0, 0] : state.eqBands),
        bitPerfect ? 0 : state.bassBoostDb,
        bitPerfect ? 0 : state.loudnessBoostDb,
      );
      window.SonariumAndroid?.playbackSetSpeed?.(
        bitPerfect ? 1 : state.playbackSpeed,
        state.preservePitch,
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
    if (volume === undefined) {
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
    window.__NUCLEAR_NATIVE_PLAYBACK__ = (event) => {
      const handlers = eventsRef.current;
      switch (event.type) {
        case 'ready':
          sourceReadyRef.current = true;
          handlers.onCanPlay?.();
          break;
        case 'ended':
          // A source that fails right after it is handed to ExoPlayer can
          // report ENDED before ever becoming ready. Ignore only that case so
          // short tracks and tracks that reached READY still advance normally.
          if (
            !sourceReadyRef.current &&
            Date.now() - sourceSetAtRef.current < 2_500
          ) {
            break;
          }
          handlers.onEnd?.();
          break;
        case 'state':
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
          if (event.playing) {
            playStartedAtRef.current = Date.now();
            nativeStatusRef.current = 'playing';
            useSoundStore.getState().syncStatus('playing');
          } else {
            // The service only emits a non-focus pause when playback was
            // explicitly paused (user, system media button, focus refusal or
            // a denied background service start), never for a transient
            // buffer underrun, so sync it immediately.
            nativeStatusRef.current = 'paused';
            useSoundStore.getState().syncStatus('paused');
          }
          break;
        case 'position':
          handlers.onTimeUpdate?.({
            position: (event.positionMs ?? 0) / 1000,
            duration: (event.durationMs ?? 0) / 1000,
          });
          break;
        case 'track-changed':
          sourceSetAtRef.current = Date.now();
          sourceReadyRef.current = false;
          playStartedAtRef.current = Date.now();
          applyNativeTrackChange(event.index, event.mediaId, event.positionMs);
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
    return () => {
      clearPlayConfirmTimer();
      delete window.__NUCLEAR_NATIVE_PLAYBACK__;
    };
  }, [clearPlayConfirmTimer]);

  return null;
};
