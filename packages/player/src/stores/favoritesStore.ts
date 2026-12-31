import { LazyStore } from '@tauri-apps/plugin-store';
import { create } from 'zustand';

import type {
  AlbumRef,
  ArtistRef,
  ProviderRef,
  Track,
} from '@nuclearplayer/model';
import type { FavoriteEntry, FavoritesData } from '@nuclearplayer/plugin-sdk';

import {
  isRecord,
  LEGACY_TIMESTAMP_ISO,
  sanitizeAlbumRef,
  sanitizeArtistRef,
  sanitizeTrack,
} from '../utils/persistedData';

export type { FavoriteEntry, FavoritesData };

const FAVORITES_FILE = 'favorites.json';
const store = new LazyStore(FAVORITES_FILE);

type RefWithSource = { source: ProviderRef };

type FavoritesState = FavoritesData & {
  loaded: boolean;

  loadFromDisk: () => Promise<void>;

  addTrack: (track: Track) => Promise<void>;
  removeTrack: (source: ProviderRef) => Promise<void>;
  isTrackFavorite: (source: ProviderRef) => boolean;

  addAlbum: (ref: AlbumRef) => Promise<void>;
  removeAlbum: (source: ProviderRef) => Promise<void>;
  isAlbumFavorite: (source: ProviderRef) => boolean;

  addArtist: (ref: ArtistRef) => Promise<void>;
  removeArtist: (source: ProviderRef) => Promise<void>;
  isArtistFavorite: (source: ProviderRef) => boolean;
};

const sourceKey = (source: ProviderRef | undefined): string =>
  JSON.stringify([source?.provider ?? '', source?.id ?? '']);

const sourceKeysByList = new WeakMap<
  FavoriteEntry<RefWithSource>[],
  Set<string>
>();

const getSourceKeys = (list: FavoriteEntry<RefWithSource>[]): Set<string> => {
  const cached = sourceKeysByList.get(list);
  if (cached) {
    return cached;
  }
  const keys = new Set(
    list.map((entry) =>
      sourceKey(entry?.ref?.source as ProviderRef | undefined),
    ),
  );
  sourceKeysByList.set(list, keys);
  return keys;
};

const saveToDisk = async (): Promise<void> => {
  const state = useFavoritesStore.getState();
  await store.set('favorites.tracks', state.tracks);
  await store.set('favorites.albums', state.albums);
  await store.set('favorites.artists', state.artists);
  await store.save();
};

type FavoritesKey = 'tracks' | 'albums' | 'artists';

const getList = <T extends RefWithSource>(key: FavoritesKey) => {
  const list = useFavoritesStore.getState()[key];
  return Array.isArray(list)
    ? (list as unknown as FavoriteEntry<T>[])
    : ([] as FavoriteEntry<T>[]);
};

type SanitizedEntries<T> = {
  entries: FavoriteEntry<T>[];
  dropped: boolean;
  migrated: boolean;
};

const sanitizeEntries = <T extends RefWithSource>(
  raw: unknown,
  sanitizeRef: (value: unknown) => T | null,
): SanitizedEntries<T> => {
  if (!Array.isArray(raw)) {
    return { entries: [], dropped: raw != null, migrated: false };
  }
  const entries: FavoriteEntry<T>[] = [];
  const seen = new Set<string>();
  let dropped = false;
  let migrated = false;
  for (const candidate of raw) {
    if (!isRecord(candidate)) {
      dropped = true;
      continue;
    }
    const refRecord = isRecord(candidate.ref) ? candidate.ref : null;
    if (
      !refRecord &&
      typeof candidate.title !== 'string' &&
      typeof candidate.name !== 'string'
    ) {
      dropped = true;
      continue;
    }
    const rawRef = refRecord ?? candidate;
    if (!refRecord) {
      migrated = true;
    }
    const rawAddedAt = candidate.addedAtIso;
    if (rawAddedAt !== undefined && typeof rawAddedAt !== 'string') {
      dropped = true;
      continue;
    }
    let addedAtIso = rawAddedAt;
    if (typeof addedAtIso !== 'string' || !addedAtIso) {
      addedAtIso = LEGACY_TIMESTAMP_ISO;
      migrated = true;
    }
    const ref = sanitizeRef(rawRef);
    if (!ref) {
      dropped = true;
      continue;
    }
    const key = sourceKey(ref.source);
    if (seen.has(key)) {
      migrated = true;
      continue;
    }
    seen.add(key);
    entries.push({ ref, addedAtIso });
  }
  return { entries, dropped, migrated };
};

const sanitizeFavoriteRef = <T extends RefWithSource>(
  key: FavoritesKey,
  ref: unknown,
): T | null => {
  if (key === 'tracks') {
    return sanitizeTrack(ref) as T | null;
  }
  if (key === 'albums') {
    return sanitizeAlbumRef(ref) as T | null;
  }
  return sanitizeArtistRef(ref) as T | null;
};

const createAddFavorite =
  <T extends RefWithSource>(key: FavoritesKey) =>
  async (ref: T): Promise<void> => {
    const sanitizedRef = sanitizeFavoriteRef<T>(key, ref);
    if (!sanitizedRef) {
      throw new Error('Invalid favorite entry');
    }
    const list = getList<T>(key);
    if (getSourceKeys(list).has(sourceKey(sanitizedRef.source))) {
      return;
    }
    const entry: FavoriteEntry<T> = {
      ref: sanitizedRef,
      addedAtIso: new Date().toISOString(),
    };
    useFavoritesStore.setState({ [key]: [...list, entry] });
    await saveToDisk();
  };

const createRemoveFavorite =
  <T extends RefWithSource>(key: FavoritesKey) =>
  async (source: ProviderRef): Promise<void> => {
    const keyToRemove = sourceKey(source);
    useFavoritesStore.setState({
      [key]: getList<T>(key).filter(
        (entry) => sourceKey(entry.ref.source) !== keyToRemove,
      ),
    });
    await saveToDisk();
  };

const createIsFavorite =
  <T extends RefWithSource>(key: FavoritesKey) =>
  (source: ProviderRef): boolean =>
    getSourceKeys(getList<T>(key)).has(sourceKey(source));

export const useFavoritesStore = create<FavoritesState>(() => ({
  tracks: [],
  albums: [],
  artists: [],
  loaded: false,

  loadFromDisk: async () => {
    let tracks: FavoriteEntry<Track>[] = [];
    let albums: FavoriteEntry<AlbumRef>[] = [];
    let artists: FavoriteEntry<ArtistRef>[] = [];
    let migrated = false;
    try {
      let bundlePromise: Promise<unknown> | null = null;
      const readBundle = () => {
        bundlePromise ??= store.get<unknown>('favorites');
        return bundlePromise;
      };
      const readList = async (key: FavoritesKey) => {
        const primary = await store.get<unknown>(`favorites.${key}`);
        if (primary != null) {
          return { raw: primary, fromLegacyKey: false };
        }
        const legacy = await store.get<unknown>(key);
        if (legacy != null) {
          return { raw: legacy, fromLegacyKey: true };
        }
        const legacyBundle = await readBundle();
        if (isRecord(legacyBundle) && legacyBundle[key] != null) {
          return { raw: legacyBundle[key], fromLegacyKey: true };
        }
        return { raw: undefined, fromLegacyKey: false };
      };
      const [rawTracks, rawAlbums, rawArtists] = await Promise.all([
        readList('tracks'),
        readList('albums'),
        readList('artists'),
      ]);
      const parsedTracks = sanitizeEntries<Track>(rawTracks.raw, sanitizeTrack);
      const parsedAlbums = sanitizeEntries<AlbumRef>(
        rawAlbums.raw,
        sanitizeAlbumRef,
      );
      const parsedArtists = sanitizeEntries<ArtistRef>(
        rawArtists.raw,
        sanitizeArtistRef,
      );
      if (
        parsedTracks.dropped ||
        parsedAlbums.dropped ||
        parsedArtists.dropped
      ) {
        console.warn('Ignoring invalid entries in stored favorites');
      }
      tracks = parsedTracks.entries;
      albums = parsedAlbums.entries;
      artists = parsedArtists.entries;
      migrated =
        rawTracks.fromLegacyKey ||
        rawAlbums.fromLegacyKey ||
        rawArtists.fromLegacyKey ||
        parsedTracks.migrated ||
        parsedAlbums.migrated ||
        parsedArtists.migrated;
    } catch (error) {
      console.warn('Failed to read favorites; using empty lists', error);
    }
    useFavoritesStore.setState({ tracks, albums, artists, loaded: true });
    if (migrated && tracks.length + albums.length + artists.length > 0) {
      await saveToDisk();
    }
  },

  addTrack: createAddFavorite<Track>('tracks'),
  removeTrack: createRemoveFavorite<Track>('tracks'),
  isTrackFavorite: createIsFavorite<Track>('tracks'),

  addAlbum: createAddFavorite<AlbumRef>('albums'),
  removeAlbum: createRemoveFavorite<AlbumRef>('albums'),
  isAlbumFavorite: createIsFavorite<AlbumRef>('albums'),

  addArtist: createAddFavorite<ArtistRef>('artists'),
  removeArtist: createRemoveFavorite<ArtistRef>('artists'),
  isArtistFavorite: createIsFavorite<ArtistRef>('artists'),
}));

export const initializeFavoritesStore = async (): Promise<void> => {
  await useFavoritesStore.getState().loadFromDisk();
};
