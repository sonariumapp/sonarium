import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_THEME_ID } from '@nuclearplayer/themes';

import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import { setSetting, useSettingsStore } from './settingsStore';
import { hydrateThemeStore, useThemeStore } from './themeStore';

describe('themeStore hydrate', () => {
  beforeEach(() => {
    resetInMemoryTauriStore();
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
    useThemeStore.setState({
      marketplaceThemes: [],
      activeTheme: { type: 'basic', id: DEFAULT_THEME_ID },
    });
    document.documentElement.removeAttribute('data-theme-id');
    document.getElementById('advanced-theme')?.remove();
  });

  it('falls back to the default basic theme for an unknown theme id', async () => {
    await setSetting('core.theme.active.type', 'basic');
    await setSetting('core.theme.active.id', 'nuclear:deleted-theme');

    hydrateThemeStore();

    expect(useThemeStore.getState().activeTheme).toEqual({
      type: 'basic',
      id: DEFAULT_THEME_ID,
    });
    expect(document.documentElement.getAttribute('data-theme-id')).toBe(
      DEFAULT_THEME_ID,
    );
  });

  it('falls back to the Sonarium brand theme for the legacy nuclear:default id', async () => {
    await setSetting('core.theme.active.type', 'basic');
    await setSetting('core.theme.active.id', 'nuclear:default');

    hydrateThemeStore();

    expect(DEFAULT_THEME_ID).toBe('sonarium:brand');
    expect(useThemeStore.getState().activeTheme).toEqual({
      type: 'basic',
      id: 'sonarium:brand',
    });
    expect(document.documentElement.getAttribute('data-theme-id')).toBe(
      'sonarium:brand',
    );
  });

  it('falls back when the persisted marketplace theme is not installed', async () => {
    await setSetting('core.theme.active.type', 'marketplace');
    await setSetting('core.theme.active.id', 'missing-theme');
    useThemeStore.setState({ marketplaceThemes: [] });

    hydrateThemeStore();

    expect(useThemeStore.getState().activeTheme).toEqual({
      type: 'basic',
      id: DEFAULT_THEME_ID,
    });
  });

  it('keeps an installed marketplace theme and a valid basic theme', async () => {
    useThemeStore.setState({
      marketplaceThemes: [
        { id: 'sakura', name: 'Sakura', path: 'themes/store/sakura.json' },
      ],
    });
    await setSetting('core.theme.active.type', 'marketplace');
    await setSetting('core.theme.active.id', 'sakura');

    hydrateThemeStore();
    expect(useThemeStore.getState().activeTheme).toEqual({
      type: 'marketplace',
      id: 'sakura',
    });

    await setSetting('core.theme.active.type', 'basic');
    await setSetting('core.theme.active.id', 'nuclear:ember');
    hydrateThemeStore();
    expect(useThemeStore.getState().activeTheme).toEqual({
      type: 'basic',
      id: 'nuclear:ember',
    });
    expect(document.documentElement.getAttribute('data-theme-id')).toBe(
      'nuclear:ember',
    );
  });

  it('falls back to the default for malformed persisted values', async () => {
    useSettingsStore.setState({
      values: {
        'core.theme.active.type': 42,
        'core.theme.active.id': null,
      },
    });

    expect(() => hydrateThemeStore()).not.toThrow();
    expect(useThemeStore.getState().activeTheme).toEqual({
      type: 'basic',
      id: DEFAULT_THEME_ID,
    });
  });
});
