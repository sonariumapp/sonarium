import type { AlbumRef, ArtistRef, Track } from '@nuclearplayer/model';

import { getSetting } from '../stores/settingsStore';
import {
  CEVVAL_YOUTUBE_CHANNEL_IDS,
  CEVVAL_YOUTUBE_HANDLES,
  SLOP_LIST_SNAPSHOT,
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

export type SlopSourceId = 'ai-wording' | 'soul-over-ai' | 'cevval-youtube';

export type SlopMatchField = 'title' | 'album' | 'artist' | 'youtube-channel';

export type SlopMatch = {
  source: SlopSourceId;
  field: SlopMatchField;
  value: string;
};

export type SlopSourceInfo = {
  id: SlopSourceId;
  name: string;
  url?: string;
  license: string;
  count: number;
  snapshot: string;
};

const normalizeArtistKey = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

const keysFrom = (values: readonly string[]): Set<string> =>
  new Set(values.map((value) => normalizeArtistKey(value)).filter(Boolean));

const SOUL_OVER_AI_KEYS = keysFrom(SOUL_OVER_AI_ARTISTS);
const CEVVAL_HANDLE_KEYS = keysFrom(CEVVAL_YOUTUBE_HANDLES);
const CEVVAL_CHANNEL_ID_SET = new Set(
  CEVVAL_YOUTUBE_CHANNEL_IDS.map((id) => id.trim().toLowerCase()).filter(
    Boolean,
  ),
);

export const HIDE_SLOP_SETTING_ID = 'core.appearance.hideSlop';

export const SLOP_SOURCES: readonly SlopSourceInfo[] = [
  {
    id: 'ai-wording',
    name: 'Explicit AI wording',
    license: 'Built-in heuristics',
    count: SLOP_PATTERNS.length,
    snapshot: SLOP_LIST_SNAPSHOT,
  },
  {
    id: 'soul-over-ai',
    name: 'Soul Over AI',
    url: 'https://souloverai.com',
    license: 'CC BY 4.0',
    count: SOUL_OVER_AI_ARTISTS.length,
    snapshot: SLOP_LIST_SNAPSHOT,
  },
  {
    id: 'cevval-youtube',
    name: 'Cevval YouTube AI Music Blocklist',
    url: 'https://github.com/cevvalkoala/CevvalYoutubeAIBlocklist',
    license: 'Unlicense',
    count: CEVVAL_YOUTUBE_HANDLES.length + CEVVAL_YOUTUBE_CHANNEL_IDS.length,
    snapshot: SLOP_LIST_SNAPSHOT,
  },
];

export const explainSlopText = (
  value: string | null | undefined,
  field: SlopMatchField = 'title',
): SlopMatch | null => {
  if (!value) {
    return null;
  }
  return SLOP_PATTERNS.some((rule) => rule.test(value))
    ? { source: 'ai-wording', field, value }
    : null;
};

export const isSlopText = (
  ...values: Array<string | null | undefined>
): boolean => values.some((value) => Boolean(explainSlopText(value)));

export const explainSlopArtistName = (
  name: string | null | undefined,
  field: SlopMatchField = 'artist',
): SlopMatch | null => {
  if (!name) {
    return null;
  }
  const wording = explainSlopText(name, field);
  if (wording) {
    return wording;
  }
  const key = normalizeArtistKey(name);
  if (!key) {
    return null;
  }
  if (SOUL_OVER_AI_KEYS.has(key)) {
    return { source: 'soul-over-ai', field, value: name };
  }
  if (CEVVAL_HANDLE_KEYS.has(key)) {
    return { source: 'cevval-youtube', field, value: name };
  }
  return null;
};

export const isSlopArtistName = (name: string | null | undefined): boolean =>
  explainSlopArtistName(name) !== null;

type ArtistLike = {
  name: string;
  source?: { id?: string };
};

const explainChannelSource = (source?: { id?: string }): SlopMatch | null => {
  const id = source?.id?.trim();
  if (!id) {
    return null;
  }
  return CEVVAL_CHANNEL_ID_SET.has(id.toLowerCase())
    ? { source: 'cevval-youtube', field: 'youtube-channel', value: id }
    : null;
};

const artistMatches = (artist: ArtistLike): SlopMatch[] => {
  const matches: SlopMatch[] = [];
  const name = explainSlopArtistName(artist.name);
  if (name) {
    matches.push(name);
  }
  const channel = explainChannelSource(artist.source);
  if (channel) {
    matches.push(channel);
  }
  return matches;
};

const dedupeMatches = (matches: SlopMatch[]): SlopMatch[] => {
  const seen = new Set<string>();
  return matches.filter((match) => {
    const key = `${match.source}|${match.field}|${match.value}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};

export const explainSlopTrack = (track: Track): SlopMatch[] => {
  const matches: SlopMatch[] = [];
  const title = explainSlopText(track.title, 'title');
  if (title) {
    matches.push(title);
  }
  const album = explainSlopText(track.album?.title, 'album');
  if (album) {
    matches.push(album);
  }
  for (const artist of [
    ...(track.artists ?? []),
    ...(track.album?.artists ?? []),
  ]) {
    matches.push(...artistMatches(artist));
  }
  return dedupeMatches(matches);
};

export const explainSlopAlbum = (album: AlbumRef): SlopMatch[] => {
  const matches: SlopMatch[] = [];
  const title = explainSlopText(album.title, 'title');
  if (title) {
    matches.push(title);
  }
  for (const artist of album.artists ?? []) {
    matches.push(...artistMatches(artist));
  }
  return dedupeMatches(matches);
};

export const explainSlopArtist = (artist: ArtistRef): SlopMatch[] =>
  dedupeMatches(artistMatches(artist));

export const isSlopTrack = (track: Track): boolean =>
  explainSlopTrack(track).length > 0;

export const isSlopAlbum = (album: AlbumRef): boolean =>
  explainSlopAlbum(album).length > 0;

export const isSlopArtist = (artist: ArtistRef): boolean =>
  explainSlopArtist(artist).length > 0;

/**
 * Artist strings from history/mix cards can hold a comma-separated credit
 * list. Match each part with the same artist engine so combined credits and
 * curated-list names behave consistently across discovery surfaces.
 */
export const explainSlopArtistText = (
  value: string | null | undefined,
  field: SlopMatchField = 'artist',
): SlopMatch | null => {
  if (!value) {
    return null;
  }
  const direct = explainSlopArtistName(value, field);
  if (direct) {
    return direct;
  }
  for (const part of value.split(/\s*,\s*/)) {
    if (part && part !== value) {
      const match = explainSlopArtistName(part, field);
      if (match) {
        return match;
      }
    }
  }
  return null;
};

export const isSlopArtistText = (value: string | null | undefined): boolean =>
  explainSlopArtistText(value) !== null;

export const isSlopRelease = (
  title: string | null | undefined,
  artistText: string | null | undefined,
): boolean => isSlopText(title) || isSlopArtistText(artistText);

/**
 * Single filter helper for discovery surfaces. User playlists, favorites and
 * the play queue deliberately do not call this.
 */
export const withoutSlop = <T>(
  items: readonly T[],
  hideSlop: boolean,
  matcher: (item: T) => boolean,
): T[] => (hideSlop ? items.filter((item) => !matcher(item)) : [...items]);

export const isHideSlopEnabled = (): boolean =>
  getSetting(HIDE_SLOP_SETTING_ID) !== false;
