import { describe, expect, it } from 'vitest';

import type { StreamCandidate, Track } from '@nuclearplayer/model';

import { candidateMatchesTrack } from './candidateMatch';

const source = { provider: 'sonarium-monochrome', id: '1' };

const track: Track = {
  title: 'Demiurge',
  durationMs: 442_000,
  artists: [{ name: 'Meshuggah', roles: [] }],
  source,
};

const candidate = (title: string, durationMs?: number): StreamCandidate => ({
  id: title,
  title,
  durationMs,
  source,
  failed: false,
});

describe('candidateMatchesTrack', () => {
  it('accepts the real song with provider packaging', () => {
    expect(
      candidateMatchesTrack(
        track,
        candidate('MESHUGGAH - Demiurge (Official Video)', 442_000),
      ),
    ).toBe(true);
  });

  it('rejects a different same-length album track', () => {
    expect(
      candidateMatchesTrack(
        track,
        candidate('Bleed - 15th Anniversary Remastered', 442_000),
      ),
    ).toBe(false);
  });

  it('rejects a clearly different duration', () => {
    expect(candidateMatchesTrack(track, candidate('Demiurge', 180_000))).toBe(
      false,
    );
  });

  it('keeps album-version brackets when the main title matches', () => {
    expect(
      candidateMatchesTrack(
        { ...track, title: 'The Stargate [Tablet I]' },
        candidate('The Stargate', 445_000),
      ),
    ).toBe(true);
  });
});
