import { LazyStore } from '@tauri-apps/plugin-store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useProvidersStore } from '../stores/providersStore';
import { queueSaved } from '../stores/queue/persistence';
import {
  initializeQueueStore,
  useQueueStore,
} from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import { createQueueItem } from '../test/fixtures/queue';
import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import { restoreNativePlaybackState } from './nativePlaybackRestore';
import { playbackManager } from './playback';
import {
  flushPlaybackPosition,
  readStoredPlaybackSession,
  resetPlaybackPositionPersistenceForTests,
  restorePlaybackPosition,
  startPlaybackPositionPersistence,
  stopPlaybackPositionPersistence,
} from './playbackPositionPersistence';
import {
  restorePlaybackSession,
  restorePlaybackSessionPreferences,
} from './playbackSessionRestore';
import { PLAYBACK_SESSION_KEY } from './playbackSessionSnapshot';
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
    useProvidersStore.setState({ active: {} });
    useQueueStore.setState(useQueueStore.getInitialState());
    resetSound();
  });

  afterEach(async () => {
    stopPlaybackPositionPersistence();
    useSettingsStore.setState({ values: {} });
    useProvidersStore.setState({ active: {} });
    delete window.SonariumAndroid;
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

  it('persists and restores transport intent, repeat, shuffle and active provider', async () => {
    const items = [
      createQueueItem('Track A'),
      createQueueItem('Track B'),
      createQueueItem('Track C'),
    ];
    const item = items[1];
    useQueueStore.setState({
      items,
      currentIndex: 1,
      isReady: true,
      isLoading: false,
    });
    useSoundStore
      .getState()
      .setSrc({ url: '/music/track.mp3', protocol: 'http' }, item.id);
    useSoundStore.getState().updatePlayback(42.5, 180);
    useSoundStore.getState().play();
    useSettingsStore.setState({
      values: {
        'core.playback.repeat': 'all',
        'core.playback.shuffle': true,
        'core.playback.shuffleMode': 'balanced',
      },
    });
    useProvidersStore.setState({
      active: { metadata: 'spotify', streaming: 'soundcloud' },
    });

    startPlaybackPositionPersistence();
    await flushPlaybackPosition();

    expect(await playbackFile.get(PLAYBACK_SESSION_KEY)).toMatchObject({
      version: 1,
      itemId: item.id,
      positionSeconds: 42.5,
      durationSeconds: 180,
      status: 'playing',
      repeatMode: 'all',
      shuffleEnabled: true,
      shuffleMode: 'balanced',
      activeProviders: { metadata: 'spotify', streaming: 'soundcloud' },
    });

    stopPlaybackPositionPersistence();
    resetSound();
    useSettingsStore.setState({ values: {} });
    useProvidersStore.setState({ active: {} });
    const startTrackSpy = vi.spyOn(playbackManager, 'startTrack');
    try {
      await expect(restorePlaybackSession()).resolves.toBe(true);
      expect(startTrackSpy).not.toHaveBeenCalled();
    } finally {
      startTrackSpy.mockRestore();
    }

    const sound = useSoundStore.getState();
    expect(sound.status).toBe('paused');
    expect(sound.src).toBeNull();
    expect(sound.srcItemId).toBeNull();
    expect(sound.seek).toBe(42.5);
    expect(sound.duration).toBe(180);
    expect(playbackSettings.repeatMode).toBe('all');
    expect(playbackSettings.shuffleEnabled).toBe(true);
    expect(playbackSettings.shuffleMode).toBe('balanced');
    expect(useProvidersStore.getState().active).toEqual({
      metadata: 'spotify',
      streaming: 'soundcloud',
    });
  });

  it('restores shuffle preferences before the queue loads its saved order', async () => {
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
    await playbackFile.set(PLAYBACK_SESSION_KEY, {
      version: 1,
      itemId: items[1].id,
      positionSeconds: 12,
      durationSeconds: 180,
      status: 'paused',
      repeatMode: 'all',
      shuffleEnabled: true,
      shuffleMode: 'balanced',
      activeProviders: { streaming: 'soundcloud' },
    });

    await expect(restorePlaybackSessionPreferences()).resolves.toBe(true);
    await initializeQueueStore();

    const restored = useQueueStore.getState();
    expect(restored.playOrder).toEqual(savedOrder);
    expect(restored.playCursor).toBe(0);
    expect(restored.playNextTailId).toBe(items[2].id);
    expect(playbackSettings.repeatMode).toBe('all');
    expect(playbackSettings.shuffleEnabled).toBe(true);
    expect(playbackSettings.shuffleMode).toBe('balanced');
    expect(useProvidersStore.getState().active.streaming).toBe('soundcloud');
  });

  it('keeps explicit settings and providers over a stale session snapshot', async () => {
    await playbackFile.set(PLAYBACK_SESSION_KEY, {
      version: 1,
      itemId: 'item-a',
      positionSeconds: 10,
      durationSeconds: 100,
      status: 'playing',
      repeatMode: 'all',
      shuffleEnabled: true,
      shuffleMode: 'balanced',
      activeProviders: { streaming: 'soundcloud' },
    });
    useSettingsStore.setState({
      values: {
        'core.playback.repeat': 'one',
        'core.playback.shuffle': false,
        'core.playback.shuffleMode': 'smart',
      },
    });
    useProvidersStore.setState({ active: { streaming: 'youtube' } });

    await expect(restorePlaybackSessionPreferences()).resolves.toBe(false);

    expect(useSettingsStore.getState().values).toMatchObject({
      'core.playback.repeat': 'one',
      'core.playback.shuffle': false,
      'core.playback.shuffleMode': 'smart',
    });
    expect(useProvidersStore.getState().active.streaming).toBe('youtube');
  });

  it('migrates a legacy position-only file into a paused session', async () => {
    const item = createQueueItem('Legacy Track');
    useQueueStore.setState({
      items: [item],
      currentIndex: 0,
      isReady: true,
      isLoading: false,
    });
    await playbackFile.set('playback.itemId', item.id);
    await playbackFile.set('playback.positionSeconds', 33);
    await playbackFile.set('playback.durationSeconds', 200);

    await expect(readStoredPlaybackSession()).resolves.toMatchObject({
      version: 1,
      itemId: item.id,
      positionSeconds: 33,
      durationSeconds: 200,
      status: 'paused',
    });

    await expect(restorePlaybackSession()).resolves.toBe(true);
    const sound = useSoundStore.getState();
    expect(sound.status).toBe('paused');
    expect(sound.seek).toBe(33);
    expect(sound.duration).toBe(200);
  });

  it('adopts a live native snapshot over the disk session after reload', async () => {
    const items = [createQueueItem('Track A'), createQueueItem('Track B')];
    useQueueStore.setState({
      items,
      currentIndex: 1,
      isReady: true,
      isLoading: false,
    });
    await playbackFile.set(PLAYBACK_SESSION_KEY, {
      version: 1,
      itemId: items[1].id,
      positionSeconds: 20,
      durationSeconds: 180,
      status: 'paused',
      repeatMode: 'all',
      shuffleEnabled: false,
      shuffleMode: 'random',
      activeProviders: {},
    });
    window.SonariumAndroid = {
      playbackGetState: () =>
        JSON.stringify({
          nativeMode: true,
          playing: true,
          mediaId: items[1].id,
          url: 'http://127.0.0.1:9100/stream/track?token=abc',
          positionMs: 55_000,
          durationMs: 180_000,
        }),
    } as unknown as Window['SonariumAndroid'];

    await restorePlaybackSession();
    const adoptSpy = vi
      .spyOn(playbackManager, 'adoptNativeTrack')
      .mockImplementation(() => {});
    try {
      expect(restoreNativePlaybackState()).toBe(true);
    } finally {
      adoptSpy.mockRestore();
    }

    const sound = useSoundStore.getState();
    expect(sound.status).toBe('playing');
    expect(sound.src?.url).toBe('http://127.0.0.1:9100/stream/track?token=abc');
    expect(sound.seek).toBe(55);
    expect(playbackSettings.repeatMode).toBe('all');
  });
});
