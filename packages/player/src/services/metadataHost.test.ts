import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ArtistMetadataCapability,
  SearchParams,
} from '@nuclearplayer/plugin-sdk';

import { MetadataProviderBuilder } from '../test/builders/MetadataProviderBuilder';
import { metadataHost } from './metadataHost';
import { providersHost } from './providersHost';

describe('metadataHost', () => {
  afterEach(() => {
    providersHost.clear();
  });

  const artistResult = {
    name: 'Artist 1',
    source: { provider: 'test-provider', id: 'artist-1' },
  };
  const albumResult = {
    title: 'Album 1',
    source: { provider: 'test-provider', id: 'album-1' },
  };
  const trackResult = {
    title: 'Track 1',
    artists: [
      {
        name: 'Artist 1',
        roles: [],
        source: { provider: 'test-provider', id: 'artist-1' },
      },
    ],
    source: { provider: 'test-provider', id: 'track-1' },
  };
  const playlistResult = {
    id: 'playlist-1',
    name: 'Playlist 1',
    source: { provider: 'test-provider', id: 'playlist-1' },
  };

  describe('search', () => {
    it('calls unified search when capability present', async () => {
      const search = vi.fn().mockResolvedValue({
        tracks: [trackResult],
        artists: [artistResult],
        albums: [albumResult],
        playlists: [playlistResult],
      });

      const provider = new MetadataProviderBuilder()
        .withId('test-provider')
        .withSearchCapabilities(['unified'])
        .withSearch(search)
        .build();

      providersHost.register(provider);

      const res = await metadataHost.search({ query: 'radiohead' });
      expect(search).toHaveBeenCalledTimes(1);
      expect(search).toHaveBeenCalledWith({ query: 'radiohead' });
      expect(res).toEqual({
        tracks: [trackResult],
        artists: [artistResult],
        albums: [albumResult],
        playlists: [playlistResult],
      });
    });

    it('dispatches to category methods when unified is not available', async () => {
      const searchArtists = vi.fn().mockResolvedValue([artistResult]);
      const searchAlbums = vi.fn().mockResolvedValue([albumResult]);
      const searchTracks = vi.fn().mockResolvedValue([trackResult]);
      const searchPlaylists = vi.fn().mockResolvedValue([playlistResult]);

      const provider = new MetadataProviderBuilder()
        .withId('test-provider')
        .withSearchCapabilities(['artists', 'albums', 'tracks', 'playlists'])
        .withSearchArtists(searchArtists)
        .withSearchAlbums(searchAlbums)
        .withSearchTracks(searchTracks)
        .withSearchPlaylists(searchPlaylists)
        .build();

      providersHost.register(provider);

      const res = await metadataHost.search({ query: 'daft punk' });

      expect(searchArtists).toHaveBeenCalledWith({
        query: 'daft punk',
        limit: undefined,
      });
      expect(searchAlbums).toHaveBeenCalledWith({
        query: 'daft punk',
        limit: undefined,
      });
      expect(searchTracks).toHaveBeenCalledWith({
        query: 'daft punk',
        limit: undefined,
      });
      expect(searchPlaylists).toHaveBeenCalledWith({
        query: 'daft punk',
        limit: undefined,
      });

      expect(res).toEqual({
        tracks: [trackResult],
        artists: [artistResult],
        albums: [albumResult],
        playlists: [playlistResult],
      });
    });

    it('respects requested types subset', async () => {
      const searchArtists = vi.fn();
      const searchAlbums = vi.fn();
      const searchTracks = vi.fn();
      const searchPlaylists = vi.fn();

      const provider = new MetadataProviderBuilder()
        .withId('test-provider')
        .withSearchCapabilities(['artists', 'albums', 'tracks', 'playlists'])
        .withSearchArtists(searchArtists)
        .withSearchAlbums(searchAlbums)
        .withSearchTracks(searchTracks)
        .withSearchPlaylists(searchPlaylists)
        .build();

      providersHost.register(provider);

      await metadataHost.search({
        query: 'foo',
        types: ['artists', 'albums'],
      });

      expect(searchArtists).toHaveBeenCalledTimes(1);
      expect(searchAlbums).toHaveBeenCalledTimes(1);
      expect(searchTracks).not.toHaveBeenCalled();
      expect(searchPlaylists).not.toHaveBeenCalled();
    });

    it('does not call any category methods when types is an empty array', async () => {
      const searchArtists = vi.fn();
      const searchAlbums = vi.fn();
      const searchTracks = vi.fn();
      const searchPlaylists = vi.fn();

      const provider = new MetadataProviderBuilder()
        .withId('test-provider')
        .withSearchCapabilities(['artists', 'albums', 'tracks', 'playlists'])
        .withSearchArtists(searchArtists)
        .withSearchAlbums(searchAlbums)
        .withSearchTracks(searchTracks)
        .withSearchPlaylists(searchPlaylists)
        .build();

      providersHost.register(provider);

      const res = await metadataHost.search({
        query: 'bar',
        types: [],
      });

      expect(searchArtists).not.toHaveBeenCalled();
      expect(searchAlbums).not.toHaveBeenCalled();
      expect(searchTracks).not.toHaveBeenCalled();
      expect(searchPlaylists).not.toHaveBeenCalled();
      expect(res).toEqual({});
    });

    it('throws if no provider available', async () => {
      await expect(metadataHost.search({ query: 'foo' })).rejects.toThrow(
        'No metadata provider available',
      );
    });
  });

  it('normalizes malformed search entries and fills missing sources', async () => {
    const search = vi.fn().mockResolvedValue({
      artists: [{ name: 'No Source' }, null],
      albums: [
        {
          title: 'Album',
          artists: [{ name: 'Artist' }],
          source: { provider: 'test-provider', id: 'album-1' },
        },
        { title: 'Missing source' },
      ],
      tracks: [
        {
          title: 'Track',
          artists: [{ name: 'Artist' }],
          source: { provider: 'test-provider', id: 'track-1' },
        },
        { title: 'No source' },
      ],
      playlists: [{ name: 'Missing id' }, null],
    });
    const provider = new MetadataProviderBuilder()
      .withId('test-provider')
      .withSearchCapabilities(['unified'])
      .withSearch(search)
      .build();
    providersHost.register(provider);

    const res = await metadataHost.search({ query: 'test' });

    expect(res.artists?.[0]).toMatchObject({
      name: 'No Source',
      source: { provider: 'test-provider' },
    });
    expect(res.albums).toHaveLength(2);
    expect(res.albums?.[0].artists?.[0].source?.provider).toBe('test-provider');
    expect(res.tracks).toHaveLength(2);
    expect(res.tracks?.[0].artists).toHaveLength(1);
    expect(res.tracks?.[1].artists).toEqual([]);
    expect(res.playlists).toEqual([]);
  });

  describe('artist metadata', () => {
    it.each([
      {
        method: 'fetchArtistBio',
        mockMethod: 'withFetchArtistBio',
        capability: 'artistBio',
        raw: {
          name: 'Artist',
          bio: 'Bio',
          source: { provider: 'test-provider', id: 'artist-id' },
        },
        expected: {
          name: 'Artist',
          bio: 'Bio',
          source: { provider: 'test-provider', id: 'artist-id' },
        },
      },
      {
        method: 'fetchArtistSocialStats',
        mockMethod: 'withFetchArtistSocialStats',
        capability: 'artistSocialStats',
        raw: {
          name: 'Artist',
          followersCount: 12,
          source: { provider: 'test-provider', id: 'artist-id' },
        },
        expected: {
          name: 'Artist',
          followersCount: 12,
          source: { provider: 'test-provider', id: 'artist-id' },
        },
      },
      {
        method: 'fetchArtistAlbums',
        mockMethod: 'withFetchArtistAlbums',
        capability: 'artistAlbums',
        raw: [
          {
            title: 'Album',
            source: { provider: 'test-provider', id: 'album-id' },
          },
        ],
        expected: [
          {
            title: 'Album',
            source: { provider: 'test-provider', id: 'album-id' },
          },
        ],
      },
      {
        method: 'fetchArtistTopTracks',
        mockMethod: 'withFetchArtistTopTracks',
        capability: 'artistTopTracks',
        raw: [
          {
            title: 'Track',
            artists: [
              {
                name: 'Artist',
                source: { provider: 'test-provider', id: 'artist-id' },
              },
            ],
            source: { provider: 'test-provider', id: 'track-id' },
          },
        ],
        expected: [
          {
            title: 'Track',
            artists: [
              {
                name: 'Artist',
                source: { provider: 'test-provider', id: 'artist-id' },
              },
            ],
            source: { provider: 'test-provider', id: 'track-id' },
          },
        ],
      },
      {
        method: 'fetchArtistPlaylists',
        mockMethod: 'withFetchArtistPlaylists',
        capability: 'artistPlaylists',
        raw: [
          {
            id: 'playlist-id',
            name: 'Playlist',
            source: { provider: 'test-provider', id: 'playlist-id' },
          },
        ],
        expected: [
          {
            id: 'playlist-id',
            name: 'Playlist',
            source: { provider: 'test-provider', id: 'playlist-id' },
          },
        ],
      },
      {
        method: 'fetchArtistRelatedArtists',
        mockMethod: 'withFetchArtistRelatedArtists',
        capability: 'artistRelatedArtists',
        raw: [
          {
            name: 'Related',
            source: { provider: 'test-provider', id: 'related-id' },
          },
        ],
        expected: [
          {
            name: 'Related',
            source: { provider: 'test-provider', id: 'related-id' },
          },
        ],
      },
    ])(
      'fetches $capability',
      async ({ method, mockMethod, capability, raw, expected }) => {
        const mockFn = vi.fn().mockResolvedValue(raw);
        const providerBuilder = new MetadataProviderBuilder()
          .withId('test-provider')
          .withArtistMetadataCapabilities([
            capability as ArtistMetadataCapability,
          ]);

        // Dynamic builder method call
        providerBuilder[mockMethod as keyof MetadataProviderBuilder](
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          mockFn as any,
        );
        const provider = providerBuilder.build();

        providersHost.register(provider);

        // Dynamic host method call
        const result = await metadataHost[method as keyof typeof metadataHost](
          'artist-id' as string & SearchParams,
        );

        expect(mockFn).toHaveBeenCalledWith('artist-id');
        expect(result).toEqual(expected);
      },
    );

    it.each([
      { method: 'fetchArtistBio', capability: 'artistBio' },
      { method: 'fetchArtistSocialStats', capability: 'artistSocialStats' },
      { method: 'fetchArtistAlbums', capability: 'artistAlbums' },
      { method: 'fetchArtistTopTracks', capability: 'artistTopTracks' },
      { method: 'fetchArtistPlaylists', capability: 'artistPlaylists' },
      {
        method: 'fetchArtistRelatedArtists',
        capability: 'artistRelatedArtists',
      },
    ])('throws if capability missing', async ({ method, capability }) => {
      const provider = new MetadataProviderBuilder()
        .withId('test-provider')
        .withArtistMetadataCapabilities([])
        .build();

      providersHost.register(provider);

      await expect(
        metadataHost[method as keyof typeof metadataHost](
          'artist-id' as string & SearchParams,
        ),
      ).rejects.toThrowError(
        `Provider "Test Metadata Provider" declared capability "${capability}" but does not implement it`,
      );
    });
  });

  describe('album metadata', () => {
    it('fetches album details', async () => {
      const albumDetails = {
        title: 'Album',
        artists: [{ name: 'Artist', roles: [] }],
        source: { provider: 'test-provider', id: 'album-id' },
        tracks: [],
      };
      const fetchAlbumDetails = vi.fn().mockResolvedValue(albumDetails);
      const provider = new MetadataProviderBuilder()
        .withId('test-provider')
        .withAlbumMetadataCapabilities(['albumDetails'])
        .withFetchAlbumDetails(fetchAlbumDetails)
        .build();

      providersHost.register(provider);

      const result = await metadataHost.fetchAlbumDetails('album-id');

      expect(fetchAlbumDetails).toHaveBeenCalledWith('album-id');
      expect(result).toEqual(albumDetails);
    });

    it('rejects invalid album payloads instead of returning a malformed object', async () => {
      const fetchAlbumDetails = vi.fn().mockResolvedValue('album-details');
      const provider = new MetadataProviderBuilder()
        .withId('test-provider')
        .withAlbumMetadataCapabilities(['albumDetails'])
        .withFetchAlbumDetails(fetchAlbumDetails)
        .build();

      providersHost.register(provider);

      await expect(metadataHost.fetchAlbumDetails('album-id')).rejects.toThrow(
        'invalid album details',
      );
    });

    it('normalizes missing album artists and track sources', async () => {
      const fetchAlbumDetails = vi.fn().mockResolvedValue({
        title: 'Album',
        tracks: [{ title: 'Track', artists: [{ name: 'Artist' }] }],
      });
      const provider = new MetadataProviderBuilder()
        .withId('test-provider')
        .withAlbumMetadataCapabilities(['albumDetails'])
        .withFetchAlbumDetails(fetchAlbumDetails)
        .build();
      providersHost.register(provider);

      const result = await metadataHost.fetchAlbumDetails('album-id');

      expect(result.artists).toEqual([]);
      expect(result.source).toEqual({
        provider: 'test-provider',
        id: 'album-id',
      });
      expect(result.tracks?.[0].source.provider).toBe('test-provider');
      expect(result.tracks?.[0].artists[0].source?.provider).toBe(
        'test-provider',
      );
    });
    it('throws if capability missing', async () => {
      const provider = new MetadataProviderBuilder()
        .withId('test-provider')
        .withAlbumMetadataCapabilities([])
        .build();

      providersHost.register(provider);

      await expect(
        metadataHost.fetchAlbumDetails('album-id'),
      ).rejects.toThrowError(
        'Provider "Test Metadata Provider" declared capability "albumDetails" but does not implement it',
      );
    });
  });
});
