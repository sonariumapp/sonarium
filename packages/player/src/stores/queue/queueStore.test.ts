import { LazyStore } from '@tauri-apps/plugin-store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { playbackManager } from '../../services/playback';
import {
  clearAllOfflineBypass,
  isOfflineBypassed,
} from '../../services/streamResolution/offlineBypass';
import { createMockCandidate } from '../../test/builders/StreamingProviderBuilder';
import { createQueueItem } from '../../test/fixtures/queue';
import { resetInMemoryTauriStore } from '../../test/utils/inMemoryTauriStore';
import { createMockTrack } from '../../test/utils/mockTrack';
import { mockUuid } from '../../test/utils/mockUuid';
import { useSettingsStore } from '../settingsStore';
import { useSoundStore } from '../soundStore';
import {
  queueSaved,
  resetQueuePersistenceForTests,
  startQueuePersistence,
  stopQueuePersistence,
} from './persistence';
import { initializeQueueStore, useQueueStore } from './queueStore';

describe('useQueueStore', () => {
  beforeEach(async () => {
    // Flush a debounced save left by the previous test before replacing the
    // in-memory storage.
    await queueSaved();
    resetQueuePersistenceForTests();
    const date = new Date(2025, 1, 1);
    vi.setSystemTime(date);
    resetInMemoryTauriStore();
    resetQueuePersistenceForTests();
    useQueueStore.setState(useQueueStore.getInitialState());
    useSettingsStore.setState({ values: {} });
  });

  describe('initial state', () => {
    it('starts empty and not ready', () => {
      const state = useQueueStore.getState();
      expect(state.items).toEqual([]);
      expect(state.currentIndex).toBe(0);
      expect(state.isReady).toBe(false);
      expect(state.isLoading).toBe(false);
    });
  });

  describe('addToQueue', () => {
    it('appends tracks to the end', () => {
      const tracks = [createMockTrack('Track 1'), createMockTrack('Track 2')];
      useQueueStore.getState().addToQueue(tracks);

      const state = useQueueStore.getState();
      expect(state.items).toMatchSnapshot();
    });

    it('creates items with default status and metadata', () => {
      const track = createMockTrack('Test');
      useQueueStore.getState().addToQueue([track]);

      const state = useQueueStore.getState();
      expect(state.items).toMatchSnapshot();
    });
  });

  describe('addNext', () => {
    it('inserts tracks after current index', () => {
      const initial = [
        createMockTrack('Track 1'),
        createMockTrack('Track 2'),
        createMockTrack('Track 3'),
      ];
      useQueueStore.getState().addToQueue(initial);
      useQueueStore.setState({ currentIndex: 1 });

      useQueueStore.getState().addNext([createMockTrack('New Track')]);

      const state = useQueueStore.getState();
      expect(state.items).toHaveLength(4);
      expect(state.items[2].track.title).toBe('New Track');
      expect(state.items[3].track.title).toBe('Track 3');
    });
  });

  describe('addAt', () => {
    it('inserts tracks at specified index', () => {
      useQueueStore
        .getState()
        .addToQueue([createMockTrack('A'), createMockTrack('C')]);

      useQueueStore.getState().addAt([createMockTrack('B')], 1);

      const titles = useQueueStore
        .getState()
        .items.map((item) => item.track.title);
      expect(titles).toEqual(['A', 'B', 'C']);
    });

    it('adjusts currentIndex when inserting before it', () => {
      useQueueStore
        .getState()
        .addToQueue([
          createMockTrack('A'),
          createMockTrack('B'),
          createMockTrack('C'),
        ]);
      useQueueStore.setState({ currentIndex: 2 });

      useQueueStore.getState().addAt([createMockTrack('X')], 1);

      expect(useQueueStore.getState().currentIndex).toBe(3);
    });
  });

  describe('removeByIds', () => {
    it('removes items by their IDs', () => {
      useQueueStore
        .getState()
        .addToQueue([
          createMockTrack('A'),
          createMockTrack('B'),
          createMockTrack('C'),
        ]);
      const ids = useQueueStore.getState().items.map((item) => item.id);

      useQueueStore.getState().removeByIds([ids[1]]);

      const state = useQueueStore.getState();
      expect(state.items).toHaveLength(2);
      expect(state.items[0].track.title).toBe('A');
      expect(state.items[1].track.title).toBe('C');
    });

    it('adjusts currentIndex when removing items before it', () => {
      useQueueStore
        .getState()
        .addToQueue([
          createMockTrack('A'),
          createMockTrack('B'),
          createMockTrack('C'),
        ]);
      useQueueStore.setState({ currentIndex: 2 });
      const ids = useQueueStore.getState().items.map((item) => item.id);

      useQueueStore.getState().removeByIds([ids[0], ids[1]]);

      expect(useQueueStore.getState().currentIndex).toBe(0);
    });
  });

  describe('removeByIndices', () => {
    it('removes items by their indices', () => {
      useQueueStore
        .getState()
        .addToQueue([
          createMockTrack('A'),
          createMockTrack('B'),
          createMockTrack('C'),
        ]);

      useQueueStore.getState().removeByIndices([0, 2]);

      const state = useQueueStore.getState();
      expect(state.items).toHaveLength(1);
      expect(state.items[0].track.title).toBe('B');
    });
  });

  describe('clearQueue', () => {
    it('removes all items and resets index', () => {
      useQueueStore
        .getState()
        .addToQueue([createMockTrack('A'), createMockTrack('B')]);
      useQueueStore.setState({ currentIndex: 1 });

      useQueueStore.getState().clearQueue();

      const state = useQueueStore.getState();
      expect(state.items).toHaveLength(0);
      expect(state.currentIndex).toBe(0);
    });
  });

  describe('reorder', () => {
    it('moves item from one position to another and updates the current index', () => {
      useQueueStore
        .getState()
        .addToQueue([
          createMockTrack('A'),
          createMockTrack('B'),
          createMockTrack('C'),
        ]);

      useQueueStore.getState().reorder(0, 2);

      const titles = useQueueStore
        .getState()
        .items.map((item) => item.track.title);
      expect(titles).toEqual(['B', 'C', 'A']);
      expect(useQueueStore.getState().currentIndex).toBe(2);
    });

    it('adjusts currentIndex when moving item across it', () => {
      useQueueStore
        .getState()
        .addToQueue([
          createMockTrack('A'),
          createMockTrack('B'),
          createMockTrack('C'),
        ]);
      useQueueStore.setState({ currentIndex: 1 });

      useQueueStore.getState().reorder(0, 2);

      expect(useQueueStore.getState().currentIndex).toBe(0);
    });
  });

  describe('moveBefore', () => {
    beforeEach(() => {
      mockUuid.willReturn('A', 'B', 'C');
      useQueueStore
        .getState()
        .addToQueue([
          createMockTrack('A'),
          createMockTrack('B'),
          createMockTrack('C'),
        ]);
    });

    it('moves an item in front of another item', () => {
      useQueueStore.getState().moveBefore('C', 'A');

      const titles = useQueueStore
        .getState()
        .items.map((item) => item.track.title);
      expect(titles).toEqual(['C', 'A', 'B']);
    });

    it('moves an item to the end when there is no item to move it before', () => {
      useQueueStore.getState().moveBefore('A', null);

      const titles = useQueueStore
        .getState()
        .items.map((item) => item.track.title);
      expect(titles).toEqual(['B', 'C', 'A']);
    });

    it('keeps the current item current when other items move around it', () => {
      useQueueStore.setState({ currentIndex: 1 });

      useQueueStore.getState().moveBefore('A', null);

      expect(useQueueStore.getState().getCurrentItem()?.id).toBe('B');
    });

    it('keeps the current item current when it is the item that moves', () => {
      useQueueStore.getState().moveBefore('A', 'C');

      const titles = useQueueStore
        .getState()
        .items.map((item) => item.track.title);
      expect(titles).toEqual(['B', 'A', 'C']);
      expect(useQueueStore.getState().getCurrentItem()?.id).toBe('A');
    });

    it('leaves the queue unchanged when the item to move is not in the queue', () => {
      useQueueStore.getState().moveBefore('missing', 'A');

      const titles = useQueueStore
        .getState()
        .items.map((item) => item.track.title);
      expect(titles).toEqual(['A', 'B', 'C']);
    });

    it('moves an item to the end when the item to move it before is not in the queue', () => {
      useQueueStore.getState().moveBefore('A', 'missing');

      const titles = useQueueStore
        .getState()
        .items.map((item) => item.track.title);
      expect(titles).toEqual(['B', 'C', 'A']);
    });
  });

  describe('updateItemState', () => {
    it('updates specific item properties', () => {
      useQueueStore.getState().addToQueue([createMockTrack('Track')]);
      const itemId = useQueueStore.getState().items[0].id;

      useQueueStore.getState().updateItemState(itemId, {
        status: 'loading',
      });

      const item = useQueueStore.getState().items[0];
      expect(item.status).toBe('loading');
    });
  });

  describe('updateCandidate', () => {
    it('does nothing when the item is no longer in the queue', () => {
      useQueueStore.getState().addToQueue([createMockTrack('Track')]);
      const stateBefore = useQueueStore.getState();

      useQueueStore
        .getState()
        .updateCandidate('missing-id', createMockCandidate('c1', 'Stream 1'));

      expect(useQueueStore.getState()).toEqual(stateBefore);
    });
  });

  describe('removeCandidate', () => {
    it('removes the matching candidate from the item', () => {
      useQueueStore.getState().addToQueue([createMockTrack('Track')]);
      const itemId = useQueueStore.getState().items[0].id;
      useQueueStore.getState().updateItemState(itemId, {
        track: {
          ...useQueueStore.getState().items[0].track,
          streamCandidates: [
            createMockCandidate('c1', 'Stream 1'),
            createMockCandidate('c2', 'Stream 2'),
          ],
        },
      });

      useQueueStore.getState().removeCandidate(itemId, 'c1');

      const item = useQueueStore.getState().items[0];
      expect(item.track.streamCandidates).toEqual([
        createMockCandidate('c2', 'Stream 2'),
      ]);
    });

    it('does nothing when the item is no longer in the queue', () => {
      useQueueStore.getState().addToQueue([createMockTrack('Track')]);
      const stateBefore = useQueueStore.getState();

      useQueueStore.getState().removeCandidate('missing-id', 'c1');

      expect(useQueueStore.getState()).toEqual(stateBefore);
    });
  });

  describe('selectCandidate', () => {
    it('does nothing when the item is no longer in the queue', () => {
      useQueueStore.getState().addToQueue([createMockTrack('Track')]);
      const stateBefore = useQueueStore.getState();

      useQueueStore.getState().selectCandidate('missing-id', 'c1');

      expect(useQueueStore.getState()).toEqual(stateBefore);
    });

    it('keeps offline download precedence when selecting the local candidate', () => {
      clearAllOfflineBypass();
      useQueueStore.getState().addToQueue([createMockTrack('Track')]);
      const itemId = useQueueStore.getState().items[0].id;
      useQueueStore.getState().updateItemState(itemId, {
        track: {
          ...useQueueStore.getState().items[0].track,
          streamCandidates: [
            {
              ...createMockCandidate('local', 'Local'),
              stream: {
                url: 'http://127.0.0.1:9100/local/track.m4a',
                protocol: 'http',
                source: { provider: 'local', id: 'local' },
              },
            },
            createMockCandidate('remote', 'Remote'),
          ],
        },
      });

      useQueueStore.getState().selectCandidate(itemId, 'remote');
      expect(isOfflineBypassed(itemId)).toBe(true);
      useQueueStore.getState().selectCandidate(itemId, 'local');
      expect(isOfflineBypassed(itemId)).toBe(false);
      clearAllOfflineBypass();
    });
  });

  describe('navigation', () => {
    beforeEach(() => {
      useQueueStore
        .getState()
        .addToQueue([
          createMockTrack('Track 1'),
          createMockTrack('Track 2'),
          createMockTrack('Track 3'),
        ]);
    });

    it('goToNext increments currentIndex', () => {
      useQueueStore.getState().goToNext();
      expect(useQueueStore.getState().currentIndex).toBe(1);
    });

    it('goToNext stops at end of queue', () => {
      useQueueStore.setState({ currentIndex: 2 });
      useQueueStore.getState().goToNext();
      expect(useQueueStore.getState().currentIndex).toBe(2);
    });

    it('goToPrevious decrements currentIndex', () => {
      useQueueStore.setState({ currentIndex: 2 });
      useQueueStore.getState().goToPrevious();
      expect(useQueueStore.getState().currentIndex).toBe(1);
    });

    it('goToPrevious stops at start of queue', () => {
      useQueueStore.getState().goToPrevious();
      expect(useQueueStore.getState().currentIndex).toBe(0);
    });

    it('goToIndex sets currentIndex to valid position', () => {
      useQueueStore.getState().goToIndex(2);
      expect(useQueueStore.getState().currentIndex).toBe(2);
    });

    it('goToIndex ignores out-of-bounds values', () => {
      useQueueStore.getState().goToIndex(10);
      expect(useQueueStore.getState().currentIndex).toBe(0);
    });

    it('goToId finds and navigates to item by ID', () => {
      const items = useQueueStore.getState().items;
      useQueueStore.getState().goToId(items[2].id);
      expect(useQueueStore.getState().currentIndex).toBe(2);
    });

    it('goToIndex to the current index does not stop playback', () => {
      useSoundStore.setState({ status: 'playing' });
      useQueueStore.getState().goToIndex(0);
      expect(useSoundStore.getState().status).toBe('playing');
    });

    it('goToId with the current item id does not stop playback', () => {
      useSoundStore.setState({ status: 'playing' });
      const items = useQueueStore.getState().items;
      useQueueStore.getState().goToId(items[0].id);
      expect(useSoundStore.getState().status).toBe('playing');
    });

    it('getCurrentItem returns the current queue item', () => {
      useQueueStore.setState({ currentIndex: 1 });
      const current = useQueueStore.getState().getCurrentItem();
      expect(current?.track.title).toBe('Track 2');
    });

    it('goToNext wraps to start when repeat mode is all', () => {
      useQueueStore.setState({ currentIndex: 2 });
      useSettingsStore.setState({ values: { 'core.playback.repeat': 'all' } });
      useQueueStore.getState().goToNext();
      expect(useQueueStore.getState().currentIndex).toBe(0);
    });

    it('goToPrevious wraps to end when repeat mode is all', () => {
      useSettingsStore.setState({ values: { 'core.playback.repeat': 'all' } });
      useQueueStore.getState().goToPrevious();
      expect(useQueueStore.getState().currentIndex).toBe(2);
    });
  });

  describe('persistence', () => {
    it('initializeQueueStore restores state from storage', async () => {
      useQueueStore
        .getState()
        .addToQueue([createMockTrack('A'), createMockTrack('B')]);
      useQueueStore.getState().goToIndex(1);
      await queueSaved();
      useQueueStore.setState(useQueueStore.getInitialState());

      await initializeQueueStore();

      const state = useQueueStore.getState();
      expect(state.items.map((item) => item.track.title)).toEqual(['A', 'B']);
      expect(state.getCurrentItem()?.track.title).toBe('B');
      expect(state.isReady).toBe(true);
    });

    it('restores items, currentIndex, and shuffle playOrder after a simulated process restart', async () => {
      useQueueStore
        .getState()
        .addToQueue([
          createMockTrack('A'),
          createMockTrack('B'),
          createMockTrack('C'),
        ]);
      useSettingsStore.setState({
        values: { 'core.playback.shuffle': true },
      });
      await vi.waitFor(() =>
        expect(useQueueStore.getState().playOrder).toHaveLength(3),
      );
      useQueueStore.getState().goToNext();

      const saved = useQueueStore.getState();
      const savedIds = saved.items.map((item) => item.id);
      expect(saved.currentIndex).toBeGreaterThan(0);
      expect(saved.playOrder).toHaveLength(savedIds.length);
      expect(new Set(saved.playOrder)).toEqual(new Set(savedIds));
      await queueSaved();

      useQueueStore.setState(useQueueStore.getInitialState());
      useSoundStore.setState({ src: null, status: 'stopped' });
      const startTrackSpy = vi.spyOn(playbackManager, 'startTrack');

      try {
        await useQueueStore.getState().loadFromDisk();

        const restored = useQueueStore.getState();
        expect(restored.items.map((item) => item.id)).toEqual(savedIds);
        expect(restored.currentIndex).toBe(saved.currentIndex);
        expect(restored.playOrder).toEqual(saved.playOrder);
        expect(restored.playCursor).toBe(saved.playCursor);
        expect(restored.isReady).toBe(true);

        expect(startTrackSpy).not.toHaveBeenCalled();
        expect(useSoundStore.getState().status).toBe('stopped');
        expect(useSoundStore.getState().src).toBeNull();
      } finally {
        startTrackSpy.mockRestore();
      }
    });

    it('sanitizes out-of-bounds currentIndex on load', async () => {
      const queueFile = new LazyStore('queue.json');
      await queueFile.set('queue.items', [createQueueItem('A')]);
      await queueFile.set('queue.currentIndex', 5);

      await initializeQueueStore();

      expect(useQueueStore.getState().currentIndex).toBe(0);
    });

    it('loads legacy queue keys and raw track items', async () => {
      const queueFile = new LazyStore('queue.json');
      await queueFile.set('items', [
        createMockTrack('Raw Legacy Track'),
        {
          id: 'wrapped',
          track: createMockTrack('Wrapped Legacy Track'),
        },
      ]);
      await queueFile.set('currentIndex', 1);

      await initializeQueueStore();

      const state = useQueueStore.getState();
      expect(state.items).toHaveLength(2);
      expect(state.items[0].id).toBe('legacy-queue-0');
      expect(state.items[0].track.title).toBe('Raw Legacy Track');
      expect(state.items[1].id).toBe('wrapped');
      expect(state.items[1].track.title).toBe('Wrapped Legacy Track');
      expect(state.currentIndex).toBe(1);
    });

    it('sanitizes malformed persisted queue entries instead of throwing', async () => {
      const queueFile = new LazyStore('queue.json');
      await queueFile.set('queue.items', [
        {
          id: 'good',
          track: createMockTrack('Good'),
          addedAtIso: '2026-01-01T00:00:00.000Z',
        },
        { id: 'no-track', track: { title: 'Broken' } },
        { id: 42, track: createMockTrack('Bad id') },
        null,
      ]);
      await queueFile.set('queue.currentIndex', 0);

      await initializeQueueStore();

      const state = useQueueStore.getState();
      expect(state.isReady).toBe(true);
      expect(state.items).toHaveLength(1);
      expect(state.items[0].id).toBe('good');
      expect(state.items[0].track.artists[0]?.name).toBe('Test Artist');
    });

    it('persists playNextTailId with the shuffle order', async () => {
      useQueueStore
        .getState()
        .addToQueue([createMockTrack('A'), createMockTrack('B')]);
      useSettingsStore.setState({
        values: { 'core.playback.shuffle': true },
      });
      await vi.waitFor(() =>
        expect(useQueueStore.getState().playOrder).toHaveLength(2),
      );

      useQueueStore.getState().addNext([createMockTrack('C')]);
      const tail = useQueueStore.getState().playNextTailId;
      expect(tail).not.toBeNull();
      await queueSaved();

      useQueueStore.setState(useQueueStore.getInitialState());
      await useQueueStore.getState().loadFromDisk();

      const restored = useQueueStore.getState();
      expect(restored.playNextTailId).toBe(tail);
      expect(restored.playOrder).toContain(tail!);
    });

    it('rebuilds a corrupted shuffle order that contains duplicate ids', async () => {
      const queueFile = new LazyStore('queue.json');
      const items = [createQueueItem('A'), createQueueItem('B')];
      await queueFile.set('queue.items', items);
      await queueFile.set('queue.currentIndex', 0);
      await queueFile.set('queue.playOrder', [items[0].id, items[0].id]);
      await queueFile.set('queue.playCursor', 0);
      useSettingsStore.setState({
        values: { 'core.playback.shuffle': true },
      });

      await initializeQueueStore();

      const restored = useQueueStore.getState();
      expect(restored.playOrder).toHaveLength(2);
      expect(new Set(restored.playOrder)).toEqual(
        new Set(items.map((item) => item.id)),
      );
      expect(restored.playOrder[restored.playCursor]).toBe(
        restored.getCurrentItem()?.id,
      );
    });

    it('does not overwrite the saved queue when shuffle settings hydrate before the queue loads', async () => {
      const queueFile = new LazyStore('queue.json');
      const items = [
        createQueueItem('A'),
        createQueueItem('B'),
        createQueueItem('C'),
      ];
      const savedOrder = [items[1].id, items[0].id, items[2].id];
      await queueFile.set('queue.items', items);
      await queueFile.set('queue.currentIndex', 1);
      await queueFile.set('queue.playOrder', savedOrder);
      await queueFile.set('queue.playCursor', 0);
      await queueFile.set('queue.playNextTailId', null);

      // Startup settings hydration fires the shuffle listeners while the
      // queue store is still empty. That must not persist an empty queue.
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
      const restored = useQueueStore.getState();
      expect(restored.items.map((item) => item.id)).toEqual(
        items.map((item) => item.id),
      );
      expect(restored.currentIndex).toBe(1);
      expect(restored.playOrder).toEqual(savedOrder);
      expect(restored.playCursor).toBe(0);
      expect(useSettingsStore.getState().getValue('core.playback.repeat')).toBe(
        'all',
      );
    });

    it('repairs a shuffle cursor that does not point at the restored current item', async () => {
      const queueFile = new LazyStore('queue.json');
      const items = [
        createQueueItem('A'),
        createQueueItem('B'),
        createQueueItem('C'),
      ];
      await queueFile.set('queue.items', items);
      await queueFile.set('queue.currentIndex', 2);
      await queueFile.set(
        'queue.playOrder',
        items.map((item) => item.id),
      );
      await queueFile.set('queue.playCursor', 0);
      await queueFile.set('queue.playNextTailId', items[0].id);
      useSettingsStore.setState({
        values: { 'core.playback.shuffle': true },
      });

      await initializeQueueStore();

      const restored = useQueueStore.getState();
      expect(restored.currentIndex).toBe(2);
      expect(restored.playCursor).toBe(2);
      expect(restored.playOrder[restored.playCursor]).toBe(items[2].id);
      expect(restored.playNextTailId).toBe(items[0].id);
    });

    it('sanitizes a non-integer or out-of-range saved index', async () => {
      const queueFile = new LazyStore('queue.json');
      const items = [createQueueItem('A'), createQueueItem('B')];
      await queueFile.set('queue.items', items);
      await queueFile.set('queue.currentIndex', 1.5);

      await initializeQueueStore();

      expect(useQueueStore.getState().currentIndex).toBe(0);
      expect(useQueueStore.getState().getCurrentItem()?.id).toBe(items[0].id);
    });

    it('flushes pending queue changes on pagehide and stops flushing after teardown', async () => {
      vi.useFakeTimers();
      const queueFile = new LazyStore('queue.json');
      startQueuePersistence();
      try {
        useQueueStore.getState().addToQueue([createMockTrack('Page Hide')]);
        window.dispatchEvent(new Event('pagehide'));
        await vi.advanceTimersByTimeAsync(0);
        expect(await queueFile.get('queue.items')).toHaveLength(1);

        stopQueuePersistence();
        useQueueStore
          .getState()
          .addToQueue([createMockTrack('After Teardown')]);
        window.dispatchEvent(new Event('pagehide'));
        await vi.advanceTimersByTimeAsync(0);
        expect(await queueFile.get('queue.items')).toHaveLength(1);
      } finally {
        stopQueuePersistence();
        vi.useRealTimers();
      }
    });
  });

  describe('long-running state integrity', () => {
    it('keeps currentIndex and playOrder consistent across 1000 operations', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.42);
      useSettingsStore.setState({
        values: { 'core.playback.shuffle': true },
      });
      useQueueStore
        .getState()
        .addToQueue(
          Array.from({ length: 20 }, (_, index) =>
            createMockTrack(`Seed ${index}`),
          ),
        );
      await vi.waitFor(() =>
        expect(useQueueStore.getState().playOrder).toHaveLength(20),
      );

      const assertConsistent = () => {
        const state = useQueueStore.getState();
        const itemIds = new Set(state.items.map((item) => item.id));

        expect(state.currentIndex).toBeGreaterThanOrEqual(0);
        expect(state.currentIndex).toBeLessThan(
          Math.max(1, state.items.length),
        );
        expect(state.playOrder).toHaveLength(state.items.length);
        expect(new Set(state.playOrder).size).toBe(state.playOrder.length);
        expect(state.playOrder.every((id) => itemIds.has(id))).toBe(true);
        expect(state.playCursor).toBeGreaterThanOrEqual(0);
        expect(state.playCursor).toBeLessThan(state.playOrder.length);
        expect(state.playOrder[state.playCursor]).toBe(
          state.items[state.currentIndex]?.id,
        );
      };

      for (let operation = 0; operation < 1000; operation++) {
        const state = useQueueStore.getState();
        switch (operation % 5) {
          case 0:
            state.addToQueue([createMockTrack(`Added ${operation}`)]);
            break;
          case 1:
            if (state.items.length > 5) {
              state.removeByIds([
                state.items[(operation * 7) % state.items.length].id,
              ]);
            }
            break;
          case 2:
            state.goToNext();
            break;
          case 3:
            state.goToPrevious();
            break;
          default:
            state.goToIndex((operation * 13) % state.items.length);
        }
        assertConsistent();
      }

      await queueSaved();
      vi.restoreAllMocks();
    });
  });
});
