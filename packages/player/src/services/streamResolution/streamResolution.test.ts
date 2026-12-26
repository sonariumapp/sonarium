import { invoke } from '@tauri-apps/api/core';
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
import { resetStreamServerInfoForTests } from '../streamServer';
import { clearAllOfflineBypass } from './offlineBypass';
import {
  PRIMARY_PROVIDER_TIMEOUT_MS,
  streamResolution,
} from './streamResolution';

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
    resetStreamServerInfoForTests();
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

  it('stops the previous source when the next item fails to resolve', async () => {
    const first = createQueueItem('Song A');
    const second = createQueueItem('Song B');
    useQueueStore.setState({
      items: [first, second],
      currentIndex: 1,
      isReady: true,
      isLoading: false,
    });
    useSoundStore.setState({
      src: {
        url: 'http://127.0.0.1:9100/stream/previous',
        protocol: 'http',
      },
      srcItemId: first.id,
      status: 'playing',
      seek: 42,
      duration: 180,
    });
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: async () => [],
      getStreamUrl: vi.fn(),
    });

    await streamResolution.resolve(second, { autoPlay: true });

    expect(useQueueStore.getState().getItemById(second.id)?.status).toBe(
      'error',
    );
    expect(useSoundStore.getState().src).toBeNull();
    expect(useSoundStore.getState().status).toBe('stopped');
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

  it('drops a cached candidate that fails to mount and resolves a fresh stream', async () => {
    const item = putSingleItem(createQueueItem('Broken Cached Song'));
    useQueueStore.getState().updateItemState(item.id, {
      track: {
        ...item.track,
        streamCandidates: [
          {
            ...candidate('cached-broken', 'youtube', 'Broken Cached Song'),
            lastResolvedAtIso: new Date().toISOString(),
            stream: {
              url: 'http://127.0.0.1:9100/stream/broken-cached',
              protocol: 'http',
              source: { provider: 'youtube', id: 'cached-broken' },
            },
          },
        ],
      },
    });
    const queued = useQueueStore.getState().getItemById(item.id)!;
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: async () => [
        candidate('fresh-candidate', 'youtube', 'Broken Cached Song'),
      ],
      getStreamUrl: vi.fn(async () => ({
        url: 'https://cdn.example/fresh-candidate.mp3',
        protocol: 'https' as const,
        source: { provider: 'youtube', id: 'fresh-candidate' },
      })),
    });
    vi.mocked(invoke).mockRejectedValueOnce(new Error('stream server down'));

    await streamResolution.resolve(queued, { autoPlay: true });

    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('success');
    expect(current?.track.streamCandidates?.map((c) => c.id)).toEqual([
      'fresh-candidate',
    ]);
    expect(useSoundStore.getState().src?.url).toContain('/stream/');
  });

  it('tries remaining candidates when one candidate cannot resolve a provider', async () => {
    const item = putSingleItem(createQueueItem('Missing Provider Song'));
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: async () => [
        candidate('missing-provider', 'removed-provider', 'Missing'),
        candidate('working', 'youtube', 'Missing Provider Song'),
      ],
      getStreamUrl: vi.fn(),
    });
    const resolveSpy = vi
      .spyOn(streamingHost, 'resolveStreamForCandidate')
      .mockImplementation(async (current) => {
        if (current.id === 'missing-provider') {
          return undefined;
        }
        return {
          ...current,
          failed: false,
          lastResolvedAtIso: new Date().toISOString(),
          stream: {
            url: 'https://cdn.example/working.mp3',
            protocol: 'https',
            source: { provider: 'youtube', id: 'working' },
          },
        };
      });

    await streamResolution.resolve(item, { autoPlay: true });

    expect(resolveSpy).toHaveBeenCalledTimes(2);
    const current = useQueueStore.getState().getItemById(item.id);
    expect(current?.status).toBe('success');
    expect(current?.track.streamCandidates?.map((c) => c.id)).toEqual([
      'working',
    ]);
    expect(useSoundStore.getState().src?.url).toContain('/stream/');
  });

  it('falls back to other providers when the active provider search stalls', async () => {
    vi.useFakeTimers();
    try {
      const item = putSingleItem(createQueueItem('Stalled Provider Song'));
      useSoundStore.setState({ seek: 42 });
      const stalledSearch = vi.fn(
        () => new Promise<StreamCandidate[]>(() => {}),
      );
      providersHost.register({
        id: 'sonarium-monochrome',
        kind: 'streaming',
        name: 'Monochrome',
        searchForTrack: stalledSearch,
        getStreamUrl: vi.fn(),
      });
      const fallbackSearch = vi.fn(async (_artist, title: string) => [
        candidate('fallback-1', 'youtube', title),
      ]);
      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: fallbackSearch,
        getStreamUrl: vi.fn(async (candidateId: string) => ({
          url: `https://cdn.example/${candidateId}.mp3`,
          protocol: 'https' as const,
          source: { provider: 'youtube', id: candidateId },
        })),
      });

      const pending = streamResolution.resolve(item, {
        autoPlay: true,
        startPositionSeconds: 42,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(stalledSearch).toHaveBeenCalledTimes(1);
      expect(fallbackSearch).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(PRIMARY_PROVIDER_TIMEOUT_MS);
      await pending;

      expect(fallbackSearch).toHaveBeenCalled();
      expect(useQueueStore.getState().getItemById(item.id)?.status).toBe(
        'success',
      );
      expect(useSoundStore.getState().src?.startPositionSeconds).toBe(42);
    } finally {
      vi.useRealTimers();
    }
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
