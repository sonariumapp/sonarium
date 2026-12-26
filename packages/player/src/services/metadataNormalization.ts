import type {
  Album,
  AlbumRef,
  ArtistBio,
  ArtistRef,
  ArtistSocialStats,
  PlaylistRef,
  SearchResults,
  Track,
  TrackRef,
} from '@nuclearplayer/model';

import {
  finiteNumber,
  isRecord,
  sanitizeAlbumRef,
  sanitizeArtistCredits,
  sanitizeArtworkSet,
  sanitizeProviderRef,
  sanitizeTrack,
} from '../utils/persistedData';

const fallbackRef = (providerId: string | undefined, id: string) => ({
  provider: providerId ?? 'unknown',
  id,
});

const normalizeArtistRef = (
  value: unknown,
  providerId: string | undefined,
  fallbackId: string,
): ArtistRef | null => {
  if (!isRecord(value) || typeof value.name !== 'string') {
    return null;
  }
  const source =
    sanitizeProviderRef(value.source) ??
    fallbackRef(providerId, fallbackId || value.name);
  const artist: ArtistRef = { name: value.name, source };
  if (typeof value.disambiguation === 'string') {
    artist.disambiguation = value.disambiguation;
  }
  const artwork = sanitizeArtworkSet(value.artwork);
  if (artwork) {
    artist.artwork = artwork;
  }
  return artist;
};

const normalizeAlbumRefValue = (
  value: unknown,
  providerId: string | undefined,
  fallbackId: string,
): AlbumRef | null => {
  if (!isRecord(value) || typeof value.title !== 'string') {
    return null;
  }
  const source =
    sanitizeProviderRef(value.source) ??
    fallbackRef(providerId, fallbackId || value.title);
  const artists = Array.isArray(value.artists)
    ? value.artists
        .map((artist) => normalizeArtistRef(artist, providerId, ''))
        .filter((artist): artist is ArtistRef => artist !== null)
    : undefined;
  return sanitizeAlbumRef({
    ...value,
    source,
    ...(artists ? { artists } : {}),
  });
};

const normalizePlaylistRef = (
  value: unknown,
  providerId: string | undefined,
): PlaylistRef | null => {
  if (
    !isRecord(value) ||
    typeof value.name !== 'string' ||
    typeof value.id !== 'string'
  ) {
    return null;
  }
  const source =
    sanitizeProviderRef(value.source) ??
    fallbackRef(providerId, value.id || value.name);
  const playlist: PlaylistRef = {
    id: value.id || source.id,
    name: value.name,
    source,
  };
  const artwork = sanitizeArtworkSet(value.artwork);
  if (artwork) {
    playlist.artwork = artwork;
  }
  return playlist;
};

const normalizeTrackRef = (
  value: unknown,
  providerId: string | undefined,
  index: number,
): TrackRef | null => {
  if (!isRecord(value) || typeof value.title !== 'string') {
    return null;
  }
  const source =
    sanitizeProviderRef(value.source) ??
    fallbackRef(providerId, `${value.title}:${index}`);
  const artists = Array.isArray(value.artists)
    ? value.artists
        .map((artist) =>
          normalizeArtistRef(
            artist,
            providerId,
            `${value.title}:artist:${index}`,
          ),
        )
        .filter((artist): artist is ArtistRef => artist !== null)
    : [];
  const trackRef: TrackRef = {
    title: value.title,
    artists,
    source,
  };
  const durationMs = finiteNumber(value.durationMs);
  if (durationMs !== undefined) {
    trackRef.durationMs = durationMs;
  }
  const artwork = sanitizeArtworkSet(value.artwork);
  if (artwork) {
    trackRef.artwork = artwork;
  }
  return trackRef;
};

const normalizeTrack = (
  value: unknown,
  providerId: string | undefined,
  index: number,
): Track | null => {
  if (!isRecord(value) || typeof value.title !== 'string') {
    return null;
  }
  const source =
    sanitizeProviderRef(value.source) ??
    fallbackRef(providerId, `${value.title}:${index}`);
  return sanitizeTrack({ ...value, source });
};

export const normalizeSearchResults = (
  value: unknown,
  providerId: string | undefined,
): SearchResults => {
  if (!isRecord(value)) {
    return {};
  }
  const results: SearchResults = {};
  if (Array.isArray(value.artists)) {
    results.artists = value.artists
      .map((artist, index) =>
        normalizeArtistRef(artist, providerId, `artist:${index}`),
      )
      .filter((artist): artist is ArtistRef => artist !== null);
  }
  if (Array.isArray(value.albums)) {
    results.albums = value.albums
      .map((album, index) =>
        normalizeAlbumRefValue(album, providerId, `album:${index}`),
      )
      .filter((album): album is AlbumRef => album !== null);
  }
  if (Array.isArray(value.tracks)) {
    results.tracks = value.tracks
      .map((track, index) => normalizeTrack(track, providerId, index))
      .filter((track): track is Track => track !== null);
  }
  if (Array.isArray(value.playlists)) {
    results.playlists = value.playlists
      .map((playlist) => normalizePlaylistRef(playlist, providerId))
      .filter((playlist): playlist is PlaylistRef => playlist !== null);
  }
  return results;
};

export const normalizeAlbumDetails = (
  value: unknown,
  providerId: string | undefined,
  albumId: string,
): Album => {
  if (!isRecord(value)) {
    throw new Error('Metadata provider returned invalid album details');
  }
  const source =
    sanitizeProviderRef(value.source) ??
    fallbackRef(providerId, albumId || 'album');
  const album: Album = {
    title: typeof value.title === 'string' ? value.title : '',
    artists: sanitizeArtistCredits(value.artists),
    source,
  };
  if (Array.isArray(value.tracks)) {
    album.tracks = value.tracks
      .map((track, index) => normalizeTrackRef(track, providerId, index))
      .filter((track): track is TrackRef => track !== null);
  }
  if (
    isRecord(value.releaseDate) &&
    typeof value.releaseDate.dateIso === 'string'
  ) {
    const precision = value.releaseDate.precision;
    if (precision === 'year' || precision === 'month' || precision === 'day') {
      album.releaseDate = { precision, dateIso: value.releaseDate.dateIso };
    }
  }
  if (Array.isArray(value.genres)) {
    const genres = value.genres.filter(
      (genre): genre is string => typeof genre === 'string',
    );
    if (genres.length > 0) {
      album.genres = genres;
    }
  }
  const artwork = sanitizeArtworkSet(value.artwork);
  if (artwork) {
    album.artwork = artwork;
  }
  return album;
};

export const normalizeAlbumRefs = (
  value: unknown,
  providerId: string | undefined,
): AlbumRef[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((album, index) =>
      normalizeAlbumRefValue(album, providerId, `album:${index}`),
    )
    .filter((album): album is AlbumRef => album !== null);
};

export const normalizeTrackRefs = (
  value: unknown,
  providerId: string | undefined,
): TrackRef[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((track, index) => normalizeTrackRef(track, providerId, index))
    .filter((track): track is TrackRef => track !== null);
};

export const normalizePlaylistRefs = (
  value: unknown,
  providerId: string | undefined,
): PlaylistRef[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((playlist) => normalizePlaylistRef(playlist, providerId))
    .filter((playlist): playlist is PlaylistRef => playlist !== null);
};

export const normalizeArtistRefs = (
  value: unknown,
  providerId: string | undefined,
): ArtistRef[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((artist, index) =>
      normalizeArtistRef(artist, providerId, `artist:${index}`),
    )
    .filter((artist): artist is ArtistRef => artist !== null);
};

export const normalizeArtistBio = (
  value: unknown,
  providerId: string | undefined,
  artistId: string,
): ArtistBio => {
  if (!isRecord(value)) {
    throw new Error('Metadata provider returned invalid artist details');
  }
  const source =
    sanitizeProviderRef(value.source) ??
    fallbackRef(providerId, artistId || 'artist');
  const artist: ArtistBio = {
    name: typeof value.name === 'string' ? value.name : '',
    source,
  };
  if (typeof value.disambiguation === 'string') {
    artist.disambiguation = value.disambiguation;
  }
  if (typeof value.bio === 'string') {
    artist.bio = value.bio;
  }
  if (typeof value.onTour === 'boolean') {
    artist.onTour = value.onTour;
  }
  const artwork = sanitizeArtworkSet(value.artwork);
  if (artwork) {
    artist.artwork = artwork;
  }
  if (Array.isArray(value.tags)) {
    artist.tags = value.tags.filter(
      (tag): tag is string => typeof tag === 'string',
    );
  }
  return artist;
};

export const normalizeArtistSocialStats = (
  value: unknown,
  providerId: string | undefined,
  artistId: string,
): ArtistSocialStats => {
  if (!isRecord(value)) {
    throw new Error('Metadata provider returned invalid artist stats');
  }
  const source =
    sanitizeProviderRef(value.source) ??
    fallbackRef(providerId, artistId || 'artist');
  const stats: ArtistSocialStats = {
    name: typeof value.name === 'string' ? value.name : '',
    source,
  };
  if (typeof value.city === 'string') {
    stats.city = value.city;
  }
  if (typeof value.country === 'string') {
    stats.country = value.country;
  }
  const artwork = sanitizeArtworkSet(value.artwork);
  if (artwork) {
    stats.artwork = artwork;
  }
  for (const field of [
    'followersCount',
    'followingsCount',
    'trackCount',
    'playlistCount',
  ] as const) {
    const count = finiteNumber(value[field]);
    if (count !== undefined) {
      stats[field] = count;
    }
  }
  return stats;
};
