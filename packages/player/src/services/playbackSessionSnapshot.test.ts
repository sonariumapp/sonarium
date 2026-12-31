import { describe, expect, it } from 'vitest';

import {
  migrateLegacyPlaybackSession,
  parsePlaybackSessionSnapshot,
  PLAYBACK_SESSION_VERSION,
  sanitizeActiveProviders,
  type PlaybackSessionDefaults,
} from './playbackSessionSnapshot';

const defaults: PlaybackSessionDefaults = {
  status: 'stopped',
  repeatMode: 'off',
  shuffleEnabled: false,
  shuffleMode: 'random',
  activeProviders: {},
};

const snapshot = (overrides: Record<string, unknown> = {}) => ({
  version: PLAYBACK_SESSION_VERSION,
  itemId: 'item-a',
  positionSeconds: 12.5,
  durationSeconds: 180,
  status: 'playing',
  repeatMode: 'all',
  shuffleEnabled: true,
  shuffleMode: 'balanced',
  activeProviders: { streaming: 'soundcloud' },
  ...overrides,
});

describe('playback session snapshot', () => {
  it('parses a valid v1 snapshot', () => {
    expect(parsePlaybackSessionSnapshot(snapshot(), defaults)).toEqual({
      ...snapshot(),
    });
  });

  it('fills missing preference fields from current defaults', () => {
    const parsed = parsePlaybackSessionSnapshot(
      {
        version: 1,
        itemId: 'item-a',
        positionSeconds: 5,
      },
      {
        ...defaults,
        status: 'paused',
        repeatMode: 'one',
        shuffleEnabled: true,
        shuffleMode: 'smart',
        activeProviders: { metadata: 'spotify' },
      },
    );
    expect(parsed).toMatchObject({
      status: 'paused',
      repeatMode: 'one',
      shuffleEnabled: true,
      shuffleMode: 'smart',
      activeProviders: { metadata: 'spotify' },
      durationSeconds: null,
    });
  });

  it('rejects wrong versions and malformed item or position fields', () => {
    for (const bad of [
      null,
      {},
      snapshot({ version: 2 }),
      snapshot({ itemId: '' }),
      snapshot({ itemId: 'x'.repeat(513) }),
      snapshot({ positionSeconds: -1 }),
      snapshot({ positionSeconds: Number.NaN }),
      snapshot({ positionSeconds: '12' }),
    ]) {
      expect(parsePlaybackSessionSnapshot(bad, defaults)).toBeNull();
    }
  });

  it('drops invalid duration and provider entries', () => {
    const parsed = parsePlaybackSessionSnapshot(
      snapshot({
        durationSeconds: 0,
        activeProviders: {
          streaming: ' soundcloud ',
          empty: '',
          bad: 42,
          ['x'.repeat(129)]: 'youtube',
        },
      }),
      defaults,
    );
    expect(parsed?.durationSeconds).toBeNull();
    expect(parsed?.activeProviders).toEqual({ streaming: 'soundcloud' });
  });

  it('migrates legacy position fields into a paused v1 session', () => {
    expect(
      migrateLegacyPlaybackSession(
        { itemId: 'item-a', positionSeconds: 42.5, durationSeconds: 180 },
        {
          ...defaults,
          repeatMode: 'all',
          shuffleEnabled: true,
          shuffleMode: 'balanced',
          activeProviders: { streaming: 'youtube' },
        },
      ),
    ).toEqual({
      version: 1,
      itemId: 'item-a',
      positionSeconds: 42.5,
      durationSeconds: 180,
      status: 'paused',
      repeatMode: 'all',
      shuffleEnabled: true,
      shuffleMode: 'balanced',
      activeProviders: { streaming: 'youtube' },
    });
  });

  it('rejects malformed legacy position fields', () => {
    expect(
      migrateLegacyPlaybackSession(
        { itemId: '', positionSeconds: 10, durationSeconds: 20 },
        defaults,
      ),
    ).toBeNull();
    expect(
      migrateLegacyPlaybackSession(
        { itemId: 'item-a', positionSeconds: -1, durationSeconds: 20 },
        defaults,
      ),
    ).toBeNull();
  });

  it('sanitizes provider maps and caps entry count', () => {
    const providers: Record<string, string> = {};
    for (let index = 0; index < 40; index += 1) {
      providers[`kind-${index}`] = `provider-${index}`;
    }
    expect(Object.keys(sanitizeActiveProviders(providers))).toHaveLength(32);
    expect(sanitizeActiveProviders(null)).toEqual({});
    expect(sanitizeActiveProviders(['streaming'])).toEqual({});
  });
});
