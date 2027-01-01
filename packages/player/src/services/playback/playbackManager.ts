import type { AudioSource } from '@nuclearplayer/hifi';
import type { QueueItem, Track } from '@nuclearplayer/model';

import { useQueueStore } from '../../stores/queue/queueStore';
import { useSoundStore } from '../../stores/soundStore';
import { isAndroidRuntime } from '../../utils/runtime';
import { eventBus } from '../eventBus';
import { Logger } from '../logger';
import { playbackSettings } from '../playbackSettings';
import { prefetchUpcomingStreams } from '../streamResolution/streamPrefetcher';
import { isClearlyShortDuration } from '../streamResolution/streamProbe';

export type StartTrackOptions = {
  autoPlay: boolean;
};

export class PlaybackManager {
  private mountedItemId: string | null = null;
  private playRequested = false;
  private pauseRequested = false;
  private pauseRequestedItemId: string | null = null;
  private playIntentToken = 0;
  private pendingResumePositions = new Map<string, number>();
  private pendingAdvance = false;
  private lastFinishedItemId: string | null = null;
  private lastFinishedAt = 0;
  private prematureEofRetriedItemId: string | null = null;

  takePendingResumePosition = (itemId: string): number | undefined => {
    const position = this.pendingResumePositions.get(itemId);
    if (position === undefined) {
      return undefined;
    }
    this.pendingResumePositions.delete(itemId);
    return position;
  };

  beginTrackLoad = (): void => {
    if (!this.pauseRequested) {
      return;
    }
    const currentId = useQueueStore.getState().getCurrentItem()?.id ?? null;
    // A pause on the previous selection must not prevent the newly selected
    // track from loading. A pause requested for the item still loading must
    // survive the debounce window and keep that track paused when it mounts.
    if (
      this.pauseRequestedItemId === null ||
      currentId !== this.pauseRequestedItemId
    ) {
      this.pauseRequested = false;
      this.pauseRequestedItemId = null;
    }
  };

  hasPendingPlayRequest = (): boolean => this.playRequested;

  clearPendingPlayback = (itemId?: string): void => {
    this.playRequested = false;
    this.pauseRequested = false;
    this.pauseRequestedItemId = null;
    this.playIntentToken += 1;
    this.pendingResumePositions.clear();
    this.pendingAdvance = false;
    if (
      !useSoundStore.getState().src &&
      (!itemId || this.mountedItemId === itemId)
    ) {
      this.mountedItemId = null;
    }
  };

  play = (): void => {
    this.pendingAdvance = false;
    this.pauseRequested = false;
    this.pauseRequestedItemId = null;
    const { status, src } = useSoundStore.getState();
    const item = useQueueStore.getState().getCurrentItem();

    if (status === 'playing') {
      // Only treat this as a no-op when the item that is audible is the one
      // the user asked to play. With the keep-playing-until-resolved change,
      // the previous track is still playing while a new item is selected;
      // returning early there made the new selection stay paused.
      if (src && item && this.mountedItemId === item.id) {
        return;
      }
      if (!src) {
        useSoundStore.getState().stop();
      }
    }

    if (status === 'paused') {
      if (
        src &&
        item &&
        (this.mountedItemId === null || this.mountedItemId === item.id)
      ) {
        useSoundStore.getState().play();
        return;
      }
    }

    if (!item) {
      return;
    }
    if (!src) {
      this.playRequested = true;
      if (item.status === 'loading') {
        return;
      }
      if (item.status === 'error') {
        // The recovery listener owns the next resolve; also resolving here
        // starts two provider round trips for one tap.
        eventBus.emit('streamSourceInvalid', item.track);
        return;
      }
      if (isAndroidRuntime()) {
        // Cold start deliberately deferred the first resolve; this is the
        // user's play intent. Import lazily to avoid a module cycle.
        const token = ++this.playIntentToken;
        void import('../streamResolution').then(({ streamResolution }) => {
          if (!this.playRequested || token !== this.playIntentToken) {
            return;
          }
          const current = useQueueStore.getState().getCurrentItem();
          if (!current || current.id !== item.id) {
            return;
          }
          void streamResolution.resolve(current, {
            autoPlay: true,
            startPositionSeconds: useSoundStore.getState().seek || undefined,
          });
        });
      }
      return;
    }
    if (this.mountedItemId !== item.id) {
      this.playRequested = true;
      return;
    }

    useSoundStore.getState().play();
    eventBus.emit('trackStarted', item.track);
  };

  playTracks = (tracks: Track[]): void => {
    const { clearQueue, addToQueue, shuffleQueue } = useQueueStore.getState();
    clearQueue();
    addToQueue(tracks);
    if (playbackSettings.shuffleEnabled && tracks.length > 1) {
      shuffleQueue(true);
    }
    this.play();
  };

  pause = (): void => {
    this.playRequested = false;
    this.playIntentToken += 1;
    this.pauseRequested = true;
    this.pauseRequestedItemId =
      useQueueStore.getState().getCurrentItem()?.id ?? null;
    useSoundStore.getState().pause();
    if (typeof document !== 'undefined') {
      document.querySelectorAll('audio').forEach((el) => el.pause());
    }
    const currentItem = useQueueStore.getState().getCurrentItem();
    if (currentItem?.status === 'loading') {
      // Pause must cancel an in-flight resolution instead of leaving the
      // transport stuck on a spinner for the whole provider timeout.
      void import('../streamResolution')
        .then(({ streamResolution }) =>
          streamResolution.cancelActive(currentItem.id),
        )
        .catch(() => undefined);
    }
  };

  toggle = (): void => {
    if (useSoundStore.getState().status === 'playing') {
      this.pause();
      return;
    }
    this.play();
  };

  startTrack = (
    item: QueueItem,
    source: AudioSource,
    options: StartTrackOptions,
  ): void => {
    useSoundStore.getState().setSrc(source, item.id);
    this.mountedItemId = item.id;
    this.pendingAdvance = false;
    this.lastFinishedItemId = null;
    this.lastFinishedAt = 0;

    const shouldPlay =
      !this.pauseRequested && (options.autoPlay || this.playRequested);
    this.playRequested = false;
    this.pauseRequested = false;
    this.pauseRequestedItemId = null;
    this.playIntentToken += 1;
    this.pendingResumePositions.clear();

    if (!shouldPlay) {
      return;
    }

    useSoundStore.getState().play();

    const isResumingMidTrack =
      source.startPositionSeconds !== undefined &&
      source.startPositionSeconds > 0;
    if (isResumingMidTrack) {
      return;
    }

    eventBus.emit('trackStarted', item.track);
  };

  finishTrack = (): void => {
    const item = useQueueStore.getState().getCurrentItem();
    if (!item) {
      return;
    }
    if (this.pendingAdvance) {
      return;
    }
    if (this.mountedItemId !== null && this.mountedItemId !== item.id) {
      return;
    }
    const now = Date.now();
    if (
      this.lastFinishedItemId === item.id &&
      now - this.lastFinishedAt < 1000
    ) {
      return;
    }
    this.lastFinishedItemId = item.id;
    this.lastFinishedAt = now;

    const { duration, seek } = useSoundStore.getState();
    if (
      duration > 30 &&
      seek > 0 &&
      seek < duration - 15 &&
      this.prematureEofRetriedItemId !== item.id
    ) {
      this.prematureEofRetriedItemId = item.id;
      this.mountedItemId = null;
      this.playRequested = useSoundStore.getState().status === 'playing';
      eventBus.emit('streamSourceInvalid', item.track);
      return;
    }

    eventBus.emit('trackFinished', item.track);

    if (playbackSettings.repeatMode === 'one') {
      this.replayCurrentTrack();
      eventBus.emit('trackStarted', item.track);
      return;
    }

    this.mountedItemId = null;
    useQueueStore.getState().goToNext();
    const nextItem = useQueueStore.getState().getCurrentItem();
    if (nextItem && nextItem.id !== item.id) {
      this.pendingAdvance = true;
      return;
    }

    if (
      nextItem &&
      nextItem.id === item.id &&
      playbackSettings.repeatMode === 'all'
    ) {
      // Repeat-all on a single-item queue loops that item like repeat-one.
      // goToNext() intentionally did not change the index, so restore the
      // mounted bookkeeping before restarting.
      this.mountedItemId = item.id;
      this.replayCurrentTrack();
      eventBus.emit('trackStarted', item.track);
      return;
    }

    // Nothing else to play (single-item queue or end of the queue with repeat
    // off). Keep the track loaded at zero so Play restarts it, like a normal
    // music player, instead of unloading the source or looping the track.
    useSoundStore.getState().pause();
    useSoundStore.getState().seekTo(0);
  };

  private replayCurrentTrack(): void {
    useSoundStore.getState().seekTo(0);
    useSoundStore.getState().play();
    if (typeof document !== 'undefined') {
      const audio = document.querySelector('audio');
      if (audio) {
        const restartAudio = () => {
          if (useSoundStore.getState().status !== 'playing') {
            return;
          }
          void audio.play().catch(() => {});
        };
        audio.pause();
        audio.currentTime = 0;
        audio.addEventListener('seeked', restartAudio, { once: true });
        restartAudio();
      }
    }
  }

  /**
   * ExoPlayer advanced the queue on its own. The JS queue index is updated by
   * the native track-changed handler, so only the mounted item bookkeeping
   * needs to follow; no resolve/startTrack happened.
   */
  adoptNativeTrack = (itemId: string): void => {
    this.mountedItemId = itemId;
    this.playRequested = false;
    this.playIntentToken += 1;
    void prefetchUpcomingStreams(2);
    this.pauseRequested = false;
    this.pauseRequestedItemId = null;
    this.pendingResumePositions.clear();
    this.pendingAdvance = false;
    this.lastFinishedItemId = null;
    this.lastFinishedAt = 0;
  };

  sourceReady = (): void => {
    this.updateMountedItem({ status: 'success' });
    this.observePlaybackDuration(useSoundStore.getState().duration);
  };

  observePlaybackDuration = (durationSeconds: number): void => {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      return;
    }
    const mountedId = this.mountedItemId;
    if (!mountedId) {
      return;
    }
    const item = useQueueStore.getState().getItemById(mountedId);
    if (!item) {
      return;
    }
    const current = useQueueStore.getState().getCurrentItem();
    if (!current || current.id !== item.id) {
      return;
    }
    const head = item.track.streamCandidates?.[0];
    const expectedMs =
      item.track.durationMs ?? head?.durationMs ?? head?.stream?.durationMs;
    if (
      !expectedMs ||
      !isClearlyShortDuration(expectedMs, durationSeconds * 1000)
    ) {
      return;
    }
    const sound = useSoundStore.getState();
    const wasPlaying = sound.status === 'playing' || this.playRequested;
    this.mountedItemId = null;
    this.playRequested = wasPlaying;
    Logger.playback.warn(
      `Stream for '${item.track.title}' ended at ${Math.round(durationSeconds)}s of ${Math.round(expectedMs / 1000)}s; treating source as truncated`,
    );
    eventBus.emit('streamSourceInvalid', item.track);
    sound.stop();
    sound.setSrc(null);
  };

  sourceFailed = (message: string): void => {
    const mountedId = this.mountedItemId;
    const item = mountedId
      ? useQueueStore.getState().getItemById(mountedId)
      : undefined;
    if (item) {
      const current = useQueueStore.getState().getCurrentItem();
      if (current && current.id !== item.id) {
        // The user already moved to another track. The old ExoPlayer/source
        // can still report an error while it is being replaced; that must
        // not tear down or restart the track that is now selected.
        this.mountedItemId = null;
        return;
      }
    }
    const candidates = item?.track.streamCandidates ?? [];
    const sound = useSoundStore.getState();
    const wasPlaying = sound.status === 'playing';

    const looksLikeExpiredOrBadStream =
      /401|unauthorized|403|forbidden|response code:\s*40[13]|bad_http_status|format error|media_element_error|network|src not supported|stalled|source error/i.test(
        message,
      );
    if (item && looksLikeExpiredOrBadStream) {
      this.playRequested = wasPlaying;
      this.mountedItemId = null;
      // Emit before stop(): stop() resets the seek position, and recovery
      // needs the current position to resume mid-track.
      eventBus.emit('streamSourceInvalid', item.track);
      useSoundStore.getState().stop();
      useSoundStore.getState().setSrc(null);
      return;
    }

    if (item && candidates.length > 1) {
      if (wasPlaying && Number.isFinite(sound.seek) && sound.seek > 0) {
        this.pendingResumePositions.set(item.id, sound.seek);
      }
      this.mountedItemId = null;
      this.playRequested = wasPlaying;
      useSoundStore.getState().stop();
      useSoundStore.getState().setSrc(null);
      useQueueStore.getState().removeCandidate(item.id, candidates[0].id);
      return;
    }

    this.playRequested = false;
    this.pendingAdvance = false;
    useSoundStore.getState().stop();
    useSoundStore.getState().setSrc(null);
    this.updateMountedItem({ status: 'error', error: message });
    this.mountedItemId = null;
  };

  private updateMountedItem(updates: Partial<QueueItem>): void {
    if (!this.mountedItemId) {
      return;
    }
    useQueueStore.getState().updateItemState(this.mountedItemId, updates);
  }
}

export const playbackManager = new PlaybackManager();
