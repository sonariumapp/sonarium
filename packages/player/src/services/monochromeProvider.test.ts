import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { StreamingProvider } from '@nuclearplayer/plugin-sdk';

import {
  MONOCHROME_PROVIDER_ID,
  registerBuiltInMonochromeProvider,
} from './monochromeProvider';
import { providersHost } from './providersHost';
import { NonRetryableStreamError, RetryableStreamError } from './streamingHost';

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  getStream: vi.fn(),
}));

vi.mock('./monochromeHost', () => ({
  monochromeHost: {
    search: mocks.search,
    getStream: mocks.getStream,
    ensureSession: vi.fn(),
    report: vi.fn(),
    setChallengeTheme: vi.fn(),
  },
}));

const getProvider = (): StreamingProvider => {
  const provider = providersHost.get<StreamingProvider>(
    MONOCHROME_PROVIDER_ID,
    'streaming',
  );
  if (!provider) {
    throw new Error('Monochrome provider not registered');
  }
  return provider;
};

describe('monochromeProvider', () => {
  beforeEach(() => {
    providersHost.clear();
    mocks.search.mockReset();
    mocks.getStream.mockReset();
    registerBuiltInMonochromeProvider();
  });

  it('keeps the user-requested live version instead of penalizing it', async () => {
    mocks.search.mockResolvedValue([
      {
        id: 'live',
        title: 'Song (Live)',
        channel: 'Artist',
        duration: 200,
        thumbnail: null,
      },
      {
        id: 'studio',
        title: 'Song',
        channel: 'Artist',
        duration: 203,
        thumbnail: null,
      },
    ]);

    const provider = getProvider();
    const candidates = await provider.searchForTrackV2!({
      title: 'Song (Live)',
      durationMs: 200_000,
      artists: [{ name: 'Artist', roles: [] }],
      source: { provider: 'test', id: 'track-1' },
    });

    expect(candidates.map((candidate) => candidate.id)).toEqual([
      'live',
      'studio',
    ]);
  });

  it('does not retry a cancelled playback check as a transient error', async () => {
    mocks.getStream.mockRejectedValueOnce(
      new Error('Monochrome playback check was cancelled'),
    );

    const provider = getProvider();
    await expect(provider.getStreamUrl('track-1')).rejects.toBeInstanceOf(
      NonRetryableStreamError,
    );
    expect(mocks.getStream).toHaveBeenCalledTimes(1);
  });

  it('does not treat a playback-check timeout as retryable', async () => {
    mocks.getStream.mockRejectedValueOnce(
      new Error('Monochrome playback check timed out'),
    );

    const provider = getProvider();
    await expect(provider.getStreamUrl('track-2')).rejects.toBeInstanceOf(
      NonRetryableStreamError,
    );
  });

  it('still classifies real connection failures as retryable', async () => {
    mocks.getStream.mockRejectedValueOnce(new Error('failed to connect'));

    const provider = getProvider();
    await expect(provider.getStreamUrl('track-3')).rejects.toBeInstanceOf(
      RetryableStreamError,
    );
  });
});
