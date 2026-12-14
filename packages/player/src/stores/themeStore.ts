import { create } from 'zustand';

import {
  clearAdvancedTheme,
  DEFAULT_THEME_ID,
  getBasicThemeModes,
  listBasicThemes,
  setThemeId,
} from '@nuclearplayer/themes';

import { setSetting, useSettingsStore } from './settingsStore';

export type AdvancedThemeFile = {
  id?: string;
  path: string;
  name: string;
};

export type BasicTheme = { type: 'basic'; id: string };
export type MarketplaceTheme = { type: 'marketplace'; id: string };

export type ActiveTheme = BasicTheme | MarketplaceTheme;

const activeThemeId = (theme: ActiveTheme): string => theme.id;

const persistActiveTheme = async (theme: ActiveTheme) => {
  await setSetting('core.theme.active.type', theme.type);
  await setSetting('core.theme.active.id', activeThemeId(theme));
};

const resolveBasicThemeId = (id: string): string => {
  const known = listBasicThemes().some((theme) => theme.id === id);
  return known ? id : DEFAULT_THEME_ID;
};

const applyBasicThemeDom = (id: string): void => {
  try {
    clearAdvancedTheme();
    setThemeId(id);
  } catch {
    // No DOM (SSR/tests) or a restricted host; the store still updates.
  }
};

type ThemeStoreState = {
  marketplaceThemes: AdvancedThemeFile[];
  activeTheme: ActiveTheme;

  setMarketplaceThemes: (themes: AdvancedThemeFile[]) => void;
  selectBasicTheme: (id: string) => Promise<void>;
  selectMarketplaceTheme: (id: string) => Promise<void>;
  isSelected: (theme: ActiveTheme) => boolean;
  isBasicThemeSelected: () => boolean;
  isMarketplaceThemeSelected: () => boolean;
  isMarketplaceThemeActive: (id: string) => boolean;
  getMarketplaceThemePath: (id: string) => string | undefined;
  hydrate: () => void;
};

export const useThemeStore = create<ThemeStoreState>((set, get) => ({
  marketplaceThemes: [],
  activeTheme: { type: 'basic', id: DEFAULT_THEME_ID },

  setMarketplaceThemes: (marketplaceThemes) => set({ marketplaceThemes }),

  selectBasicTheme: async (id) => {
    const resolvedId = resolveBasicThemeId(id);
    applyBasicThemeDom(resolvedId);
    const theme: BasicTheme = { type: 'basic', id: resolvedId };
    set({ activeTheme: theme });
    // Do not leave a light preference attached to a dark-only theme.
    if (
      !getBasicThemeModes(resolvedId).includes('light') &&
      useSettingsStore.getState().getValue('core.theme.mode') === 'light'
    ) {
      await setSetting('core.theme.mode', 'dark');
    }
    await persistActiveTheme(theme);
  },

  selectMarketplaceTheme: async (id) => {
    const theme: MarketplaceTheme = { type: 'marketplace', id };
    set({ activeTheme: theme });
    await persistActiveTheme(theme);
  },

  isSelected: (theme) => {
    const { activeTheme } = get();
    return (
      activeTheme.type === theme.type &&
      activeThemeId(activeTheme) === activeThemeId(theme)
    );
  },

  isBasicThemeSelected: () => get().activeTheme.type === 'basic',
  isMarketplaceThemeSelected: () => get().activeTheme.type === 'marketplace',
  isMarketplaceThemeActive: (id) => {
    const { activeTheme } = get();
    return activeTheme.type === 'marketplace' && activeTheme.id === id;
  },

  getMarketplaceThemePath: (id) => {
    return get().marketplaceThemes.find((entry) => entry.id === id)?.path;
  },

  hydrate: () => {
    const settings = useSettingsStore.getState();
    const rawType = settings.getValue('core.theme.active.type');
    const rawId = settings.getValue('core.theme.active.id');
    const type = typeof rawType === 'string' ? rawType : undefined;
    const id = typeof rawId === 'string' ? rawId.trim() : '';

    if (type === 'basic' && id) {
      const resolvedId = resolveBasicThemeId(id);
      set({ activeTheme: { type: 'basic', id: resolvedId } });
      applyBasicThemeDom(resolvedId);
      return;
    }
    if (
      type === 'marketplace' &&
      id &&
      get().marketplaceThemes.some((theme) => theme.id === id)
    ) {
      set({ activeTheme: { type: 'marketplace', id } });
      return;
    }
    // Missing/unknown/legacy persisted themes fall back to the default basic
    // theme instead of leaving an unknown data-theme-id in the document.
    set({ activeTheme: { type: 'basic', id: DEFAULT_THEME_ID } });
    applyBasicThemeDom(DEFAULT_THEME_ID);
  },
}));

export const hydrateThemeStore = (): void => {
  useThemeStore.getState().hydrate();
};
