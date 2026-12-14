import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createQueueItem } from '../../test/fixtures/queue';
import { resetInMemoryTauriStore } from '../../test/utils/inMemoryTauriStore';
import { useSettingsStore } from '../settingsStore';
import { useQueueStore } from './queueStore';

const commandMocks = await vi.hoisted(async () => {
  const { TauriCommandMocks } = await import('../../test/utils/commandMocks');
  return new TauriCommandMocks();
});

vi.mock('../../services/tauri/bindings', () => commandMocks.moduleFactory());

const playedEntry = (title: string, plays: number) => ({
  title,
  artists: ['Test Artist'],
  artworkUrl: null,
  msPlayed: plays * 1000,
  plays,
});

const currentTitles = () => {
  const titleById = new Map(
    useQueueStore.getState().items.map((item) => [item.id, item.track.title]),
  );
  return useQueueStore.getState().playOrder.map((id) => titleById.get(id));
};

describe('queue shuffle modes', () => {
  beforeEach(() => {
    resetInMemoryTauriStore();
    commandMocks.reset();
    useQueueStore.setState(useQueueStore.getInitialState());
    useSettingsStore.setState({ values: {} });
    // Constant rng makes weighted picks deterministic: strict order by weight.
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('orders the shuffled queue least-played first in explore mode', async () => {
    commandMocks
      .command('historyTopTracks')
      .mockResolvedValue([
        playedEntry('A', 100),
        playedEntry('B', 3),
        playedEntry('C', 0),
        playedEntry('D', 100),
        playedEntry('E', 100),
      ]);
    useQueueStore
      .getState()
      .addToQueue(
        ['A', 'B', 'C', 'D', 'E'].map((title) => createQueueItem(title).track),
      );
    useSettingsStore.setState({
      values: {
        'core.playback.shuffle': true,
        'core.playback.shuffleMode': 'explore',
      },
    });

    await vi.waitFor(() =>
      expect(currentTitles()).toEqual(['A', 'C', 'B', 'D', 'E']),
    );

    // The current item keeps the first slot, the rest follow play counts.
    expect(currentTitles()).toEqual(['A', 'C', 'B', 'D', 'E']);
  });

  it('blends play counts into the order in balanced mode', async () => {
    commandMocks
      .command('historyTopTracks')
      .mockResolvedValue([
        playedEntry('A', 50),
        playedEntry('B', 0),
        playedEntry('C', 50),
        playedEntry('D', 50),
        playedEntry('E', 50),
      ]);
    useQueueStore
      .getState()
      .addToQueue(
        ['A', 'B', 'C', 'D', 'E'].map((title) => createQueueItem(title).track),
      );
    useSettingsStore.setState({
      values: {
        'core.playback.shuffle': true,
        'core.playback.shuffleMode': 'balanced',
      },
    });

    await vi.waitFor(() =>
      expect(currentTitles()).toEqual(['A', 'B', 'C', 'D', 'E']),
    );

    expect(currentTitles()).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('does not consult history in random mode', async () => {
    useQueueStore
      .getState()
      .addToQueue(['A', 'B', 'C'].map((title) => createQueueItem(title).track));
    useSettingsStore.setState({
      values: { 'core.playback.shuffle': true },
    });

    await vi.waitFor(() =>
      expect(useQueueStore.getState().playOrder).toHaveLength(3),
    );

    expect(commandMocks.command('historyTopTracks')).not.toHaveBeenCalled();
    expect(currentTitles()).toHaveLength(3);
  });

  it('keeps a valid order while explore play counts load and preserves edits made meanwhile', async () => {
    let resolveHistory:
      ((entries: Array<Record<string, unknown>>) => void) | undefined;
    commandMocks.command('historyTopTracks').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveHistory = resolve;
        }),
    );
    useQueueStore
      .getState()
      .addToQueue(['A', 'B', 'C'].map((title) => createQueueItem(title).track));
    useSettingsStore.setState({
      values: {
        'core.playback.shuffle': true,
        'core.playback.shuffleMode': 'explore',
      },
    });
    await vi.waitFor(() => expect(resolveHistory).toBeDefined());

    const immediate = useQueueStore.getState();
    expect(immediate.playOrder).toHaveLength(3);
    expect(immediate.playOrder[immediate.playCursor]).toBe(
      immediate.getCurrentItem()?.id,
    );

    useQueueStore.getState().goToNext();
    useQueueStore.getState().addNext([createQueueItem('Extra').track]);
    const edited = useQueueStore.getState();
    expect(edited.currentIndex).toBeGreaterThanOrEqual(0);
    expect(edited.playNextTailId).not.toBeNull();

    resolveHistory?.([
      playedEntry('A', 100),
      playedEntry('B', 100),
      playedEntry('C', 0),
      playedEntry('Extra', 100),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const after = useQueueStore.getState();
    expect(after.playOrder).toEqual(edited.playOrder);
    expect(after.playCursor).toEqual(edited.playCursor);
    expect(after.playNextTailId).toEqual(edited.playNextTailId);
    expect(after.currentIndex).toEqual(edited.currentIndex);
  });

  it('re-shuffles the whole queue by play count on shuffleQueue in explore mode', async () => {
    commandMocks
      .command('historyTopTracks')
      .mockResolvedValue([
        playedEntry('A', 100),
        playedEntry('B', 3),
        playedEntry('C', 0),
        playedEntry('D', 100),
        playedEntry('E', 100),
      ]);
    useQueueStore
      .getState()
      .addToQueue(
        ['A', 'B', 'C', 'D', 'E'].map((title) => createQueueItem(title).track),
      );
    useSettingsStore.setState({
      values: {
        'core.playback.shuffle': true,
        'core.playback.shuffleMode': 'explore',
      },
    });
    await vi.waitFor(() =>
      expect(currentTitles()).toEqual(['A', 'C', 'B', 'D', 'E']),
    );

    useQueueStore.getState().shuffleQueue(true);

    expect(currentTitles()).toEqual(['C', 'B', 'A', 'D', 'E']);
    expect(useQueueStore.getState().currentIndex).toBe(
      useQueueStore
        .getState()
        .items.findIndex((item) => item.track.title === 'C'),
    );
  });
});
