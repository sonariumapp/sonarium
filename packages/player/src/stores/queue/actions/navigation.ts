import { StateCreator } from 'zustand';

import type { RepeatMode } from '@nuclearplayer/model';

import { eventBus } from '../../../services/eventBus';
import { Logger } from '../../../services/logger';
import { playbackSettings } from '../../../services/playbackSettings';
import { shufflePickForItems } from '../../../services/shufflePlayCounts';
import { secondsToMs } from '../../../utils/time';
import { useSoundStore } from '../../soundStore';
import { withPersistence } from '../persistence';
import { PlayOrder } from '../playOrder';
import type { QueueStore } from '../types';

const hasUsablePlayOrder = (state: QueueStore): boolean => {
  const { items, playOrder, playCursor, currentIndex } = state;
  if (items.length === 0 || playOrder.length !== items.length) {
    return false;
  }
  if (playCursor < 0 || playCursor >= playOrder.length) {
    return false;
  }
  const currentItemId = items[currentIndex]?.id;
  if (!currentItemId || playOrder[playCursor] !== currentItemId) {
    return false;
  }
  const ids = new Set(items.map((item) => item.id));
  return (
    new Set(playOrder).size === playOrder.length &&
    playOrder.every((id) => ids.has(id))
  );
};

const getPositionAfter = (
  state: QueueStore,
  move: (
    playOrder: PlayOrder,
    repeatMode: RepeatMode,
    shuffleEnabled: boolean,
  ) => PlayOrder,
) => {
  const { items, currentIndex } = state;
  if (items.length === 0) {
    return { currentIndex };
  }

  const { repeatMode, shuffleEnabled } = playbackSettings;
  if (!shuffleEnabled || !hasUsablePlayOrder(state)) {
    const visibleOrder = PlayOrder.fromQueue(items, currentIndex);
    return {
      currentIndex: move(visibleOrder, repeatMode, shuffleEnabled).cursor,
    };
  }

  const playOrder = move(
    new PlayOrder(state.playOrder, state.playCursor, state.playNextTailId),
    repeatMode,
    shuffleEnabled,
  );
  return {
    currentIndex: items.findIndex(
      (item) => item.id === playOrder.currentItemId,
    ),
    playOrder: playOrder.itemIds,
    playCursor: playOrder.cursor,
    playNextTailId: playOrder.playNextTailId,
  };
};

const emitSkip = (): void => {
  eventBus.emit('playbackSkipped', {
    positionMs: secondsToMs(useSoundStore.getState().seek),
  });
};

export const createNavigationSlice: StateCreator<
  QueueStore,
  [],
  [],
  Pick<
    QueueStore,
    | 'goToNext'
    | 'goToPrevious'
    | 'goToIndex'
    | 'goToId'
    | 'getCurrentItem'
    | 'isCurrentItemLastToPlay'
    | 'getQueue'
    | 'getItemById'
  >
> = (set, get) => ({
  goToNext: withPersistence(get, () => {
    const state = get();
    const pick = shufflePickForItems(
      state.items,
      state.items[state.currentIndex]?.id,
    );
    const nextPosition = getPositionAfter(
      state,
      (playOrder, repeatMode, shuffleEnabled) =>
        playOrder.next(repeatMode, shuffleEnabled, pick),
    );
    if (nextPosition.currentIndex !== state.currentIndex) {
      emitSkip();
      // Keep the previous source audible while the next item resolves. The
      // stream resolver replaces it atomically; stopping here turned rapid
      // skips into repeated silence and jank.
      set(nextPosition);
      Logger.queue.debug(
        `Moved to next track (index ${nextPosition.currentIndex})`,
      );
    }
  }),

  goToPrevious: withPersistence(get, () => {
    const state = get();
    const previousPosition = getPositionAfter(state, (playOrder, repeatMode) =>
      playOrder.previous(repeatMode),
    );
    if (previousPosition.currentIndex !== state.currentIndex) {
      emitSkip();
      set(previousPosition);
      Logger.queue.debug(
        `Moved to previous track (index ${previousPosition.currentIndex})`,
      );
    }
  }),

  goToIndex: (index: number) => {
    const { items, goToId } = get();
    const item = items[index];
    if (item) {
      goToId(item.id);
    }
  },

  goToId: withPersistence(get, (itemId: string) => {
    const state = get();
    const index = state.items.findIndex((item) => item.id === itemId);
    if (index !== -1 && index !== state.currentIndex) {
      emitSkip();

      if (playbackSettings.shuffleEnabled && hasUsablePlayOrder(state)) {
        const playOrder = new PlayOrder(
          state.playOrder,
          state.playCursor,
          state.playNextTailId,
        ).jumpTo(itemId);
        set({
          currentIndex: index,
          playOrder: playOrder.itemIds,
          playCursor: playOrder.cursor,
        });
      } else {
        set({ currentIndex: index });
      }
    }
  }),

  getCurrentItem: () => {
    const { items, currentIndex } = get();
    return items[currentIndex];
  },

  isCurrentItemLastToPlay: () => {
    const state = get();
    const { items, currentIndex, playOrder, playCursor } = state;
    if (playbackSettings.shuffleEnabled && hasUsablePlayOrder(state)) {
      return playCursor >= playOrder.length - 1;
    }
    return currentIndex >= items.length - 1;
  },

  getQueue: () => {
    const state = get();
    const { items, currentIndex, playOrder, playCursor } = state;
    if (playbackSettings.shuffleEnabled && hasUsablePlayOrder(state)) {
      return {
        items,
        currentIndex,
        playOrder: { itemIds: playOrder, currentIndex: playCursor },
      };
    }
    return {
      items,
      currentIndex,
      playOrder: { itemIds: items.map((item) => item.id), currentIndex },
    };
  },

  getItemById: (id: string) => {
    return get().items.find((item) => item.id === id);
  },
});
