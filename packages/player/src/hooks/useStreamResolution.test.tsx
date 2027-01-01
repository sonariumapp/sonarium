import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { playbackManager } from '../services/playback';
import { providersHost } from '../services/providersHost';
import { clearStreamingHostCaches } from '../services/streamingHost';
import { streamResolution } from '../services/streamResolution';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import { createQueueItem } from '../test/fixtures/queue';
import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import { useStreamResolution } from './useStreamResolution';

describe('useStreamResolution restored position', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetInMemoryTauriStore();
    providersHost.clear();
    clearStreamingHostCaches();
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
    useSoundStore.setState({
      src: null,
      srcItemId: null,
      status: 'stopped',
      seek: 0,
      seekVersion: 0,
      seekTarget: undefined,
      seekTargetUrl: null,
      duration: 0,
    });
    useQueueStore.setState(useQueueStore.getInitialState());
    useQueueStore.setState({
      items: [createQueueItem('Resume A'), createQueueItem('Resume B')],
      currentIndex: 0,
      isReady: true,
      isLoading: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('passes a restored seek position only to the restored current item', async () => {
    const items = useQueueStore.getState().items;
    useSoundStore.setState({ seek: 37.5 });
    const resolveSpy = vi
      .spyOn(streamResolution, 'resolve')
      .mockResolvedValue(undefined);

    const { unmount } = renderHook(() => useStreamResolution());
    try {
      await vi.advanceTimersByTimeAsync(200);
      expect(resolveSpy).toHaveBeenCalledTimes(1);
      expect(resolveSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: items[0].id }),
        expect.objectContaining({
          autoPlay: false,
          startPositionSeconds: 37.5,
        }),
      );

      useQueueStore.setState({ currentIndex: 1 });
      await vi.advanceTimersByTimeAsync(200);
      expect(resolveSpy).toHaveBeenCalledTimes(2);
      expect(resolveSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: items[1].id }),
        expect.objectContaining({
          autoPlay: true,
          startPositionSeconds: undefined,
        }),
      );
    } finally {
      unmount();
    }
  });

  it('resumes from the saved position when a failed candidate falls back to the next one', async () => {
    const items = useQueueStore.getState().items;
    const first = {
      ...items[0],
      track: {
        ...items[0].track,
        streamCandidates: [
          {
            id: 'cand-1',
            title: 'Resume A',
            failed: false,
            source: { provider: 'test', id: 'cand-1' },
          },
          {
            id: 'cand-2',
            title: 'Resume A',
            failed: false,
            source: { provider: 'test', id: 'cand-2' },
          },
        ],
      },
    };
    useQueueStore.setState({
      items: [first, items[1]],
      currentIndex: 0,
      isReady: true,
      isLoading: false,
    });
    const resolveSpy = vi
      .spyOn(streamResolution, 'resolve')
      .mockResolvedValue(undefined);

    const { unmount } = renderHook(() => useStreamResolution());
    try {
      await vi.advanceTimersByTimeAsync(200);
      resolveSpy.mockClear();

      playbackManager.startTrack(
        first,
        { url: '/old.mp3', protocol: 'http' },
        { autoPlay: true },
      );
      useSoundStore.getState().updatePlayback(45, 180);
      playbackManager.sourceFailed('Decode error');

      await vi.advanceTimersByTimeAsync(200);
      expect(resolveSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: first.id }),
        expect.objectContaining({
          autoPlay: true,
          startPositionSeconds: 45,
        }),
      );
    } finally {
      unmount();
    }
  });

  it('skips resolving the current item when its source is already loaded', async () => {
    const items = useQueueStore.getState().items;
    useSoundStore.setState({
      src: { url: '/loaded.mp3', protocol: 'http' },
      srcItemId: items[0].id,
      seek: 12.5,
      status: 'paused',
    });
    const resolveSpy = vi
      .spyOn(streamResolution, 'resolve')
      .mockResolvedValue(undefined);

    const { unmount } = renderHook(() => useStreamResolution());
    try {
      await vi.advanceTimersByTimeAsync(200);
      expect(resolveSpy).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('drops cached candidates from the previous provider when the active provider changes', async () => {
    providersHost.register({
      id: 'youtube',
      kind: 'streaming',
      name: 'YouTube',
      searchForTrack: vi.fn(),
      getStreamUrl: vi.fn(),
    });
    providersHost.register({
      id: 'sonarium-monochrome',
      kind: 'streaming',
      name: 'Monochrome',
      searchForTrack: vi.fn(),
      getStreamUrl: vi.fn(),
    });
    providersHost.setActive('streaming', 'youtube');
    const items = useQueueStore.getState().items;
    const current = {
      ...items[0],
      status: 'success' as const,
      track: {
        ...items[0].track,
        streamCandidates: [
          {
            id: 'yt-1',
            title: items[0].track.title,
            failed: false,
            lastResolvedAtIso: new Date().toISOString(),
            source: { provider: 'youtube', id: 'yt-1' },
            stream: {
              url: 'https://cdn.example/yt-1.mp3',
              protocol: 'https' as const,
              source: { provider: 'youtube', id: 'yt-1' },
            },
          },
        ],
      },
    };
    useQueueStore.setState({
      items: [current, items[1]],
      currentIndex: 0,
      isReady: true,
      isLoading: false,
    });
    useSoundStore.setState({
      src: { url: '/old.mp3', protocol: 'http' },
      srcItemId: current.id,
      status: 'playing',
    });
    const resolveSpy = vi
      .spyOn(streamResolution, 'resolve')
      .mockResolvedValue(undefined);

    const { unmount } = renderHook(() => useStreamResolution());
    try {
      await vi.advanceTimersByTimeAsync(200);
      resolveSpy.mockClear();

      providersHost.setActive('streaming', 'sonarium-monochrome');
      await vi.advanceTimersByTimeAsync(200);

      const updated = useQueueStore.getState().getItemById(current.id);
      expect(updated?.track.streamCandidates).toBeUndefined();
      expect(resolveSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: current.id }),
        expect.objectContaining({ autoPlay: true }),
      );
    } finally {
      unmount();
    }
  });

  it('does not pass a restored position when a source is already loaded', async () => {
    const items = useQueueStore.getState().items;
    useSoundStore.setState({
      src: { url: '/old.mp3', protocol: 'http' },
      seek: 37.5,
    });
    const resolveSpy = vi
      .spyOn(streamResolution, 'resolve')
      .mockResolvedValue(undefined);

    const { unmount } = renderHook(() => useStreamResolution());
    try {
      await vi.advanceTimersByTimeAsync(200);
      expect(resolveSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: items[0].id }),
        expect.objectContaining({ startPositionSeconds: undefined }),
      );
    } finally {
      unmount();
    }
  });
});
