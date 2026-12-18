import { LazyStore } from '@tauri-apps/plugin-store';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { queueSaved } from '../stores/queue/persistence';
import {
  initializeQueueStore,
  useQueueStore,
} from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import { createQueueItem } from '../test/fixtures/queue';
import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import {
  resetPlaybackPositionPersistenceForTests,
  restorePlaybackPosition,
} from './playbackPositionPersistence';
import { playbackSettings } from './playbackSettings';

const queueFile = new LazyStore('queue.json');
const playbackFile = new LazyStore('playback.json');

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

describe('full playback session restore across process death', () => {
  beforeEach(async () => {
    resetInMemoryTauriStore();
    await resetPlaybackPositionPersistenceForTests();
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
    useQueueStore.setState(useQueueStore.getInitialState());
    resetSound();
  });

  afterEach(async () => {
    useSettingsStore.setState({ values: {} });
    await resetPlaybackPositionPersistenceForTests();
  });

  it('restores queue, order, position, repeat, shuffle and paused transport together', async () => {
    const items = [
      createQueueItem('Track A'),
      createQueueItem('Track B'),
      createQueueItem('Track C'),
    ];
    const savedOrder = [items[1].id, items[0].id, items[2].id];
    await queueFile.set('queue.items', items);
    await queueFile.set('queue.currentIndex', 1);
    await queueFile.set('queue.playOrder', savedOrder);
    await queueFile.set('queue.playCursor', 0);
    await queueFile.set('queue.playNextTailId', items[2].id);
    await playbackFile.set('playback.itemId', items[1].id);
    await playbackFile.set('playback.positionSeconds', 42.5);
    await playbackFile.set('playback.durationSeconds', 180);

    // Simulate settings.json hydrating before the queue store loads.
    useSettingsStore.setState({
      values: {
        'core.playback.shuffle': true,
        'core.playback.shuffleMode': 'balanced',
        'core.playback.repeat': 'all',
      },
    });
    await queueSaved();
    expect(await queueFile.get('queue.items')).toHaveLength(3);

    await initializeQueueStore();
    await expect(restorePlaybackPosition()).resolves.toBe(true);

    const queue = useQueueStore.getState();
    expect(queue.items.map((item) => item.id)).toEqual(
      items.map((item) => item.id),
    );
    expect(queue.currentIndex).toBe(1);
    expect(queue.getCurrentItem()?.id).toBe(items[1].id);
    expect(queue.playOrder).toEqual(savedOrder);
    expect(queue.playCursor).toBe(0);
    expect(queue.playNextTailId).toBe(items[2].id);
    expect(queue.items.every((item) => item.status === 'idle')).toBe(true);

    expect(playbackSettings.repeatMode).toBe('all');
    expect(playbackSettings.shuffleEnabled).toBe(true);
    expect(playbackSettings.shuffleMode).toBe('balanced');

    const sound = useSoundStore.getState();
    expect(sound.status).toBe('stopped');
    expect(sound.src).toBeNull();
    expect(sound.srcItemId).toBeNull();
    expect(sound.seek).toBe(42.5);
    expect(sound.duration).toBe(180);
  });
});
