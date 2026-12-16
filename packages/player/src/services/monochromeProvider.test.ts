import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { StreamingProvider } from '@nuclearplayer/plugin-sdk';

import {
  MONOCHROME_PROVIDER_ID,
  registerBuiltInMonochromeProvider,
  reportMonochromeCandidate,
} from './monochromeProvider';
import { providersHost } from './providersHost';
import { NonRetryableStreamError, RetryableStreamError } from './streamingHost';

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  getStream: vi.fn(),
  report: vi.fn(),
}));

vi.mock('./monochromeHost', () => ({
  monochromeHost: {
    search: mocks.search,
    getStream: mocks.getStream,
    ensureSession: vi.fn(),
    report: mocks.report,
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
    mocks.report.mockReset();
    mocks.report.mockResolvedValue({ ok: true });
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

  it('prefers the requested version even when a studio result is listed first', async () => {
    mocks.search.mockResolvedValue([
      {
        id: 'studio',
        title: 'Song',
        channel: 'Artist',
        duration: 203,
        thumbnail: null,
      },
      {
        id: 'live',
        title: 'Song (Live)',
        channel: 'Artist',
        duration: 200,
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

  it('keeps the upstream Monochrome source for reporting', async () => {
    mocks.getStream.mockResolvedValueOnce({
      stream_url: 'https://apiv2.monochrome.st/x:stream?s=session',
      duration: null,
      title: null,
      container: 'flac',
      codec: 'flac',
      album: null,
      artists: [],
      album_artists: [],
      upload_date: null,
      source: 'qobuz',
    });

    const provider = getProvider();
    const stream = await provider.getStreamUrl('12345678901234567');

    expect(stream.providerSource).toBe('qobuz');
  });

  it('reports the resolved picker source for a wrong-version candidate', async () => {
    const reported = await reportMonochromeCandidate({
      id: '12345678901234567',
      source: { provider: MONOCHROME_PROVIDER_ID, id: '12345678901234567' },
      stream: {
        url: 'https://apiv2.monochrome.st/x:stream',
        protocol: 'https',
        source: { provider: MONOCHROME_PROVIDER_ID, id: '12345678901234567' },
        providerSource: 'qobuz',
      },
    });

    expect(reported).toBe(true);
    expect(mocks.report).toHaveBeenCalledWith(
      '12345678901234567',
      'qobuz',
      false,
    );
  });

  it('does not report candidates without a Monochrome picker source', async () => {
    expect(
      await reportMonochromeCandidate({
        id: 'yt-1',
        source: { provider: 'youtube', id: 'yt-1' },
      }),
    ).toBe(false);
    expect(
      await reportMonochromeCandidate({
        id: '12345678901234567',
        source: {
          provider: MONOCHROME_PROVIDER_ID,
          id: '12345678901234567',
        },
      }),
    ).toBe(false);
    expect(mocks.report).not.toHaveBeenCalled();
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
