import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AudioSource } from '@nuclearplayer/hifi';

import { useQueueStore } from '../../stores/queue/queueStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { useSoundStore } from '../../stores/soundStore';
import { createQueueItem } from '../../test/fixtures/queue';
import { resetInMemoryTauriStore } from '../../test/utils/inMemoryTauriStore';
import { eventBus } from '../eventBus';
import { streamResolution } from '../streamResolution';
import { PlaybackManager } from './playbackManager';

const DUMMY_SOURCE: AudioSource = { url: '/track.mp3', protocol: 'http' };

describe('PlaybackManager.finishTrack safeguards', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-25T12:00:00.000Z'));
    resetInMemoryTauriStore();
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
    useSoundStore.setState({
      src: null,
      status: 'stopped',
      seek: 0,
      duration: 0,
      crossfadeMs: 0,
      preload: 'auto',
      crossOrigin: '',
    });
    useQueueStore.setState(useQueueStore.getInitialState());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('advances only once when finishTrack is fired twice back-to-back', () => {
    const manager = new PlaybackManager();
    const a = createQueueItem('Track A');
    const b = createQueueItem('Track B');
    const c = createQueueItem('Track C');
    useQueueStore.getState().addToQueue([a.track, b.track, c.track]);

    const items = useQueueStore.getState().items;
    manager.startTrack(items[0], DUMMY_SOURCE, { autoPlay: true });

    manager.finishTrack();
    expect(useQueueStore.getState().getCurrentItem()?.track.title).toBe(
      'Track B',
    );

    // Second ended event firing before Track B finishes loading must not skip Track B
    manager.finishTrack();
    expect(useQueueStore.getState().getCurrentItem()?.track.title).toBe(
      'Track B',
    );
  });

  it('clears pendingAdvance once startTrack mounts the next track', () => {
    const manager = new PlaybackManager();
    const a = createQueueItem('Track A');
    const b = createQueueItem('Track B');
    const c = createQueueItem('Track C');
    useQueueStore.getState().addToQueue([a.track, b.track, c.track]);

    const items = useQueueStore.getState().items;
    manager.startTrack(items[0], DUMMY_SOURCE, { autoPlay: true });
    manager.finishTrack();
    expect(useQueueStore.getState().getCurrentItem()?.id).toBe(items[1].id);

    manager.startTrack(items[1], DUMMY_SOURCE, { autoPlay: true });
    manager.finishTrack();
    expect(useQueueStore.getState().getCurrentItem()?.id).toBe(items[2].id);
  });

  it('ignores finishTrack when mountedItemId belongs to a different item than currentItem', () => {
    const manager = new PlaybackManager();
    const a = createQueueItem('Track A');
    const b = createQueueItem('Track B');
    useQueueStore.getState().addToQueue([a.track, b.track]);

    const items = useQueueStore.getState().items;
    // Mount Track A, then externally advance queue to Track B without calling startTrack(B)
    manager.startTrack(items[0], DUMMY_SOURCE, { autoPlay: true });
    useQueueStore.getState().goToNext();
    expect(useQueueStore.getState().getCurrentItem()?.id).toBe(items[1].id);

    const finishedSpy = vi.fn();
    const unsub = eventBus.on('trackFinished', finishedSpy);
    try {
      manager.finishTrack();
      expect(finishedSpy).not.toHaveBeenCalled();
      expect(useQueueStore.getState().getCurrentItem()?.id).toBe(items[1].id);
    } finally {
      unsub();
    }
  });

  it('stops when the only queue item finishes instead of replaying it', () => {
    const manager = new PlaybackManager();
    useSettingsStore.setState({ values: { 'core.playback.repeat': 'off' } });
    const only = createQueueItem('Only Track');
    useQueueStore.getState().addToQueue([only.track]);

    const item = useQueueStore.getState().items[0];
    manager.startTrack(item, DUMMY_SOURCE, { autoPlay: true });
    expect(useSoundStore.getState().status).toBe('playing');

    manager.finishTrack();

    expect(useQueueStore.getState().getCurrentItem()?.id).toBe(item.id);
    expect(useSoundStore.getState().status).toBe('paused');
    expect(useSoundStore.getState().seek).toBe(0);
  });

  it('debounces rapid duplicate finishTrack within 1000ms in repeat-one mode, then allows loop after 1000ms', () => {
    const manager = new PlaybackManager();
    useSettingsStore.setState({ values: { 'core.playback.repeat': 'one' } });
    const loopTrack = createQueueItem('Loop Track');
    useQueueStore.getState().addToQueue([loopTrack.track]);

    const item = useQueueStore.getState().items[0];
    manager.startTrack(item, DUMMY_SOURCE, { autoPlay: true });

    const finishedSpy = vi.fn();
    const unsub = eventBus.on('trackFinished', finishedSpy);
    try {
      manager.finishTrack();
      expect(finishedSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(500);
      manager.finishTrack();
      expect(finishedSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(600);
      manager.finishTrack();
      expect(finishedSpy).toHaveBeenCalledTimes(2);
    } finally {
      unsub();
    }
  });

  it('keeps playback paused if pause() is called while stream is still resolving before startTrack', () => {
    const manager = new PlaybackManager();
    const a = createQueueItem('Slow Loading Track');
    useQueueStore.getState().addToQueue([a.track]);
    const item = useQueueStore.getState().items[0];

    manager.beginTrackLoad();
    manager.pause();

    manager.startTrack(item, DUMMY_SOURCE, { autoPlay: true });
    expect(useSoundStore.getState().status).toBe('paused');
  });

  it('keeps playback paused when pause is requested before the loading item mounts', () => {
    const manager = new PlaybackManager();
    const a = createQueueItem('Paused While Loading');
    useQueueStore.getState().addToQueue([a.track]);
    const item = useQueueStore.getState().items[0];

    manager.pause();
    manager.beginTrackLoad();
    manager.startTrack(item, DUMMY_SOURCE, { autoPlay: true });

    expect(useSoundStore.getState().status).toBe('paused');
    expect(useSoundStore.getState().src?.url).toBe(DUMMY_SOURCE.url);
  });

  it('does not carry a pause on the previous selection into a new track', () => {
    const manager = new PlaybackManager();
    const a = createQueueItem('Previous Track');
    const b = createQueueItem('Selected Track');
    useQueueStore.getState().addToQueue([a.track, b.track]);

    manager.pause();
    useQueueStore.getState().goToNext();
    manager.beginTrackLoad();
    const selected = useQueueStore.getState().getCurrentItem()!;
    manager.startTrack(selected, DUMMY_SOURCE, { autoPlay: true });

    expect(useSoundStore.getState().status).toBe('playing');
  });

  it('cancels a cold-start Android play whose lazy resolve has not started yet when paused', async () => {
    vi.useRealTimers();
    const originalUserAgent = Object.getOwnPropertyDescriptor(
      window.navigator,
      'userAgent',
    );
    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 17) AppleWebKit/537.36',
      configurable: true,
    });
    const resolveSpy = vi
      .spyOn(streamResolution, 'resolve')
      .mockResolvedValue(undefined);
    try {
      const manager = new PlaybackManager();
      const a = createQueueItem('Cold Restored Track');
      useQueueStore.getState().addToQueue([a.track]);
      useSoundStore.setState({
        src: null,
        srcItemId: null,
        status: 'stopped',
        seek: 12,
      });

      manager.play();
      manager.pause();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(resolveSpy).not.toHaveBeenCalled();
      expect(useSoundStore.getState().status).toBe('paused');
      expect(manager.hasPendingPlayRequest()).toBe(false);
    } finally {
      resolveSpy.mockRestore();
      if (originalUserAgent) {
        Object.defineProperty(window.navigator, 'userAgent', originalUserAgent);
      }
    }
  });

  it('recovers once on premature mid-track EOF instead of skipping, then advances if it ends again', () => {
    const manager = new PlaybackManager();
    const a = createQueueItem('Premature EOF Track');
    const b = createQueueItem('Next Track');
    useQueueStore.getState().addToQueue([a.track, b.track]);

    const items = useQueueStore.getState().items;
    manager.startTrack(items[0], DUMMY_SOURCE, { autoPlay: true });
    useSoundStore.setState({ duration: 200, seek: 60 });

    const finishedSpy = vi.fn();
    const invalidSpy = vi.fn();
    const unsubFinished = eventBus.on('trackFinished', finishedSpy);
    const unsubInvalid = eventBus.on('streamSourceInvalid', invalidSpy);
    try {
      manager.finishTrack();
      expect(finishedSpy).not.toHaveBeenCalled();
      expect(invalidSpy).toHaveBeenCalledTimes(1);
      expect(manager.hasPendingPlayRequest()).toBe(true);
      expect(useQueueStore.getState().getCurrentItem()?.id).toBe(items[0].id);

      manager.startTrack(items[0], DUMMY_SOURCE, { autoPlay: true });
      vi.advanceTimersByTime(1100);
      manager.finishTrack();
      expect(finishedSpy).toHaveBeenCalledTimes(1);
      expect(useQueueStore.getState().getCurrentItem()?.id).toBe(items[1].id);
    } finally {
      unsubFinished();
      unsubInvalid();
    }
  });

  it('treats a stream far shorter than the track as truncated', () => {
    const manager = new PlaybackManager();
    const item = createQueueItem('Short Preview Track');
    useQueueStore
      .getState()
      .addToQueue([{ ...item.track, durationMs: 252_000 }]);
    const current = useQueueStore.getState().items[0];
    manager.startTrack(current, DUMMY_SOURCE, { autoPlay: true });

    const invalidSpy = vi.fn();
    const unsubInvalid = eventBus.on('streamSourceInvalid', invalidSpy);
    try {
      manager.observePlaybackDuration(29);
      expect(invalidSpy).toHaveBeenCalledTimes(1);
      expect(useSoundStore.getState().status).toBe('stopped');
      expect(useSoundStore.getState().src).toBeNull();
    } finally {
      unsubInvalid();
    }
  });

  it('does not enter playing state when soundStore.src is null (even from paused)', () => {
    const manager = new PlaybackManager();
    const a = createQueueItem('No Source Track');
    useQueueStore.getState().addToQueue([a.track]);
    useSoundStore.setState({ src: null, status: 'paused' });

    manager.play();
    expect(useSoundStore.getState().status).not.toBe('playing');
    expect(manager.hasPendingPlayRequest()).toBe(true);
  });

  it('stops soundStore and clears src when sourceFailed has no fallback candidates', () => {
    const manager = new PlaybackManager();
    const a = createQueueItem('Failing Track');
    useQueueStore.getState().addToQueue([a.track]);
    const item = useQueueStore.getState().items[0];
    useQueueStore.getState().updateItemState(item.id, {
      track: {
        ...item.track,
        streamCandidates: [
          {
            id: 'only-cand',
            title: 'Only Candidate',
            failed: false,
            source: { provider: 'youtube', id: 'only-cand' },
          },
        ],
      },
    });

    manager.startTrack(item, DUMMY_SOURCE, { autoPlay: true });
    expect(useSoundStore.getState().status).toBe('playing');

    manager.sourceFailed('Playback error');
    expect(useSoundStore.getState().status).toBe('stopped');
    expect(useSoundStore.getState().src).toBeNull();
    expect(useQueueStore.getState().getCurrentItem()?.status).toBe('error');
  });

  it('removes failed head candidate and stops dead src when fallback candidates exist', () => {
    const manager = new PlaybackManager();
    const a = createQueueItem('Fallback Track');
    useQueueStore.getState().addToQueue([a.track]);
    const item = useQueueStore.getState().items[0];
    useQueueStore.getState().updateItemState(item.id, {
      track: {
        ...item.track,
        streamCandidates: [
          {
            id: 'cand-1',
            title: 'Bad Candidate',
            failed: false,
            source: { provider: 'youtube', id: 'cand-1' },
          },
          {
            id: 'cand-2',
            title: 'Good Candidate',
            failed: false,
            source: { provider: 'youtube', id: 'cand-2' },
          },
        ],
      },
    });

    manager.startTrack(item, DUMMY_SOURCE, { autoPlay: true });
    useSoundStore.getState().updatePlayback(45, 180);
    manager.sourceFailed('Decode error');

    expect(useSoundStore.getState().status).toBe('stopped');
    expect(useSoundStore.getState().src).toBeNull();
    expect(manager.hasPendingPlayRequest()).toBe(true);
    expect(manager.takePendingResumePosition(item.id)).toBe(45);
    const updated = useQueueStore.getState().getCurrentItem();
    expect(updated?.track.streamCandidates?.map((c) => c.id)).toEqual([
      'cand-2',
    ]);
  });

  it('loops a single-item queue when repeat-all is enabled', () => {
    const manager = new PlaybackManager();
    useSettingsStore.setState({
      values: { 'core.playback.repeat': 'all' },
    });
    const only = createQueueItem('Single Repeat All');
    useQueueStore.getState().addToQueue([only.track]);
    const item = useQueueStore.getState().items[0];
    manager.startTrack(item, DUMMY_SOURCE, { autoPlay: true });

    const startedSpy = vi.fn();
    const finishedSpy = vi.fn();
    const unsubStarted = eventBus.on('trackStarted', startedSpy);
    const unsubFinished = eventBus.on('trackFinished', finishedSpy);
    try {
      manager.finishTrack();
      expect(finishedSpy).toHaveBeenCalledTimes(1);
      expect(startedSpy).toHaveBeenCalledTimes(1);
      expect(useQueueStore.getState().getCurrentItem()?.id).toBe(item.id);
      expect(useSoundStore.getState().status).toBe('playing');
      expect(useSoundStore.getState().seek).toBe(0);

      vi.advanceTimersByTime(1100);
      manager.finishTrack();
      expect(finishedSpy).toHaveBeenCalledTimes(2);
    } finally {
      unsubStarted();
      unsubFinished();
    }
  });

  it('does not resume an old source from paused state when the queue is empty', () => {
    const manager = new PlaybackManager();
    const item = createQueueItem('Removed Track');
    useQueueStore.getState().addToQueue([item.track]);
    const queued = useQueueStore.getState().items[0];
    manager.startTrack(queued, DUMMY_SOURCE, { autoPlay: true });
    useQueueStore.getState().clearQueue();
    useSoundStore.setState({ status: 'paused' });

    manager.play();

    expect(useSoundStore.getState().status).toBe('paused');
    expect(useSoundStore.getState().src?.url).toBe(DUMMY_SOURCE.url);
  });
});
