import { LazyStore } from '@tauri-apps/plugin-store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useQueueStore } from '../stores/queue/queueStore';
import { useSoundStore } from '../stores/soundStore';
import { createQueueItem } from '../test/fixtures/queue';
import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import {
  flushPlaybackPosition,
  resetPlaybackPositionPersistenceForTests,
  restorePlaybackPosition,
  startPlaybackPositionPersistence,
  stopPlaybackPositionPersistence,
} from './playbackPositionPersistence';

const store = new LazyStore('playback.json');
const source = { url: '/music/track.mp3', protocol: 'http' as const };

const resetSound = () => {
  useSoundStore.setState({
    src: null,
    srcItemId: null,
    status: 'stopped',
    seek: 0,
    seekVersion: 0,
    seekTarget: undefined,
    seekTargetUrl: null,
    duration: 0,
    crossfadeMs: 0,
    preload: 'auto',
    crossOrigin: '',
  });
};

describe('playback position persistence', () => {
  let item = createQueueItem('Resume Song');

  beforeEach(async () => {
    vi.useFakeTimers();
    await resetPlaybackPositionPersistenceForTests();
    resetInMemoryTauriStore();
    item = createQueueItem('Resume Song');
    useQueueStore.setState(useQueueStore.getInitialState());
    useQueueStore.setState({
      items: [item],
      currentIndex: 0,
      isReady: true,
      isLoading: false,
    });
    resetSound();
  });

  afterEach(async () => {
    await resetPlaybackPositionPersistenceForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('checkpoints the playing item and restores it paused at the same position', async () => {
    useSoundStore.getState().setSrc(source, item.id);
    useSoundStore.getState().updatePlayback(42.5, 180);
    useSoundStore.getState().play();
    startPlaybackPositionPersistence();

    await vi.advanceTimersByTimeAsync(5_000);
    await flushPlaybackPosition();

    expect(await store.get('playback.itemId')).toBe(item.id);
    expect(await store.get('playback.positionSeconds')).toBe(42.5);
    expect(await store.get('playback.durationSeconds')).toBe(180);

    // Simulate a fresh process: sound store is empty but queue/disk remain.
    stopPlaybackPositionPersistence();
    resetSound();

    await expect(restorePlaybackPosition()).resolves.toBe(true);
    const restored = useSoundStore.getState();
    expect(restored.seek).toBe(42.5);
    expect(restored.duration).toBe(180);
    expect(restored.status).toBe('stopped');
    expect(restored.src).toBeNull();
  });

  it('flushes immediately on pause and seek without waiting for the interval', async () => {
    useSoundStore.getState().setSrc(source, item.id);
    useSoundStore.getState().updatePlayback(12, 100);
    useSoundStore.getState().play();
    startPlaybackPositionPersistence();

    useSoundStore.getState().updatePlayback(33, 100);
    useSoundStore.getState().pause();
    await flushPlaybackPosition();

    expect(await store.get('playback.positionSeconds')).toBe(33);

    useSoundStore.getState().play();
    useSoundStore.getState().seekTo(55);
    await flushPlaybackPosition();
    expect(await store.get('playback.positionSeconds')).toBe(55);
  });

  it('does not attribute the old source position to a newly selected queue item', async () => {
    const nextItem = createQueueItem('Next Song');
    useQueueStore.setState({
      items: [item, nextItem],
      currentIndex: 0,
      isReady: true,
      isLoading: false,
    });
    useSoundStore.getState().setSrc(source, item.id);
    useSoundStore.getState().updatePlayback(20, 100);
    useSoundStore.getState().play();
    startPlaybackPositionPersistence();

    // Rapid skip: queue selection changes while the old source stays audible.
    useQueueStore.setState({ currentIndex: 1 });
    useSoundStore.getState().updatePlayback(24, 100);
    await flushPlaybackPosition();

    expect(await store.get('playback.itemId')).toBe(item.id);
    expect(await store.get('playback.positionSeconds')).toBe(24);

    useSoundStore.getState().setSrc(source, nextItem.id);
    useSoundStore.getState().updatePlayback(1, 200);
    useSoundStore.getState().play();
    await flushPlaybackPosition();
    expect(await store.get('playback.itemId')).toBe(nextItem.id);
    expect(await store.get('playback.positionSeconds')).toBe(1);
  });

  it('flushes the old item position before switching sources for a skip', async () => {
    const nextItem = createQueueItem('Next Song');
    useQueueStore.setState({
      items: [item, nextItem],
      currentIndex: 0,
      isReady: true,
      isLoading: false,
    });
    useSoundStore.getState().setSrc(source, item.id);
    useSoundStore.getState().updatePlayback(30, 100);
    useSoundStore.getState().play();
    startPlaybackPositionPersistence();

    // Switch to the next source before the periodic interval fires.
    useSoundStore.getState().setSrc(source, nextItem.id);
    await vi.advanceTimersByTimeAsync(0);

    expect(await store.get('playback.itemId')).toBe(item.id);
    expect(await store.get('playback.positionSeconds')).toBe(30);

    useSoundStore.getState().updatePlayback(5, 100);
    await flushPlaybackPosition();
    expect(await store.get('playback.itemId')).toBe(nextItem.id);
    expect(await store.get('playback.positionSeconds')).toBe(5);
  });

  it('ignores a saved position for another queue item and malformed data', async () => {
    await store.set('playback.itemId', 'some-other-item');
    await store.set('playback.positionSeconds', 30);
    await expect(restorePlaybackPosition()).resolves.toBe(false);
    expect(useSoundStore.getState().seek).toBe(0);

    for (const bad of [-5, Number.NaN, '12' as unknown as number]) {
      await store.set('playback.itemId', item.id);
      await store.set('playback.positionSeconds', bad);
      await expect(restorePlaybackPosition()).resolves.toBe(false);
      expect(useSoundStore.getState().seek).toBe(0);
    }
  });

  it('clamps a restored position to the saved duration', async () => {
    await store.set('playback.itemId', item.id);
    await store.set('playback.positionSeconds', 500);
    await store.set('playback.durationSeconds', 240);

    await expect(restorePlaybackPosition()).resolves.toBe(true);
    expect(useSoundStore.getState().seek).toBe(240);
    expect(useSoundStore.getState().duration).toBe(240);
  });

  it('does not overwrite a saved position before a source is loaded', async () => {
    await store.set('playback.itemId', item.id);
    await store.set('playback.positionSeconds', 42);
    await store.set('playback.durationSeconds', 180);
    startPlaybackPositionPersistence();

    // Startup produces store changes while the player is still empty.
    useSoundStore.getState().pause();
    useSoundStore.getState().updatePlayback(0, 0);
    await vi.advanceTimersByTimeAsync(10_000);
    await flushPlaybackPosition();

    expect(await store.get('playback.itemId')).toBe(item.id);
    expect(await store.get('playback.positionSeconds')).toBe(42);
  });
});
