import type { Track } from '@nuclearplayer/model';

import type { MobileLyricsTarget } from './types';

const safe = (value: unknown): string => String(value ?? '').trim();

const DECORATION_BRACKET_PREFIX =
  /^(?:(?:19|20)\d{2}\s+)?(?:feat\.?|ft\.?|with\b|official\b|remaster(?:ed)?\b|deluxe\b|live\b|bonus\b|radio\s+edit\b|album\s+version\b|single\s+version\b|version\b|video$|hq$|hd$|audio$|lyrics?$|lyric\s+video\b|lirik$|mv$|m\/v$|music\s+video\b|visuali[sz]er\b|karaoke\b|remix\b)/i;

const stripDecorationBrackets = (value: string): string =>
  value.replace(/[[(]([^()[\]]*)[\])]/g, (whole, inner: string) =>
    DECORATION_BRACKET_PREFIX.test(inner.trim()) ? '' : whole,
  );

export const cleanMetadataForLookup = (value: unknown): string =>
  stripDecorationBrackets(
    safe(value)
      // YouTube titles: "Song | Official Lyric Video". Keep a pipe that is
      // part of the actual title instead of dropping everything after any `|`.
      .replace(
        /\s*\|\s*(?:official\b|lyrics?\b|lyric\s+video\b|audio\b|video\b|visuali[sz]er\b|mv\b|m\/v\b|music\s+video\b|hq\b|hd\b|lirik\b|karaoke\b|topic\b).*$/i,
        '',
      )
      .replace(/(?:^|\s)(?:feat\.?|ft\.?)\s+.*$/i, '')
      // Only strip edition suffixes that really end the title, so a title
      // like "Song - Single Ladies" or "Song - Live Forever" keeps its name.
      .replace(
        /[-–—]\s*(?:(?:(?:19|20)\d{2}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?|single(?:\s+version)?|radio\s+edit|live(?:\s+(?:at|in|from)\b.*)?)\s*$/i,
        '',
      ),
  )
    .replace(/\s+/g, ' ')
    .trim();

export const cleanArtistForLookup = (value: unknown): string =>
  cleanMetadataForLookup(value)
    .replace(/-\s?Topic$/i, '')
    .replace(/VEVO$/i, '')
    .trim();

/** lyrics.ovh matches on the base title; drop only edition decorations. */
export const cleanTitleForOvh = (value: unknown): string =>
  cleanMetadataForLookup(value);

export const normalizeArtist = (track: Track): string => {
  const artists = track.artists
    ?.map((artist) => artist?.name)
    .filter(Boolean)
    .join(', ');

  return safe(artists || track.album?.artists?.[0]?.name);
};

export const normalizeTrackTitle = (track: Track): string => safe(track.title);

export const buildLyricsTarget = (track: Track): MobileLyricsTarget => {
  const channel = cleanArtistForLookup(normalizeArtist(track));
  const fullTitle =
    cleanMetadataForLookup(normalizeTrackTitle(track)) ||
    normalizeTrackTitle(track);

  let artist = channel;
  let title = fullTitle;

  const parts = fullTitle.match(/^(.+?)\s[-–—]\s(.+)$/);
  if (parts) {
    artist = parts[1].trim();
    title = parts[2].trim();
  }

  const durationMs = track.durationMs ?? 0;

  return {
    artist,
    title,
    fullTitle,
    artistHint: `${channel} ${artist}`,
    durationSec:
      Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : 0,
  };
};

const normalizeForMatch = (value: unknown): string =>
  safe(value)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    // Keep parenthetical parts such as "(Part 2)" in the comparison; edition
    // decorations were already removed by cleanMetadataForLookup.
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const normalizeTitleForMatch = (value: unknown): string =>
  normalizeForMatch(cleanMetadataForLookup(value) || value);

export const titleMatches = (
  found: unknown,
  target: Pick<MobileLyricsTarget, 'title' | 'fullTitle'>,
): boolean => {
  const a = normalizeTitleForMatch(found);
  if (!a) {
    return false;
  }
  return [target.title, target.fullTitle].some((wanted) => {
    const b = normalizeTitleForMatch(wanted);
    return Boolean(b) && a === b;
  });
};

const ARTIST_FILLER_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'of',
  'in',
  'on',
  'to',
  'for',
  'at',
  'by',
  'with',
  'from',
  'feat',
  'ft',
]);

const significantArtistTokens = (value: unknown): string[] =>
  normalizeForMatch(cleanArtistForLookup(value))
    .split(' ')
    .filter((word) => word.length > 1 && !ARTIST_FILLER_WORDS.has(word));

export const artistMatches = (
  found: unknown,
  target: Pick<MobileLyricsTarget, 'artistHint'>,
): boolean => {
  const hint = new Set(significantArtistTokens(target.artistHint));
  if (hint.size === 0) {
    return false;
  }
  const foundTokens = significantArtistTokens(found);
  if (foundTokens.length === 0) {
    return false;
  }
  return foundTokens.every((word) => hint.has(word));
};

export type LyricsMatchCandidate<T> = {
  title: unknown;
  artist: unknown;
  durationSec: number;
  hasSynced: boolean;
  value: T;
};

export const pickBestMatch = <T>(
  items: LyricsMatchCandidate<T>[],
  target: Pick<
    MobileLyricsTarget,
    'title' | 'fullTitle' | 'artistHint' | 'durationSec'
  >,
): { item: LyricsMatchCandidate<T>; syncFits: boolean } | null => {
  let best: {
    item: LyricsMatchCandidate<T>;
    rank: number;
    syncFits: boolean;
  } | null = null;

  for (const item of items) {
    const gap =
      target.durationSec > 0 && item.durationSec > 0
        ? Math.abs(item.durationSec - target.durationSec)
        : null;

    if (!titleMatches(item.title, target)) {
      continue;
    }

    // Never accept another artist's song just because the length is close.
    if (!artistMatches(item.artist, target)) {
      continue;
    }

    const syncFits = item.hasSynced && (gap === null || gap <= 15);
    const rank = (syncFits ? 0 : 100) + (gap ?? 10);

    if (!best || rank < best.rank) {
      best = { item, rank, syncFits };
    }
  }

  return best ? { item: best.item, syncFits: best.syncFits } : null;
};
