import type { AlbumRef, ArtistRef, Track } from '@nuclearplayer/model';

import { getSetting } from '../stores/settingsStore';

/**
 * Heuristic filter for AI-generated music. There is no reliable metadata flag
 * for this, so the rule is deliberately narrow: platform names and explicit
 * AI wording only. A bare "AI" token is not matched, because it collides with
 * real band and album names.
 */
const SLOP_PATTERNS: RegExp[] = [
  /\b(suno|udio)\b/i,
  /\b(a\.?i\.?)\s*[- ]?\s*(generated|music|song|songs|cover|covered|covers|version|remix|vocals?|voice|artist|art|album|track|audio|composed)\b/i,
  /\b(made|created|generated|composed|written|sung|performed)\s+(with|by|using)\s+(a\.?i\.?|suno|udio)\b/i,
  /\bartificial intelligence\b/i,
  /\bai[\s-]slop\b/i,
];

export const isSlopText = (
  ...values: Array<string | null | undefined>
): boolean =>
  values.some(
    (value) =>
      Boolean(value) && SLOP_PATTERNS.some((rule) => rule.test(value!)),
  );

export const isSlopTrack = (track: Track): boolean =>
  isSlopText(
    track.title,
    track.album?.title,
    ...track.artists.map((artist) => artist.name),
  );

export const isSlopAlbum = (album: AlbumRef): boolean =>
  isSlopText(album.title, ...(album.artists ?? []).map((a) => a.name));

export const isSlopArtist = (artist: ArtistRef): boolean =>
  isSlopText(artist.name);

export const isHideSlopEnabled = (): boolean =>
  getSetting('appearance.hideSlop') !== false;
