import { v4 as uuidv4 } from 'uuid';

import type { Track } from '@nuclearplayer/model';

import {
  isRecord,
  LEGACY_TIMESTAMP_ISO,
  sanitizeTrack,
} from '../../utils/persistedData';

const legacyTrackToTrack = (value: Record<string, unknown>): Track | null => {
  const duration = value.duration;
  const durationMs =
    typeof duration === 'number' && Number.isFinite(duration)
      ? duration * 1000
      : undefined;
  return sanitizeTrack({
    title: typeof value.name === 'string' ? value.name : 'Unknown Track',
    artists:
      typeof value.artist === 'string' && value.artist
        ? [{ name: value.artist, roles: ['main'] }]
        : [],
    album:
      typeof value.album === 'string' && value.album
        ? {
            title: value.album,
            source: { provider: 'nuclear-legacy', id: '' },
          }
        : undefined,
    durationMs,
    artwork:
      typeof value.thumbnail === 'string' && value.thumbnail
        ? { items: [{ url: value.thumbnail, purpose: 'thumbnail' }] }
        : undefined,
    source: {
      provider: 'nuclear-legacy',
      id: typeof value.uuid === 'string' && value.uuid ? value.uuid : uuidv4(),
    },
  });
};

const normalizeTrack = (value: unknown): Track | null => {
  if (
    isRecord(value) &&
    typeof value.title !== 'string' &&
    typeof value.name === 'string'
  ) {
    return legacyTrackToTrack(value);
  }
  return sanitizeTrack(value);
};

const normalizePlaylistItem = (value: unknown) => {
  if (!isRecord(value)) {
    return null;
  }
  const wrapped = isRecord(value.track);
  const track = normalizeTrack(wrapped ? value.track : value);
  if (!track) {
    return null;
  }
  return {
    id: typeof value.id === 'string' && value.id ? value.id : uuidv4(),
    track,
    ...(typeof value.note === 'string' ? { note: value.note } : {}),
    addedAtIso:
      typeof value.addedAtIso === 'string' && value.addedAtIso
        ? value.addedAtIso
        : LEGACY_TIMESTAMP_ISO,
  };
};

export const normalizeLegacyPlaylist = (raw: unknown, fallbackId: string) => {
  if (!isRecord(raw) || typeof raw.name !== 'string') {
    return raw;
  }
  const sourceItems = Array.isArray(raw.items)
    ? raw.items
    : Array.isArray(raw.tracks)
      ? raw.tracks
      : null;
  if (!sourceItems) {
    return raw;
  }
  const items = sourceItems
    .map(normalizePlaylistItem)
    .filter((item): item is NonNullable<typeof item> => item !== null);
  const createdAtIso =
    typeof raw.createdAtIso === 'string' && raw.createdAtIso
      ? raw.createdAtIso
      : LEGACY_TIMESTAMP_ISO;
  return {
    ...raw,
    id: typeof raw.id === 'string' && raw.id ? raw.id : fallbackId,
    createdAtIso,
    lastModifiedIso:
      typeof raw.lastModifiedIso === 'string' && raw.lastModifiedIso
        ? raw.lastModifiedIso
        : createdAtIso,
    isReadOnly: typeof raw.isReadOnly === 'boolean' ? raw.isReadOnly : false,
    items,
  };
};

const normalizeIndexEntry = (entry: unknown) => {
  if (!isRecord(entry)) {
    return entry;
  }
  const createdAtIso =
    typeof entry.createdAtIso === 'string' && entry.createdAtIso
      ? entry.createdAtIso
      : LEGACY_TIMESTAMP_ISO;
  const lastModifiedIso =
    typeof entry.lastModifiedIso === 'string' && entry.lastModifiedIso
      ? entry.lastModifiedIso
      : createdAtIso;
  return {
    ...entry,
    kind: 'playlist' as const,
    createdAtIso,
    lastModifiedIso,
    isReadOnly:
      typeof entry.isReadOnly === 'boolean' ? entry.isReadOnly : false,
    itemCount:
      typeof entry.itemCount === 'number' && Number.isFinite(entry.itemCount)
        ? entry.itemCount
        : 0,
    totalDurationMs:
      typeof entry.totalDurationMs === 'number' &&
      Number.isFinite(entry.totalDurationMs)
        ? entry.totalDurationMs
        : 0,
    thumbnails: Array.isArray(entry.thumbnails)
      ? entry.thumbnails.filter(
          (thumbnail): thumbnail is string => typeof thumbnail === 'string',
        )
      : [],
  };
};

export const normalizeLegacyPlaylistIndex = (raw: unknown) => {
  if (!Array.isArray(raw)) {
    return raw;
  }
  return raw.map((entry) => {
    if (!isRecord(entry)) {
      return entry;
    }
    if (entry.kind === 'folder') {
      return {
        ...entry,
        playlists: Array.isArray(entry.playlists)
          ? entry.playlists
              .map(normalizeIndexEntry)
              .filter((playlist) => isRecord(playlist))
          : [],
      };
    }
    return normalizeIndexEntry(entry);
  });
};
