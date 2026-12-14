import { create } from 'zustand';

import { playbackSettings } from '../../services/playbackSettings';
import {
  refreshTrackPlayCounts,
  shufflePickForItems,
} from '../../services/shufflePlayCounts';
import { createCandidatesSlice } from './actions/candidates';
import { createEditingSlice } from './actions/editing';
import { createNavigationSlice } from './actions/navigation';
import { createPersistenceSlice } from './persistence';
import { PlayOrder } from './playOrder';
import type { QueueStore } from './types';

export const useQueueStore = create<QueueStore>()((...args) => ({
  items: [],
  currentIndex: 0,
  playOrder: [],
  playCursor: 0,
  playNextTailId: null,
  isReady: false,
  isLoading: false,
  ...createPersistenceSlice(...args),
  ...createEditingSlice(...args),
  ...createCandidatesSlice(...args),
  ...createNavigationSlice(...args),
}));

let shuffleApplyToken = 0;

const applyShuffleOrderNow = (): void => {
  const { items, currentIndex } = useQueueStore.getState();
  const playOrder = PlayOrder.fromQueue(items, currentIndex).shuffle(
    shufflePickForItems(items),
  );
  useQueueStore.setState({
    playOrder: playOrder.itemIds,
    playCursor: playOrder.cursor,
    playNextTailId: playOrder.playNextTailId,
  });
};

const playbackOrderSnapshot = (): string => {
  const { items, currentIndex, playOrder, playCursor, playNextTailId } =
    useQueueStore.getState();
  return JSON.stringify([
    items.map((item) => item.id),
    currentIndex,
    playOrder,
    playCursor,
    playNextTailId,
  ]);
};

const applyShuffledPlayOrder = async (): Promise<void> => {
  const token = ++shuffleApplyToken;
  // Seed a valid play order immediately. Awaiting history for weighted modes
  // used to leave shuffle enabled with an empty playOrder, so next/remove/add
  // during the fetch could corrupt currentIndex or drop the queue order.
  applyShuffleOrderNow();
  if (playbackSettings.shuffleMode === 'random') {
    return;
  }
  const snapshot = playbackOrderSnapshot();
  await refreshTrackPlayCounts();
  // Toggling shuffle off/on or mutating the queue while play counts load must
  // not let this pass clobber the newer order or play-next list.
  if (
    !playbackSettings.shuffleEnabled ||
    token !== shuffleApplyToken ||
    playbackOrderSnapshot() !== snapshot
  ) {
    return;
  }
  applyShuffleOrderNow();
};

playbackSettings.onShuffleChange((shuffleEnabled) => {
  if (shuffleEnabled) {
    void applyShuffledPlayOrder();
    return;
  }
  shuffleApplyToken += 1;
  useQueueStore.setState({
    playOrder: [],
    playCursor: 0,
    playNextTailId: null,
  });
});

export const initializeQueueStore = async (): Promise<void> => {
  await useQueueStore.getState().loadFromDisk();
};
