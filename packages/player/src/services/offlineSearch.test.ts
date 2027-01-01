import { describe, expect, it } from 'vitest';

import type { Playlist, Track } from '@nuclearplayer/model';

import {
  getTrackDownloadKey,
  type DownloadedTrackInfo,
} from '../stores/downloadStore';
import {
  buildOfflineSearchTracks,
  matchesOfflineQuery,
  searchOfflineTracks,
  trackFromDownloadedInfo,
} from './offlineSearch';

const makeTrack = (
  title: string,
  artist: string,
  album?: string,
  provider = 'test',
): Track => ({
  title,
  artists: [{ name: artist, roles: [] }],
  album: album ? { title: album, source: { provider, id: album } } : undefined,
  source: { provider, id: `${artist}-${title}` },
});

const makeDownload = (
  artist: string,
  title: string,
  overrides: Partial<DownloadedTrackInfo> = {},
): DownloadedTrackInfo => {
  const key = getTrackDownloadKey({
    title,
    artists: [{ name: artist, roles: [] }],
    source: { provider: 'test', id: title },
  });
  return {
    key,
    fileName: `${key}.m4a`,
    title,
    artist,
    downloadedAtIso: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
};

describe('offlineSearch', () => {
  it('matches title, artist and album case-insensitively', () => {
    const track = makeTrack('Dreams', 'Fleetwood Mac', 'Rumours');

    expect(matchesOfflineQuery(track, 'DREAMS')).toBe(true);
    expect(matchesOfflineQuery(track, 'fleetwood')).toBe(true);
    expect(matchesOfflineQuery(track, 'rumours')).toBe(true);
    expect(matchesOfflineQuery(track, 'mac rumours')).toBe(true);
    expect(matchesOfflineQuery(track, 'nirvana')).toBe(false);
    expect(matchesOfflineQuery(track, '   ')).toBe(false);
  });

  it('normalizes accents while matching', () => {
    const track = makeTrack('Jóga', 'Björk');
    expect(matchesOfflineQuery(track, 'bjork')).toBe(true);
    expect(matchesOfflineQuery(track, 'joga')).toBe(true);
  });

  it('returns no results for an empty query and dedupes by title and artist', () => {
    const downloaded = trackFromDownloadedInfo(
      makeDownload('Local Band', 'Offline Anthem'),
    );
    const favorite = makeTrack(
      'Offline Anthem',
      'Local Band',
      undefined,
      'metadata',
    );

    expect(searchOfflineTracks([downloaded, favorite], '   ')).toEqual([]);
    expect(searchOfflineTracks([downloaded, favorite], 'anthem')).toEqual([
      downloaded,
    ]);
  });

  it('limits the result count', () => {
    const tracks = Array.from({ length: 5 }, (_, index) =>
      makeTrack(`Song ${index}`, 'Artist'),
    );
    expect(searchOfflineTracks(tracks, 'song', 2)).toHaveLength(2);
  });

  it('builds a downloaded track whose key still resolves to the offline file', () => {
    const entry = makeDownload('Local Band', 'Offline Anthem', {
      durationMs: 180000,
      artworkUrl: 'data:image/png;base64,abc',
    });
    const track = trackFromDownloadedInfo(entry);

    expect(track.source).toEqual({ provider: 'offline', id: entry.key });
    expect(track.artists[0]?.name).toBe('Local Band');
    expect(getTrackDownloadKey(track)).toBe(entry.key);
  });

  it('orders downloads, local files, favorites and playlists for offline search', () => {
    const download = makeDownload('Local Band', 'Offline Anthem');
    const localTrack = makeTrack(
      'Local Song',
      'Local Artist',
      'Local Album',
      'local',
    );
    const favorite = makeTrack(
      'Favorite Song',
      'Favorite Artist',
      'Favorite Album',
    );
    const playlistTrack = makeTrack(
      'Playlist Song',
      'Playlist Artist',
      'Playlist Album',
    );
    const remoteQueueTrack = makeTrack('Remote Queue Song', 'Queue Artist');
    const playlist = {
      id: 'playlist-1',
      name: 'Mix',
      createdAtIso: '2026-01-01T00:00:00.000Z',
      lastModifiedIso: '2026-01-01T00:00:00.000Z',
      isReadOnly: false,
      items: [
        {
          id: 'item-1',
          track: playlistTrack,
          addedAtIso: '2026-01-01T00:00:00.000Z',
        },
      ],
    } as Playlist;

    const tracks = buildOfflineSearchTracks({
      downloads: { [download.key]: download },
      queueTracks: [localTrack, remoteQueueTrack],
      favoriteTracks: [favorite],
      playlists: [playlist],
    });

    expect(tracks.map((track) => track.title)).toEqual([
      'Offline Anthem',
      'Local Song',
      'Favorite Song',
      'Playlist Song',
    ]);
    expect(tracks.some((track) => track.title === 'Remote Queue Song')).toBe(
      false,
    );
    expect(searchOfflineTracks(tracks, 'playlist album')).toEqual([
      playlistTrack,
    ]);
  });
});
