import { LazyStore } from '@tauri-apps/plugin-store';
import { create } from 'zustand';

import type { ProviderKind } from '@nuclearplayer/plugin-sdk';

import { isRecord } from '../utils/persistedData';

const STORE_FILE = 'active-providers.json';
const STORE_KEY = 'active';
const store = new LazyStore(STORE_FILE);

type ProvidersStoreState = {
  active: Record<string, string>;
  loadFromDisk: () => Promise<void>;
  getActive: (kind: ProviderKind) => string | undefined;
  setActive: (kind: ProviderKind, providerId: string) => void;
  clearActive: (kind: ProviderKind) => void;
  clearAllActive: () => void;
};

const saveToDisk = async (): Promise<void> => {
  const { active } = useProvidersStore.getState();
  await store.set(STORE_KEY, active);
  await store.save();
};

export const useProvidersStore = create<ProvidersStoreState>((set, get) => ({
  active: {},

  loadFromDisk: async () => {
    let active: Record<string, string> = {};
    try {
      const record = await store.get<unknown>(STORE_KEY);
      if (isRecord(record)) {
        active = Object.fromEntries(
          Object.entries(record).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        );
      } else if (record != null) {
        console.warn('Ignoring invalid stored active provider selections');
      }
    } catch (error) {
      console.warn('Failed to read active providers; using defaults', error);
    }
    set({ active });
  },

  getActive: (kind: ProviderKind): string | undefined => {
    return get().active[kind];
  },

  setActive: (kind: ProviderKind, providerId: string) => {
    set((state) => ({
      active: { ...state.active, [kind]: providerId },
    }));
    void saveToDisk();
  },

  clearActive: (kind: ProviderKind) => {
    set((state) => {
      const rest = Object.fromEntries(
        Object.entries(state.active).filter(([key]) => key !== kind),
      );
      return { active: rest };
    });
    void saveToDisk();
  },

  clearAllActive: () => {
    set({ active: {} });
    void saveToDisk();
  },
}));

export const initializeProvidersStore = async (): Promise<void> => {
  await useProvidersStore.getState().loadFromDisk();
};
