import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StreamCandidate } from '@nuclearplayer/model';

import { useDownloadStore } from '../../stores/downloadStore';
import { useQueueStore } from '../../stores/queue/queueStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { useSoundStore } from '../../stores/soundStore';
import { createQueueItem } from '../../test/fixtures/queue';
import { resetInMemoryTauriStore } from '../../test/utils/inMemoryTauriStore';
import { playbackManager } from '../playback';
import { providersHost } from '../providersHost';
import { clearStreamingHostCaches, streamingHost } from '../streamingHost';
import { clearAllOfflineBypass } from './offlineBypass';
import { streamResolution } from './streamResolution';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn().mockResolvedValue(9100),
}));

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppData: '/home/user/.local/share/com.nuclearplayer' },
  readDir: vi.fn().mockResolvedValue([]),
  readFile: vi.fn(),
  remove: vi.fn(),
  stat: vi.fn().mockResolvedValue({ size: 1024 }),
  writeTextFile: vi.fn(),
}));

const candidate = (
  id: string,
  provider: string,
  title: string,
): StreamCandidate => ({
  id,
  title,
  failed: false,
  source: { provider, id },
});

const putSingleItem = (item = createQueueItem('Current Song')) => {
  useQueueStore.setState({
    items: [item],
    currentIndex: 0,
    isReady: true,
    isLoading: false,
  });
  return item;
};

describe('StreamResolution', () => {
  beforeEach(() => {
    resetInMemoryTauriStore();
    providersHost.clear();
    clearStreamingHostCaches();
    clearAllOfflineBypass();
    useDownloadStore.setState({ items: {}, downloadingKeys: {} });
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
    useQueueStore.setState({
      items: [],
      currentIndex: 0,
      playOrder: [],
      playCursor: 0,
      playNextTailId: null,
      isReady: true,
      isLoading: false,
    });
    useSoundStore.setState({
      src: null,
      status: 'stopped',
      seek: 0,
      seekVersion: 0,
      seekTarget: undefined,
      seekTargetUrl: null,
      duration: 0,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not start playback when the item is removed while its candidates load', async () => {
    const item = putSingleItem(createQueueItem('Removed Song'));
    let resolveSearch: ((candidates: StreamCandidate[]) => void) | undefined;
    const searchForTrack = vi.fn(
      () =>
        new Promise<StreamCandidate[]>((resolve) => {
          resolveSearch = resolve;
        }),
    );
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack,
      getStreamUrl: vi.fn(),
    });
    const startTrackSpy = vi.spyOn(playbackManager, 'startTrack');

    const pending = streamResolution.resolve(item, { autoPlay: true });
    await vi.waitFor(() => expect(searchForTrack).toHaveBeenCalledTimes(1));
    useQueueStore.getState().clearQueue();
    resolveSearch?.([candidate('c1', 'youtube', 'Removed Song')]);
    await pending;

    expect(startTrackSpy).not.toHaveBeenCalled();
    expect(useSoundStore.getState().src).toBeNull();
    expect(useQueueStore.getState().getCurrentItem()).toBeUndefined();
  });

  it('leaves a superseded item untouched when the abandoned fallback finishes', async () => {
    const first = createQueueItem('Song A');
    const second = createQueueItem('Song B');
    useQueueStore.setState({
      items: [first, second],
      currentIndex: 0,
      isReady: true,
      isLoading: false,
    });
    const streamC1 = {
      url: 'https://cdn.example/b.mp3',
      protocol: 'https' as const,
      source: { provider: 'youtube', id: 'b-1' },
    };
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: async (_artist, title) => {
        if (title === 'Song A') {
          return [];
        }
        return [candidate('b-1', 'youtube', title)];
      },
      getStreamUrl: vi.fn().mockResolvedValue(streamC1),
    });
    let resolveOther: ((candidates: StreamCandidate[]) => void) | undefined;
    const otherSearch = vi.fn(
      () =>
        new Promise<StreamCandidate[]>((resolve) => {
          resolveOther = resolve;
        }),
    );
    providersHost.register({
      id: 'other-provider',
      kind: 'streaming',
      name: 'Other',
      searchForTrack: otherSearch,
      getStreamUrl: vi.fn(),
    });

    const firstResolve = streamResolution.resolve(first, { autoPlay: true });
    await vi.waitFor(() => expect(otherSearch).toHaveBeenCalledTimes(1));
    const secondResolve = streamResolution.resolve(second, {
      autoPlay: true,
    });
    await vi.waitFor(() =>
      expect(useQueueStore.getState().getItemById(second.id)?.status).toBe(
        'success',
      ),
    );
    resolveOther?.([]);
    await Promise.all([firstResolve, secondResolve]);

    const abandoned = useQueueStore.getState().getItemById(first.id);
    expect(abandoned?.status).toBeUndefined();
    expect(abandoned?.error).toBeUndefined();
  });

  it('retries the excluded provider with fresh candidates as a last resort', async () => {
    const item = putSingleItem(createQueueItem('Recovery Song'));
    const searchForTrack = vi.fn(async (_artist, title: string) => [
      candidate(`fresh-${title}`, 'youtube', title),
    ]);
    const getStreamUrl = vi.fn(async (candidateId: string) => ({
      url: `https://cdn.example/${candidateId}.mp3`,
      protocol: 'https' as const,
      source: { provider: 'youtube', id: candidateId },
    }));
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack,
      getStreamUrl,
    });
    const resolveStreamSpy = vi.spyOn(
      streamingHost,
      'resolveStreamForCandidate',
    );

    await streamResolution.resolveWithFreshStreams(item, {
      autoPlay: true,
      allProviders: true,
      excludeProviders: ['youtube'],
    });

    expect(searchForTrack).toHaveBeenCalledTimes(1);
    expect(resolveStreamSpy).toHaveBeenCalledTimes(1);
    expect(getStreamUrl).toHaveBeenCalledWith('fresh-Recovery Song');
    expect(useQueueStore.getState().getItemById(item.id)?.status).toBe(
      'success',
    );
    expect(useSoundStore.getState().src?.url).toContain('/stream/');
  });
});
