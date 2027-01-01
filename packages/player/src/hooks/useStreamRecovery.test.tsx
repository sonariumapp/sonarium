import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { eventBus } from '../services/eventBus';
import { STRICT_OFFLINE_SETTING_ID } from '../services/privacyGuard';
import { providersHost } from '../services/providersHost';
import { streamResolution } from '../services/streamResolution';
import { useQueueStore } from '../stores/queue/queueStore';
import { setSetting, useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import { createQueueItem } from '../test/fixtures/queue';
import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import { useStreamRecovery } from './useStreamRecovery';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('useStreamRecovery', () => {
  beforeEach(() => {
    resetInMemoryTauriStore();
    providersHost.clear();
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

  afterEach(async () => {
    providersHost.clear();
    await setSetting(STRICT_OFFLINE_SETTING_ID, false);
    vi.restoreAllMocks();
  });

  it('allows an explicit retry after recovery gives up on an errored item', async () => {
    const seed = createQueueItem('Flaky Track');
    useQueueStore.getState().addToQueue([seed.track]);
    const item = useQueueStore.getState().getCurrentItem()!;
    useQueueStore.getState().updateItemState(item.id, { status: 'success' });
    const current = useQueueStore.getState().getCurrentItem()!;
    const resolveSpy = vi
      .spyOn(streamResolution, 'resolveWithFreshStreams')
      .mockResolvedValue(undefined);

    const { unmount } = renderHook(() => useStreamRecovery(2));
    try {
      eventBus.emit('streamSourceInvalid', current.track);
      await vi.waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
      await flush();

      eventBus.emit('streamSourceInvalid', current.track);
      await vi.waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(2));
      await flush();

      eventBus.emit('streamSourceInvalid', current.track);
      await vi.waitFor(() =>
        expect(useQueueStore.getState().getItemById(item.id)?.status).toBe(
          'error',
        ),
      );
      expect(resolveSpy).toHaveBeenCalledTimes(2);

      // A user play tap emits another invalid event while the item is errored.
      eventBus.emit('streamSourceInvalid', current.track);
      await vi.waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(3));
    } finally {
      unmount();
    }
  });

  it('refreshes the active provider instead of switching to another one', async () => {
    providersHost.register({
      id: 'sonarium-monochrome',
      kind: 'streaming',
      name: 'Monochrome',
      searchForTrack: vi.fn(),
      getStreamUrl: vi.fn(),
    });
    providersHost.setActive('streaming', 'sonarium-monochrome');
    const seed = createQueueItem('Stale Monochrome Track');
    useQueueStore.getState().addToQueue([seed.track]);
    const item = useQueueStore.getState().getCurrentItem()!;
    useQueueStore.getState().updateItemState(item.id, {
      status: 'success',
      track: {
        ...item.track,
        streamCandidates: [
          {
            id: 'mono-1',
            title: item.track.title,
            failed: false,
            source: { provider: 'sonarium-monochrome', id: 'mono-1' },
            stream: {
              url: 'https://apiv2.monochrome.st/stream/old.flac',
              protocol: 'https',
              source: { provider: 'sonarium-monochrome', id: 'mono-1' },
            },
          },
        ],
      },
    });
    const current = useQueueStore.getState().getCurrentItem()!;
    const resolveSpy = vi
      .spyOn(streamResolution, 'resolveWithFreshStreams')
      .mockResolvedValue(undefined);

    const { unmount } = renderHook(() => useStreamRecovery(2));
    try {
      eventBus.emit('streamSourceInvalid', current.track);
      await vi.waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
      const options = resolveSpy.mock.calls[0][1];
      expect(options.allProviders).toBeUndefined();
      expect(options.excludeProviders).toBeUndefined();
    } finally {
      unmount();
    }
  });

  it('keeps an explicitly selected candidate on its own provider during recovery', async () => {
    const seed = createQueueItem('Explicit Pick');
    useQueueStore.getState().addToQueue([seed.track]);
    const item = useQueueStore.getState().getCurrentItem()!;
    useQueueStore.getState().updateItemState(item.id, {
      status: 'success',
      track: {
        ...item.track,
        streamCandidates: [
          {
            id: 'opus-1',
            title: 'Explicit Pick',
            durationMs: 252_000,
            failed: false,
            source: { provider: 'nucleartube-streaming', id: 'opus-1' },
            stream: {
              url: 'https://apiv2.monochrome.st/stream/old.opus',
              protocol: 'https',
              source: { provider: 'nucleartube-streaming', id: 'opus-1' },
            },
          },
        ],
      },
    });
    useQueueStore.getState().selectCandidate(item.id, 'opus-1');
    const current = useQueueStore.getState().getItemById(item.id)!;
    const resolveSpy = vi
      .spyOn(streamResolution, 'resolveWithFreshStreams')
      .mockResolvedValue(undefined);

    const { unmount } = renderHook(() => useStreamRecovery(2));
    try {
      eventBus.emit('streamSourceInvalid', current.track);
      await vi.waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
      expect(resolveSpy.mock.calls[0][1]).toMatchObject({
        providerId: 'nucleartube-streaming',
        explicitCandidateId: 'opus-1',
        lockProvider: true,
      });
    } finally {
      unmount();
    }
  });

  it('does not retry network recovery in strict offline mode', async () => {
    await setSetting(STRICT_OFFLINE_SETTING_ID, true);
    const seed = createQueueItem('Offline Track');
    useQueueStore.getState().addToQueue([seed.track]);
    const item = useQueueStore.getState().getCurrentItem()!;
    useQueueStore.getState().updateItemState(item.id, { status: 'success' });
    const current = useQueueStore.getState().getCurrentItem()!;
    const resolveSpy = vi
      .spyOn(streamResolution, 'resolveWithFreshStreams')
      .mockResolvedValue(undefined);

    const { unmount } = renderHook(() => useStreamRecovery(2));
    try {
      eventBus.emit('streamSourceInvalid', current.track);
      await vi.waitFor(() =>
        expect(useQueueStore.getState().getItemById(item.id)?.status).toBe(
          'error',
        ),
      );
      expect(resolveSpy).not.toHaveBeenCalled();
      expect(useQueueStore.getState().getItemById(item.id)?.error).toBe(
        'streaming:errors.streamRecoveryFailed',
      );
      expect(useSoundStore.getState().src).toBeNull();
    } finally {
      unmount();
    }
  });
});
