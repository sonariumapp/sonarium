import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { eventBus } from '../services/eventBus';
import { streamResolution } from '../services/streamResolution';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import { createQueueItem } from '../test/fixtures/queue';
import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import { useStreamRecovery } from './useStreamRecovery';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('useStreamRecovery', () => {
  beforeEach(() => {
    resetInMemoryTauriStore();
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
});
