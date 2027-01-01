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

  it('rejects a clearly wrong duration from a non-monochrome provider', () => {
    const genericTrack: Track = {
      title: 'Let Me Put My Love Into You',
      durationMs: 252_000,
      artists: [{ name: 'AC/DC', roles: [] }],
      source: { provider: 'test', id: 'acdc-1' },
    };
    const genericCandidate = (durationMs: number): StreamCandidate => ({
      id: String(durationMs),
      title: 'AC/DC - Let Me Put My Love Into You',
      durationMs,
      failed: false,
      source: { provider: 'soundcloud-stream', id: 'sc-1' },
    });

    expect(candidateMatchesTrack(genericTrack, genericCandidate(255_000))).toBe(
      true,
    );
    expect(candidateMatchesTrack(genericTrack, genericCandidate(310_000))).toBe(
      false,
    );
  });
});
