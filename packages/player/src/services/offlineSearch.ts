import type { Playlist, Track } from '@nuclearplayer/model';

import type { DownloadedTrackInfo } from '../stores/downloadStore';

const normalizeText = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export const trackFromDownloadedInfo = (entry: DownloadedTrackInfo): Track => {
  const artist = entry.artist?.trim() || 'Unknown Artist';
  const firstArtist = artist.split(',')[0]?.trim() || artist;
  return {
    title: entry.title || 'Unknown Track',
    artists: [
      {
        name: firstArtist,
        roles: [],
        source: { provider: 'offline', id: entry.key },
      },
    ],
    durationMs: entry.durationMs,
    artwork: entry.artworkUrl
      ? { items: [{ url: entry.artworkUrl, purpose: 'cover' }] }
      : undefined,
    source: { provider: 'offline', id: entry.key },
  };
};

const trackSearchText = (track: Track): string =>
  normalizeText(
    [
      track.title,
      ...(track.artists ?? []).map((artist) => artist.name),
      track.album?.title ?? '',
    ]
      .filter(Boolean)
      .join(' '),
  );

export const matchesOfflineQuery = (track: Track, query: string): boolean => {
  const tokens = normalizeText(query).split(' ').filter(Boolean);
  if (tokens.length === 0) {
    return false;
  }
  const text = trackSearchText(track);
  return tokens.every((token) => text.includes(token));
};

const dedupeKey = (track: Track): string =>
  [
    normalizeText(track.title),
    normalizeText(track.artists?.[0]?.name ?? ''),
  ].join('::');

export const searchOfflineTracks = (
  tracks: readonly Track[],
  query: string,
  limit = 50,
): Track[] => {
  if (normalizeText(query).length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const results: Track[] = [];
  for (const track of tracks) {
    if (!matchesOfflineQuery(track, query)) {
      continue;
    }
    const key = dedupeKey(track);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    results.push(track);
    if (results.length >= limit) {
      break;
    }
  }
  return results;
};

export type OfflineSearchSources = {
  downloads: Record<string, DownloadedTrackInfo>;
  queueTracks: readonly Track[];
  favoriteTracks: readonly Track[];
  playlists: readonly Playlist[];
};

export const buildOfflineSearchTracks = ({
  downloads,
  queueTracks,
  favoriteTracks,
  playlists,
}: OfflineSearchSources): Track[] => {
  const tracks: Track[] = [];
  for (const entry of Object.values(downloads)) {
    tracks.push(trackFromDownloadedInfo(entry));
  }
  for (const track of queueTracks) {
    if (track.source?.provider === 'local' || track.localFile) {
      tracks.push(track);
    }
  }
  for (const track of favoriteTracks) {
    tracks.push(track);
  }
  for (const playlist of playlists) {
    for (const item of playlist.items) {
      tracks.push(item.track);
    }
  }
  return tracks;
};
