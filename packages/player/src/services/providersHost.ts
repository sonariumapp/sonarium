import { isUndefined } from 'lodash-es';

import type {
  MetadataProvider,
  ProviderDescriptor,
  ProviderKind,
  ProvidersHost,
} from '@nuclearplayer/plugin-sdk';

import {
  initializeProvidersStore,
  useProvidersStore,
} from '../stores/providersStore';
import { setupStreamingPairingSync } from './streamingPairingSync';

const PROVIDER_KINDS: ProviderKind[] = [
  'metadata',
  'streaming',
  'discovery',
  'lyrics',
  'dashboard',
  'playlists',
];

const PREFERRED_PROVIDER_IDS: Partial<Record<ProviderKind, string[]>> = {
  // The default stack for a new install: lossless audio from the built-in
  // Monochrome provider, with YouTube and SoundCloud as fallbacks, Spotify
  // metadata with Apple artwork behind it, and the Deezer dashboard. The old
  // downloaded `monochrome` id stays listed as a last resort for installs that
  // still have it; `resolveActiveOnBootstrap` migrates it to the built-in one.
  metadata: ['spotify', 'apple-artwork'],
  streaming: ['sonarium-monochrome', 'youtube', 'soundcloud', 'monochrome'],
  dashboard: ['deezer'],
};

const createProvidersHost = (): ProvidersHost => {
  const byKind = new Map<ProviderKind, Map<string, ProviderDescriptor>>();
  const byId = new Map<string, ProviderDescriptor>();
  const subscribers = new Set<() => void>();
  const autoSelected = new Map<ProviderKind, string>();

  const notify = () => {
    for (const listener of subscribers) {
      listener();
    }
  };

  const firstOfKind = (kind: ProviderKind): ProviderDescriptor | undefined =>
    byKind.get(kind)?.values().next().value;

  const isRegistered = (providerId: string | undefined): boolean =>
    !isUndefined(providerId) && byId.has(providerId);

  const findPreferred = (
    kind: ProviderKind,
  ): ProviderDescriptor | undefined => {
    const needles = PREFERRED_PROVIDER_IDS[kind];
    if (!needles) {
      return undefined;
    }
    const providers = Array.from(byKind.get(kind)?.values() ?? []);
    for (const needle of needles) {
      const exact = providers.find((provider) => provider.id === needle);
      if (exact) {
        return exact;
      }
      const partial = providers.find((provider) =>
        provider.id.toLowerCase().includes(needle),
      );
      if (partial) {
        return partial;
      }
    }
    return undefined;
  };

  const pairedStreamingProviderIdFor = (
    metadataProviderId: string | undefined,
  ): string | undefined => {
    const metadataProvider = metadataProviderId
      ? (byId.get(metadataProviderId) as MetadataProvider)
      : undefined;
    const pairedId = metadataProvider?.streamingProviderId;
    return isRegistered(pairedId) ? pairedId : undefined;
  };

  useProvidersStore.subscribe(() => notify());

  return {
    register<T extends ProviderDescriptor>(provider: T): string {
      const kindMap = byKind.get(provider.kind) ?? new Map();
      kindMap.set(provider.id, provider);
      byKind.set(provider.kind, kindMap);
      byId.set(provider.id, provider);

      const store = useProvidersStore.getState();
      // Activate the first registered provider if no selection is persisted.
      // A persisted id that isn't registered yet is preserved: the matching
      // provider may still register later.
      if (!store.getActive(provider.kind)) {
        store.setActive(provider.kind, provider.id);
        autoSelected.set(provider.kind, provider.id);
      }

      notify();
      return provider.id;
    },

    unregister(providerId: string): boolean {
      const current = byId.get(providerId);
      if (!current) {
        return false;
      }
      byId.delete(providerId);
      const kindMap = byKind.get(current.kind);
      kindMap?.delete(providerId);
      if (kindMap?.size === 0) {
        byKind.delete(current.kind);
      }

      const store = useProvidersStore.getState();
      if (store.getActive(current.kind) === providerId) {
        const fallback =
          findPreferred(current.kind) ?? firstOfKind(current.kind);
        if (fallback) {
          store.setActive(current.kind, fallback.id);
        } else {
          store.clearActive(current.kind);
        }
      }

      notify();
      return true;
    },

    list<K extends ProviderKind = ProviderKind>(kind?: K) {
      if (kind) {
        const map = byKind.get(kind as ProviderKind);
        return (map ? Array.from(map.values()) : []) as ProviderDescriptor<K>[];
      }
      const all: ProviderDescriptor[] = [];
      for (const map of byKind.values()) {
        for (const value of map.values()) {
          all.push(value);
        }
      }
      return all as ProviderDescriptor<K>[];
    },

    get<T extends ProviderDescriptor>(
      providerId: string | undefined,
      kind: ProviderKind,
    ) {
      if (!providerId) {
        return undefined;
      }
      const provider = byId.get(providerId);
      if (!provider || provider.kind !== kind) {
        return undefined;
      }
      return provider as T;
    },

    clear() {
      byKind.clear();
      byId.clear();
      autoSelected.clear();
      useProvidersStore.getState().clearAllActive();
      notify();
    },

    getActive(kind: ProviderKind) {
      return useProvidersStore.getState().getActive(kind);
    },

    setActive(kind: ProviderKind, providerId: string) {
      autoSelected.delete(kind);
      useProvidersStore.getState().setActive(kind, providerId);
    },

    subscribe(listener: () => void) {
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
      };
    },

    resolveActiveOnBootstrap() {
      const store = useProvidersStore.getState();
      const resolvedByBootstrap: Partial<Record<ProviderKind, boolean>> = {};

      PROVIDER_KINDS.forEach((kind) => {
        const current = store.getActive(kind);
        const autoId = autoSelected.get(kind);
        const isAutoSelected = autoId !== undefined && current === autoId;
        if (isRegistered(current) && !isAutoSelected) {
          return;
        }
        const preferred = findPreferred(kind);
        const fallback = preferred ?? firstOfKind(kind);
        if (!fallback) {
          return;
        }
        resolvedByBootstrap[kind] = true;
        store.setActive(kind, fallback.id);
        if (preferred) {
          autoSelected.delete(kind);
        }
      });

      const pairedStreamingProviderId = pairedStreamingProviderIdFor(
        store.getActive('metadata'),
      );
      const activeStreamingId = store.getActive('streaming');
      const preferredStreaming = findPreferred('streaming');
      const keepPreferredStreaming =
        preferredStreaming !== undefined &&
        activeStreamingId === preferredStreaming.id;
      // A metadata plugin can advertise a streamer (SoundCloud does). That
      // pairing must not displace the preferred lossless provider once the
      // bootstrap has selected it; the explicit Sources choice still wins.
      // Explicit/persisted non-auto selections are never overridden by pairing.
      const keepLossless =
        activeStreamingId?.toLowerCase().includes('monochrome') === true;
      const canAutoPairStreaming =
        resolvedByBootstrap.streaming === true ||
        !isRegistered(activeStreamingId);
      if (
        pairedStreamingProviderId &&
        activeStreamingId !== pairedStreamingProviderId &&
        !keepPreferredStreaming &&
        !keepLossless &&
        canAutoPairStreaming
      ) {
        store.setActive('streaming', pairedStreamingProviderId);
      }

      // The downloaded Monochrome plugin used `monochrome-stream`. Move those
      // installs onto the built-in provider, which owns the native session and
      // keeps lossless playback working without the old plugin's challenge.
      if (
        store.getActive('streaming') === 'monochrome-stream' &&
        isRegistered('sonarium-monochrome')
      ) {
        store.setActive('streaming', 'sonarium-monochrome');
      }

      notify();
    },
  };
};

export const providersHost: ProvidersHost = createProvidersHost();

setupStreamingPairingSync(providersHost);

// Startup awaits this before registering providers. Loading the persisted
// selection later would wipe an auto-selected provider and let the first
// plugin (SoundCloud) win over the Monochrome preference.
// A corrupt provider file or a failed IPC must not abort the whole startup.
// Falling back to an empty selection is safe; the bootstrap re-picks.
export const providersStoreReady: Promise<void> =
  initializeProvidersStore().catch(() => {});
