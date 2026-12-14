import type { AlbumRef, ArtistRef, Track } from '@nuclearplayer/model';

import { getSetting } from '../stores/settingsStore';
import {
  CEVVAL_YOUTUBE_CHANNEL_IDS,
  CEVVAL_YOUTUBE_HANDLES,
  SOUL_OVER_AI_ARTISTS,
} from './slopData';

/**
 * Heuristic filter for AI-generated music. There is no reliable metadata flag
 * for this, so the rule combines explicit platform/AI wording with community
 * curated lists: Soul Over AI artists and the Cevval YouTube AI blocklist.
 * A bare "AI" token is not matched, because it collides with real band names.
 */
const SLOP_PATTERNS: RegExp[] = [
  /\b(made|created|generated|composed|written|sung|performed|produced)\s+(with|by|using|on)\s+(a\.?i\.?|suno|udio)\b/i,
  /\b(suno|udio)\s*(ai|music|generated)\b/i,
  /\b(a\.?i\.?)\s*[-–—\u2011 ]+\s*(generated|music|song|songs|cover|covered|covers|version|remix|vocals?|voice|artist|art|album|track|audio|composed|assisted|powered)\b/i,
  /\b(generated|produced|created|composed)\s+by\s+(a\.?i\.?)\b/i,
  /\bartificial intelligence\s+(music|song|cover|vocals?|generated)\b/i,
  /\bai[\s-]slop\b/i,
];

const normalizeArtistKey = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

const DIRECTORY_ARTIST_KEYS = new Set(
  [...SOUL_OVER_AI_ARTISTS, ...CEVVAL_YOUTUBE_HANDLES]
    .map(normalizeArtistKey)
    .filter(Boolean),
);

const CEVVAL_CHANNEL_ID_SET = new Set(
  CEVVAL_YOUTUBE_CHANNEL_IDS.map((id) => id.trim().toLowerCase()).filter(
    Boolean,
  ),
);

export const HIDE_SLOP_SETTING_ID = 'core.appearance.hideSlop';

export const isSlopText = (
  ...values: Array<string | null | undefined>
): boolean =>
  values.some(
    (value) =>
      Boolean(value) && SLOP_PATTERNS.some((rule) => rule.test(value!)),
  );

export const isSlopArtistName = (name: string | null | undefined): boolean => {
  if (!name) {
    return false;
  }
  if (isSlopText(name)) {
    return true;
  }
  const key = normalizeArtistKey(name);
  return key.length > 0 && DIRECTORY_ARTIST_KEYS.has(key);
};

type ArtistLike = {
  name: string;
  source?: { id?: string };
};

const isDirectoryChannelSource = (source?: { id?: string }): boolean => {
  const id = source?.id?.trim().toLowerCase();
  return Boolean(id && CEVVAL_CHANNEL_ID_SET.has(id));
};

const isSlopArtistEntry = (artist: ArtistLike): boolean =>
  isSlopArtistName(artist.name) || isDirectoryChannelSource(artist.source);

export const isSlopTrack = (track: Track): boolean => {
  const artists = [...(track.artists ?? []), ...(track.album?.artists ?? [])];
  return (
    isSlopText(track.title, track.album?.title) ||
    artists.some((artist) => isSlopArtistEntry(artist))
  );
};

export const isSlopAlbum = (album: AlbumRef): boolean =>
  isSlopText(album.title) ||
  (album.artists ?? []).some((artist) => isSlopArtistEntry(artist));

export const isSlopArtist = (artist: ArtistRef): boolean =>
  isSlopArtistEntry(artist);

export const isHideSlopEnabled = (): boolean =>
  getSetting(HIDE_SLOP_SETTING_ID) !== false;
