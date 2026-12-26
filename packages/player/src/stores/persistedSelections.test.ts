import { LazyStore } from '@tauri-apps/plugin-store';
import { beforeEach, describe, expect, it } from 'vitest';

import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import { useProvidersStore } from './providersStore';
import { useShortcutsStore } from './shortcutsStore';

describe('persisted selection stores', () => {
  beforeEach(() => {
    resetInMemoryTauriStore();
    useShortcutsStore.setState({ overrides: {}, isRecording: false });
    useProvidersStore.setState({ active: {} });
  });

  it('filters invalid shortcut overrides and ignores non-object state', async () => {
    const stores = [new LazyStore('shortcuts.json')] as const;
    await stores[0].set('shortcuts.overrides', {
      'playback.toggle': 'Space',
      broken: 42,
    });

    await useShortcutsStore.getState().loadFromDisk();
    expect(useShortcutsStore.getState().overrides).toEqual({
      'playback.toggle': 'Space',
    });

    await stores[0].set('shortcuts.overrides', 'broken');
    await useShortcutsStore.getState().loadFromDisk();
    expect(useShortcutsStore.getState().overrides).toEqual({});
  });

  it('filters invalid active provider selections and ignores non-object state', async () => {
    const store = new LazyStore('active-providers.json');
    await store.set('active', {
      metadata: 'spotify',
      streaming: 123,
    });

    await useProvidersStore.getState().loadFromDisk();
    expect(useProvidersStore.getState().active).toEqual({
      metadata: 'spotify',
    });

    await store.set('active', ['broken']);
    await useProvidersStore.getState().loadFromDisk();
    expect(useProvidersStore.getState().active).toEqual({});
  });
});
