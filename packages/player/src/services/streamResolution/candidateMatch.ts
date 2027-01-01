import type { StreamCandidate, Track } from '@nuclearplayer/model';

// Provider titles carry suffixes YouTube/SoundCloud add. Keep the words that
// identify the song and ignore packaging.
const NOISE = new Set([
  'the',
  'a',
  'an',
  'and',
  'of',
  'feat',
  'ft',
  'official',
  'video',
  'audio',
  'lyrics',
  'lyric',
  'remaster',
  'remastered',
  'anniversary',
  'edition',
  'live',
  'hd',
  'hq',
]);

const normalize = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const tokensOf = (value: string): string[] =>
  normalize(value)
    .split(' ')
    .filter((token) => token && !NOISE.has(token));

/**
 * Reject a provider result that is clearly a different song. The matcher
 * already ranks candidates, but a same-length album track can slip through
 * (Demiurge vs Bleed are both 7:22) and the user hears the wrong recording.
 */
const VERSION_WORDS =
  /\b(remix|re ?mix|remixed|cover|live|karaoke|instrumental|acoustic|demo|sped up|speed up|slowed|nightcore|8d|reverb|bass boost|mashup|medley|reaction|tutorial|lesson|piano|orchestral|8 ?bit|ai cover|ai generated|music video|official video|video clip|visuali[sz]er)\b/i;

export const isUnwantedVersionCandidate = (
  track: Track,
  candidate: StreamCandidate,
): boolean => {
  const title = candidate.title ?? '';
  if (!title) {
    return false;
  }
  const trackTitle = track.title ?? '';
  const wantedHasVersion = VERSION_WORDS.test(trackTitle);
  const candidateHasVersion = VERSION_WORDS.test(title);
  return !wantedHasVersion && candidateHasVersion;
};

export const candidateMatchesTrack = (
  track: Track,
  candidate: StreamCandidate,
): boolean => {
  // Reject clearly wrong-length candidates from every provider. SoundCloud
  // metadata reports the upload duration even when a search result is a
  // different version, so duration is the only signal before resolution.
  const durationOk =
    !track.durationMs ||
    !candidate.durationMs ||
    Math.abs(track.durationMs - candidate.durationMs) <= 30_000;
  if (!durationOk) {
    return false;
  }

  // Scope title matching to Monochrome: its picker can return a same-length
  // sibling track. The generic providers already match on title/duration and
  // their harness candidates do not always carry the album title.
  if (candidate.source?.provider !== 'sonarium-monochrome') {
    return true;
  }
  if (!candidate.title) {
    return true;
  }
  const wanted = tokensOf(track.title);
  if (wanted.length === 0) {
    return true;
  }
  const got = new Set(tokensOf(candidate.title));
  const significant = wanted.filter((token) => token.length >= 4);
  return significant.length > 0
    ? significant.some((token) => got.has(token))
    : wanted.every((token) => got.has(token));
};
