import { LazyStore } from '@tauri-apps/plugin-store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createAlbumRef,
  createArtistRef,
  createProviderRef,
  createTrack,
} from '../test/fixtures/favorites';
import { resetInMemoryTauriStore } from '../test/utils/inMemoryTauriStore';
import { initializeFavoritesStore, useFavoritesStore } from './favoritesStore';

const MOCK_ISO_DATE = '2025-02-01T00:00:00.000Z';

describe('useFavoritesStore', () => {
  beforeEach(() => {
    const date = new Date(MOCK_ISO_DATE);
    vi.setSystemTime(date);
    resetInMemoryTauriStore();
    useFavoritesStore.setState({
      tracks: [],
      albums: [],
      artists: [],
      loaded: false,
    });
  });

  describe('initial state', () => {
    it('starts with empty arrays and loaded: false', () => {
      const state = useFavoritesStore.getState();
      expect(state.tracks).toEqual([]);
      expect(state.albums).toEqual([]);
      expect(state.artists).toEqual([]);
      expect(state.loaded).toBe(false);
    });
  });

  describe('tracks', () => {
    describe('addTrack', () => {
      it('adds a track with timestamp', async () => {
        const trackRef = createTrack('spotify', 'track-1');
        await useFavoritesStore.getState().addTrack(trackRef);

        const state = useFavoritesStore.getState();
        expect(state.tracks).toHaveLength(1);
        expect(state.tracks[0].ref).toEqual(trackRef);
        expect(state.tracks[0].addedAtIso).toBe(MOCK_ISO_DATE);
      });

      it('does not add duplicate (same provider + id)', async () => {
        const trackRef1 = createTrack('spotify', 'track-1');
        const trackRef2 = createTrack('spotify', 'track-1');
        trackRef2.title = 'Different Title';

        await useFavoritesStore.getState().addTrack(trackRef1);
        await useFavoritesStore.getState().addTrack(trackRef2);

        const state = useFavoritesStore.getState();
        expect(state.tracks).toHaveLength(1);
        expect(state.tracks[0].ref.title).toBe('Track track-1');
      });

      it('allows same id from different provider', async () => {
        const trackRef1 = createTrack('spotify', 'track-1');
        const trackRef2 = createTrack('youtube', 'track-1');

        await useFavoritesStore.getState().addTrack(trackRef1);
        await useFavoritesStore.getState().addTrack(trackRef2);

        const state = useFavoritesStore.getState();
        expect(state.tracks).toHaveLength(2);
      });
    });

    describe('removeTrack', () => {
      it('removes by provider + id', async () => {
        const trackRef = createTrack('spotify', 'track-1');
        await useFavoritesStore.getState().addTrack(trackRef);

        await useFavoritesStore
          .getState()
          .removeTrack(createProviderRef('spotify', 'track-1'));

        const state = useFavoritesStore.getState();
        expect(state.tracks).toHaveLength(0);
      });

      it('does nothing if not found', async () => {
        const trackRef = createTrack('spotify', 'track-1');
        await useFavoritesStore.getState().addTrack(trackRef);

        await useFavoritesStore
          .getState()
          .removeTrack(createProviderRef('spotify', 'track-2'));

        const state = useFavoritesStore.getState();
        expect(state.tracks).toHaveLength(1);
      });

      it('matches only provider + id, ignoring other fields', async () => {
        const trackRef = createTrack('spotify', 'track-1');
        await useFavoritesStore.getState().addTrack(trackRef);

        await useFavoritesStore.getState().removeTrack({
          provider: 'spotify',
          id: 'track-1',
          url: 'https://example.com/different-url',
        });

        const state = useFavoritesStore.getState();
        expect(state.tracks).toHaveLength(0);
      });
    });

    describe('isTrackFavorite', () => {
      it('returns true when track is favorite', async () => {
        const trackRef = createTrack('spotify', 'track-1');
        await useFavoritesStore.getState().addTrack(trackRef);

        const result = useFavoritesStore
          .getState()
          .isTrackFavorite(createProviderRef('spotify', 'track-1'));

        expect(result).toBe(true);
      });

      it('returns false when track is not favorite', () => {
        const result = useFavoritesStore
          .getState()
          .isTrackFavorite(createProviderRef('spotify', 'track-1'));

        expect(result).toBe(false);
      });

      it('matches only provider + id', async () => {
        const trackRef = createTrack('spotify', 'track-1');
        await useFavoritesStore.getState().addTrack(trackRef);

        const result = useFavoritesStore.getState().isTrackFavorite({
          provider: 'spotify',
          id: 'track-1',
          url: 'https://different-url.com',
        });

        expect(result).toBe(true);
      });
    });
  });

  describe('albums', () => {
    it('adds an album with timestamp', async () => {
      const albumRef = createAlbumRef('spotify', 'album-1');
      await useFavoritesStore.getState().addAlbum(albumRef);

      const state = useFavoritesStore.getState();
      expect(state.albums).toHaveLength(1);
      expect(state.albums[0].ref).toEqual(albumRef);
      expect(state.albums[0].addedAtIso).toBe(MOCK_ISO_DATE);
    });

    it('does not add duplicate album', async () => {
      const albumRef = createAlbumRef('spotify', 'album-1');
      await useFavoritesStore.getState().addAlbum(albumRef);
      await useFavoritesStore.getState().addAlbum(albumRef);

      const state = useFavoritesStore.getState();
      expect(state.albums).toHaveLength(1);
    });

    it('removes album by provider + id', async () => {
      const albumRef = createAlbumRef('spotify', 'album-1');
      await useFavoritesStore.getState().addAlbum(albumRef);

      await useFavoritesStore
        .getState()
        .removeAlbum(createProviderRef('spotify', 'album-1'));

      const state = useFavoritesStore.getState();
      expect(state.albums).toHaveLength(0);
    });

    it('removeAlbum does nothing if not found', async () => {
      const albumRef = createAlbumRef('spotify', 'album-1');
      await useFavoritesStore.getState().addAlbum(albumRef);

      await useFavoritesStore
        .getState()
        .removeAlbum(createProviderRef('spotify', 'album-2'));

      const state = useFavoritesStore.getState();
      expect(state.albums).toHaveLength(1);
    });

    it('isAlbumFavorite returns correct value', async () => {
      const albumRef = createAlbumRef('spotify', 'album-1');
      await useFavoritesStore.getState().addAlbum(albumRef);

      expect(
        useFavoritesStore
          .getState()
          .isAlbumFavorite(createProviderRef('spotify', 'album-1')),
      ).toBe(true);

      expect(
        useFavoritesStore
          .getState()
          .isAlbumFavorite(createProviderRef('spotify', 'album-2')),
      ).toBe(false);
    });
  });

  describe('artists', () => {
    it('adds an artist with timestamp', async () => {
      const artistRef = createArtistRef('spotify', 'artist-1');
      await useFavoritesStore.getState().addArtist(artistRef);

      const state = useFavoritesStore.getState();
      expect(state.artists).toHaveLength(1);
      expect(state.artists[0].ref).toEqual(artistRef);
      expect(state.artists[0].addedAtIso).toBe(MOCK_ISO_DATE);
    });

    it('does not add duplicate artist', async () => {
      const artistRef = createArtistRef('spotify', 'artist-1');
      await useFavoritesStore.getState().addArtist(artistRef);
      await useFavoritesStore.getState().addArtist(artistRef);

      const state = useFavoritesStore.getState();
      expect(state.artists).toHaveLength(1);
    });

    it('removes artist by provider + id', async () => {
      const artistRef = createArtistRef('spotify', 'artist-1');
      await useFavoritesStore.getState().addArtist(artistRef);

      await useFavoritesStore
        .getState()
        .removeArtist(createProviderRef('spotify', 'artist-1'));

      const state = useFavoritesStore.getState();
      expect(state.artists).toHaveLength(0);
    });

    it('removeArtist does nothing if not found', async () => {
      const artistRef = createArtistRef('spotify', 'artist-1');
      await useFavoritesStore.getState().addArtist(artistRef);

      await useFavoritesStore
        .getState()
        .removeArtist(createProviderRef('spotify', 'artist-2'));

      const state = useFavoritesStore.getState();
      expect(state.artists).toHaveLength(1);
    });

    it('isArtistFavorite returns correct value', async () => {
      const artistRef = createArtistRef('spotify', 'artist-1');
      await useFavoritesStore.getState().addArtist(artistRef);

      expect(
        useFavoritesStore
          .getState()
          .isArtistFavorite(createProviderRef('spotify', 'artist-1')),
      ).toBe(true);

      expect(
        useFavoritesStore
          .getState()
          .isArtistFavorite(createProviderRef('spotify', 'artist-2')),
      ).toBe(false);
    });
  });

  describe('persistence', () => {
    it('loadFromDisk restores state and sets loaded: true', async () => {
      const trackRef = createTrack('spotify', 'track-1');
      const albumRef = createAlbumRef('spotify', 'album-1');
      const artistRef = createArtistRef('spotify', 'artist-1');

      await useFavoritesStore.getState().addTrack(trackRef);
      await useFavoritesStore.getState().addAlbum(albumRef);
      await useFavoritesStore.getState().addArtist(artistRef);

      await new Promise((resolve) => setTimeout(resolve, 10));

      useFavoritesStore.setState({
        tracks: [],
        albums: [],
        artists: [],
        loaded: false,
      });

      await initializeFavoritesStore();

      const state = useFavoritesStore.getState();
      expect(state.tracks).toHaveLength(1);
      expect(state.tracks[0].ref.title).toBe('Track track-1');
      expect(state.albums).toHaveLength(1);
      expect(state.albums[0].ref.title).toBe('Album album-1');
      expect(state.artists).toHaveLength(1);
      expect(state.artists[0].ref.name).toBe('Artist artist-1');
      expect(state.loaded).toBe(true);
    });

    it('changes survive reload', async () => {
      const trackRef = createTrack('spotify', 'track-1');
      await useFavoritesStore.getState().addTrack(trackRef);

      await useFavoritesStore
        .getState()
        .removeTrack(createProviderRef('spotify', 'track-1'));

      await new Promise((resolve) => setTimeout(resolve, 10));

      useFavoritesStore.setState({
        tracks: [],
        albums: [],
        artists: [],
        loaded: false,
      });

      await initializeFavoritesStore();

      const state = useFavoritesStore.getState();
      expect(state.tracks).toHaveLength(0);
    });

    it('migrates legacy favorite shapes, keys and timestamps without dropping entries', async () => {
      const store = new LazyStore('favorites.json');
      const oldTrackRef = {
        title: 'Old Track',
        artists: [
          {
            name: 'Old Artist',
            source: { provider: 'test', id: 'artist-1' },
          },
        ],
        source: { provider: 'spotify', id: 'track-2' },
      };
      await store.set('tracks', [
        { ref: createTrack('spotify', 'track-1') },
        { ref: oldTrackRef, addedAtIso: MOCK_ISO_DATE },
        { ref: createTrack('spotify', 'track-3') },
        {
          title: 'Legacy raw entry',
          source: { provider: 'spotify', id: 'track-4' },
        },
        {
          ref: createTrack('spotify', 'track-1'),
          addedAtIso: MOCK_ISO_DATE,
        },
      ]);
      await store.set('albums', [
        {
          ref: {
            title: 'Top level source album',
            provider: 'spotify',
            id: 'album-1',
          },
        },
      ]);
      await store.set('artists', [
        { ref: createArtistRef('spotify', 'artist-1') },
      ]);

      await initializeFavoritesStore();

      const state = useFavoritesStore.getState();
      expect(state.loaded).toBe(true);
      expect(state.tracks).toHaveLength(4);
      expect(state.tracks.map((entry) => entry.ref.title)).toEqual([
        'Track track-1',
        'Old Track',
        'Track track-3',
        'Legacy raw entry',
      ]);
      expect(state.tracks[0].addedAtIso).toBe('1970-01-01T00:00:00.000Z');
      expect(state.tracks[1].addedAtIso).toBe(MOCK_ISO_DATE);
      expect(state.albums).toHaveLength(1);
      expect(state.albums[0].ref.source).toEqual({
        provider: 'spotify',
        id: 'album-1',
      });
      expect(state.albums[0].addedAtIso).toBe('1970-01-01T00:00:00.000Z');
      expect(state.artists).toHaveLength(1);
      expect(
        state.isTrackFavorite({ provider: 'spotify', id: 'track-4' }),
      ).toBe(true);
    });

    it('migrates a legacy single favorites bundle key', async () => {
      const store = new LazyStore('favorites.json');
      await store.set('favorites', {
        tracks: [{ ref: createTrack('spotify', 'track-1') }],
        albums: [{ ref: createAlbumRef('spotify', 'album-1') }],
        artists: [{ ref: createArtistRef('spotify', 'artist-1') }],
      });

      await initializeFavoritesStore();

      const state = useFavoritesStore.getState();
      expect(state.tracks).toHaveLength(1);
      expect(state.albums).toHaveLength(1);
      expect(state.artists).toHaveLength(1);
    });

    it('filters malformed persisted entries and keeps valid ones', async () => {
      const store = new LazyStore('favorites.json');
      const validTrack = createTrack('spotify', 'track-1');
      const validArtist = createArtistRef('spotify', 'artist-1');
      await store.set('favorites.tracks', [
        { ref: validTrack, addedAtIso: MOCK_ISO_DATE },
        { ref: { title: 'Missing source' }, addedAtIso: MOCK_ISO_DATE },
        { ref: validTrack, addedAtIso: 42 },
        null,
      ]);
      await store.set('favorites.albums', { not: 'an array' });
      await store.set('favorites.artists', [
        { ref: { name: 'No source' }, addedAtIso: MOCK_ISO_DATE },
        { ref: validArtist, addedAtIso: MOCK_ISO_DATE },
      ]);

      await initializeFavoritesStore();

      const state = useFavoritesStore.getState();
      expect(state.loaded).toBe(true);
      expect(state.tracks).toHaveLength(1);
      expect(state.tracks[0].ref.title).toBe(validTrack.title);
      expect(state.albums).toEqual([]);
      expect(state.artists).toHaveLength(1);
      expect(state.artists[0].ref.name).toBe(validArtist.name);
      expect(
        state.isTrackFavorite({ provider: 'spotify', id: 'track-1' }),
      ).toBe(true);
    });
  });
});
