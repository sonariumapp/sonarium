import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Stream, StreamCandidate, Track } from '@nuclearplayer/model';
import type { StreamingProvider } from '@nuclearplayer/plugin-sdk';

import { setSetting, useSettingsStore } from '../stores/settingsStore';
import { STRICT_OFFLINE_SETTING_ID } from './privacyGuard';
import { providersHost } from './providersHost';
import {
  ChallengeRequiredError,
  clearStreamingHostCaches,
  createStreamingHost,
  isStreamExpired,
  resolveAllProviderCandidates,
} from './streamingHost';
import { resetStreamServerInfoForTests } from './streamServer';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string) => {
    if (command === 'stream_server_port') {
      return 9100;
    }
    if (command === 'stream_server_token') {
      return 'secret-token';
    }
    return null;
  }),
}));

describe('streamingHost', () => {
  let streamingHost: ReturnType<typeof createStreamingHost>;

  beforeEach(() => {
    clearStreamingHostCaches();
    resetStreamServerInfoForTests();
    streamingHost = createStreamingHost();
    useSettingsStore.getState().setValue('playback.streamExpiryMs', 3600000);
    useSettingsStore.getState().setValue('playback.streamResolutionRetries', 3);
    vi.setSystemTime(new Date(2025, 0, 1, 0, 0, 0, 0));
  });

  afterEach(async () => {
    providersHost.clear();
    await setSetting(STRICT_OFFLINE_SETTING_ID, false);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('resolveCandidatesForTrack', () => {
    it('returns error when no streaming provider available', async () => {
      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };

      const result = await streamingHost.resolveCandidatesForTrack(track);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBe('No streaming provider available');
      }
    });

    it('does not fall back to YouTube when the selected streaming provider is not loaded', async () => {
      const searchForTrack = vi.fn().mockResolvedValue([
        {
          id: 'yt-1',
          title: 'Fallback Candidate',
          source: { provider: 'youtube', id: 'yt-1' },
          failed: false,
        },
      ]);

      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack,
        getStreamUrl: vi.fn(),
      });
      // Active selection points to an external plugin still hydrating at startup
      providersHost.setActive('streaming', 'nucleartube');

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };

      const result = await streamingHost.resolveCandidatesForTrack(track);

      expect(result.success).toBe(false);
      expect(searchForTrack).not.toHaveBeenCalled();
    });

    it('drops short previews for a full-length track', async () => {
      providersHost.register({
        id: 'soundcloud-stream',
        kind: 'streaming',
        name: 'SoundCloud',
        searchForTrack: vi.fn().mockResolvedValue([
          {
            id: 'preview',
            title: 'Demiurge',
            durationMs: 30_000,
            source: { provider: 'soundcloud-stream', id: 'preview' },
            failed: false,
          },
          {
            id: 'full',
            title: 'Demiurge',
            durationMs: 442_000,
            source: { provider: 'soundcloud-stream', id: 'full' },
            failed: false,
          },
        ]),
        getStreamUrl: vi.fn(),
      } as StreamingProvider);
      providersHost.setActive('streaming', 'soundcloud-stream');

      const track: Track = {
        title: 'Demiurge',
        durationMs: 442_000,
        artists: [{ name: 'Meshuggah', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };

      const result = await streamingHost.resolveCandidatesForTrack(track);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.candidates.map((candidate) => candidate.id)).toEqual([
          'full',
        ]);
      }
    });

    it('skips provider search and stream resolution in strict offline mode', async () => {
      await setSetting(STRICT_OFFLINE_SETTING_ID, true);
      const searchForTrack = vi.fn().mockResolvedValue([
        {
          id: 'cand-1',
          title: 'Offline Track',
          source: { provider: 'youtube', id: 'cand-1' },
          failed: false,
        },
      ]);
      const getStreamUrl = vi.fn();
      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack,
        getStreamUrl,
      });
      providersHost.setActive('streaming', 'youtube');
      const track: Track = {
        title: 'Offline Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };

      const result = await streamingHost.resolveCandidatesForTrack(track);
      expect(result.success).toBe(false);

      const resolved = await streamingHost.resolveStreamForCandidate({
        id: 'cand-1',
        title: 'Offline Track',
        failed: false,
        source: { provider: 'youtube', id: 'cand-1' },
      });
      expect(resolved?.failed).toBe(true);
      expect(searchForTrack).not.toHaveBeenCalled();
      expect(getStreamUrl).not.toHaveBeenCalled();
    });

    it('searches for track and filters out live version candidates', async () => {
      const mockCandidates: StreamCandidate[] = [
        {
          id: 'candidate-1',
          title: 'Test Track',
          source: { provider: 'youtube', id: 'vid1' },
          failed: false,
        },
        {
          id: 'candidate-2',
          title: 'Test Track (Live)',
          source: { provider: 'youtube', id: 'vid2' },
          failed: false,
        },
      ];

      const searchForTrack = vi.fn().mockResolvedValue(mockCandidates);

      const provider: StreamingProvider = {
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack,
        getStreamUrl: vi.fn(),
      };

      providersHost.register(provider);

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        album: {
          title: 'Test Album',
          source: { provider: 'test', id: 'alb1' },
        },
        source: { provider: 'test', id: 'track-1' },
      };

      const result = await streamingHost.resolveCandidatesForTrack(track);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.candidates).toEqual([mockCandidates[0]]);
      }
      expect(searchForTrack).toHaveBeenCalledWith(
        'Test Artist',
        'Test Track',
        'Test Album',
      );
    });

    it('falls back to version candidates when no studio version is returned', async () => {
      const mockCandidates: StreamCandidate[] = [
        {
          id: 'candidate-1',
          title: 'Test Track (Live)',
          source: { provider: 'youtube', id: 'vid1' },
          failed: false,
        },
        {
          id: 'candidate-2',
          title: 'Test Track (Remix)',
          source: { provider: 'youtube', id: 'vid2' },
          failed: false,
        },
      ];

      const searchForTrack = vi.fn().mockResolvedValue(mockCandidates);
      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack,
        getStreamUrl: vi.fn(),
      });

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };

      const result = await streamingHost.resolveCandidatesForTrack(track);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.candidates).toEqual(mockCandidates);
      }
    });

    it('stamps the searched provider onto candidates without a source', async () => {
      const getStreamUrl = vi.fn().mockResolvedValue({
        url: 'https://cdn.example/stamped.mp3',
        protocol: 'https' as const,
        source: { provider: 'youtube', id: 'stamped' },
      });
      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: vi.fn().mockResolvedValue([
          {
            id: 'stamped',
            title: 'Test Track',
            failed: false,
          },
        ]),
        getStreamUrl,
      });
      providersHost.setActive('streaming', 'youtube');

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };
      const result = await streamingHost.resolveCandidatesForTrack(track);

      expect(result.success).toBe(true);
      if (!result.success) {
        return;
      }
      const candidate = result.candidates[0];
      expect(candidate.source).toEqual({ provider: 'youtube', id: 'stamped' });

      const resolved = await streamingHost.resolveStreamForCandidate(candidate);
      expect(getStreamUrl).toHaveBeenCalledWith('stamped');
      expect(resolved?.stream?.url).toBe('https://cdn.example/stamped.mp3');
    });

    it('prefers searchForTrackV2 over searchForTrack when available', async () => {
      const mockCandidates = [
        {
          id: 'candidate-1',
          title: 'Test Track',
          source: { provider: 'test', id: 'vid1' },
          failed: false,
        },
      ];

      const searchForTrack = vi.fn();
      const searchForTrackV2 = vi.fn().mockResolvedValue(mockCandidates);

      const provider: StreamingProvider = {
        id: 'test',
        kind: 'streaming',
        name: 'Test',
        searchForTrack,
        searchForTrackV2,
        getStreamUrl: vi.fn(),
      };

      providersHost.register(provider);

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };

      const result = await streamingHost.resolveCandidatesForTrack(track);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.candidates).toEqual(mockCandidates);
      }
      expect(searchForTrackV2).toHaveBeenCalledWith(track);
      expect(searchForTrack).not.toHaveBeenCalled();
    });

    it('falls back to searchForTrack when searchForTrackV2 is not defined', async () => {
      const mockCandidates = [
        {
          id: 'candidate-1',
          title: 'Test Track',
          source: { provider: 'test', id: 'vid1' },
          failed: false,
        },
      ];

      const searchForTrack = vi.fn().mockResolvedValue(mockCandidates);

      const provider: StreamingProvider = {
        id: 'test',
        kind: 'streaming',
        name: 'Test',
        searchForTrack,
        getStreamUrl: vi.fn(),
      };

      providersHost.register(provider);

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        album: {
          title: 'Test Album',
          source: { provider: 'test', id: 'alb1' },
        },
        source: { provider: 'test', id: 'track-1' },
      };

      const result = await streamingHost.resolveCandidatesForTrack(track);

      expect(result.success).toBe(true);
      expect(searchForTrack).toHaveBeenCalledWith(
        'Test Artist',
        'Test Track',
        'Test Album',
      );
    });

    it('handles search errors', async () => {
      const searchForTrack = vi
        .fn()
        .mockRejectedValue(new Error('Network error'));

      const provider: StreamingProvider = {
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack,
        getStreamUrl: vi.fn(),
      };

      providersHost.register(provider);

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };

      const result = await streamingHost.resolveCandidatesForTrack(track);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBe(
          'Failed to resolve candidates: Network error',
        );
      }
    });

    it('deduplicates concurrent searches for the same track', async () => {
      const mockCandidates: StreamCandidate[] = [
        {
          id: 'candidate-1',
          title: 'Test Track',
          source: { provider: 'youtube', id: 'vid1' },
          failed: false,
        },
      ];

      let resolveSearch: ((candidates: StreamCandidate[]) => void) | undefined;
      const searchForTrack = vi.fn(
        () =>
          new Promise<StreamCandidate[]>((resolve) => {
            resolveSearch = resolve;
          }),
      );

      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack,
        getStreamUrl: vi.fn(),
      });

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        album: {
          title: 'Test Album',
          source: { provider: 'test', id: 'alb1' },
        },
        source: { provider: 'test', id: 'track-1' },
      };

      const first = streamingHost.resolveCandidatesForTrack(track);
      const second = streamingHost.resolveCandidatesForTrack(track);

      expect(searchForTrack).toHaveBeenCalledTimes(1);
      resolveSearch?.(mockCandidates);

      const [firstResult, secondResult] = await Promise.all([first, second]);

      expect(firstResult).toEqual({
        success: true,
        candidates: mockCandidates,
      });
      expect(secondResult).toEqual(firstResult);
      expect(searchForTrack).toHaveBeenCalledTimes(1);
    });

    it('returns cached candidates within the cache ttl', async () => {
      const mockCandidates: StreamCandidate[] = [
        {
          id: 'candidate-1',
          title: 'Test Track',
          source: { provider: 'youtube', id: 'vid1' },
          failed: false,
        },
      ];

      const searchForTrack = vi.fn().mockResolvedValue(mockCandidates);

      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack,
        getStreamUrl: vi.fn(),
      });

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };

      const firstResult = await streamingHost.resolveCandidatesForTrack(track);
      vi.setSystemTime(new Date(Date.now() + 4 * 60 * 1000));
      const secondResult = await streamingHost.resolveCandidatesForTrack(track);

      expect(secondResult).toEqual(firstResult);
      expect(searchForTrack).toHaveBeenCalledTimes(1);
    });

    it('does not cache failed searches', async () => {
      const mockCandidates: StreamCandidate[] = [
        {
          id: 'candidate-1',
          title: 'Test Track',
          source: { provider: 'youtube', id: 'vid1' },
          failed: false,
        },
      ];

      const searchForTrack = vi
        .fn()
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValue(mockCandidates);

      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack,
        getStreamUrl: vi.fn(),
      });

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };

      const firstResult = await streamingHost.resolveCandidatesForTrack(track);
      const secondResult = await streamingHost.resolveCandidatesForTrack(track);

      expect(firstResult.success).toBe(false);
      expect(secondResult).toEqual({
        success: true,
        candidates: mockCandidates,
      });
      expect(searchForTrack).toHaveBeenCalledTimes(2);
    });
  });

  describe('resolveStreamForCandidate', () => {
    it('returns undefined when no streaming provider available', async () => {
      const candidate: StreamCandidate = {
        id: 'candidate-1',
        title: 'Test Track',
        source: { provider: 'youtube', id: 'vid1' },
        failed: false,
      };

      const result = await streamingHost.resolveStreamForCandidate(candidate);

      expect(result).toBeUndefined();
    });

    it('returns candidate unchanged when already marked as failed', async () => {
      const provider: StreamingProvider = {
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: vi.fn(),
        getStreamUrl: vi.fn(),
      };

      providersHost.register(provider);

      const candidate: StreamCandidate = {
        id: 'candidate-1',
        title: 'Test Track',
        source: { provider: 'youtube', id: 'vid1' },
        failed: true,
      };

      const result = await streamingHost.resolveStreamForCandidate(candidate);

      expect(result).toBe(candidate);
      expect(provider.getStreamUrl).not.toHaveBeenCalled();
    });

    it('returns candidate unchanged when stream is already resolved and not expired', async () => {
      const provider: StreamingProvider = {
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: vi.fn(),
        getStreamUrl: vi.fn(),
      };

      providersHost.register(provider);

      const candidate: StreamCandidate = {
        id: 'candidate-1',
        title: 'Test Track',
        source: { provider: 'youtube', id: 'vid1' },
        failed: false,
        stream: {
          url: 'https://example.com/stream.mp3',
          protocol: 'https',
          source: { provider: 'youtube', id: 'vid1' },
        },
        lastResolvedAtIso: new Date().toISOString(),
      };

      const result = await streamingHost.resolveStreamForCandidate(candidate);

      expect(result).toBe(candidate);
      expect(provider.getStreamUrl).not.toHaveBeenCalled();
    });

    it('resolves stream successfully', async () => {
      const mockStream = {
        url: 'https://example.com/stream.mp3',
        protocol: 'https' as const,
        source: { provider: 'youtube', id: 'vid1' },
      };

      const getStreamUrl = vi.fn().mockResolvedValue(mockStream);

      const provider: StreamingProvider = {
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: vi.fn(),
        getStreamUrl,
      };

      providersHost.register(provider);

      const candidate: StreamCandidate = {
        id: 'candidate-1',
        title: 'Test Track',
        source: { provider: 'youtube', id: 'vid1' },
        failed: false,
      };

      const result = await streamingHost.resolveStreamForCandidate(candidate);

      expect(getStreamUrl).toHaveBeenCalledWith('candidate-1');
      expect(result).toEqual({
        ...candidate,
        stream: mockStream,
        lastResolvedAtIso: '2025-01-01T00:00:00.000Z',
        failed: false,
      });
    });

    it('rejects a truncated HLS preview stream before playback', async () => {
      const getStreamUrl = vi.fn().mockResolvedValue({
        url: 'https://cf-hls-media.sndcdn.com/playlist/snippet.m3u8',
        protocol: 'hls',
        mimeType: 'audio/mpeg',
        bitrateKbps: 64,
        durationMs: 252_000,
        source: { provider: 'soundcloud-stream', id: 'sc-1' },
      });
      providersHost.register({
        id: 'soundcloud-stream',
        kind: 'streaming',
        name: 'SoundCloud',
        searchForTrack: vi.fn(),
        getStreamUrl,
      });
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        text: async () =>
          [
            '#EXTM3U',
            '#EXTINF:6.0,',
            'segment-1.ts',
            '#EXTINF:6.0,',
            'segment-2.ts',
            '#EXTINF:6.0,',
            'segment-3.ts',
            '#EXTINF:6.0,',
            'segment-4.ts',
            '#EXTINF:5.0,',
            'segment-5.ts',
          ].join('\n'),
      });
      vi.stubGlobal('fetch', fetchMock);

      const result = await streamingHost.resolveStreamForCandidate({
        id: 'sc-1',
        title: 'Let Me Put My Love Into You',
        durationMs: 255_000,
        failed: false,
        source: { provider: 'soundcloud-stream', id: 'sc-1' },
      });

      expect(result?.failed).toBe(true);
      expect(result?.stream).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0][0])).toContain('/stream/');
    });

    it('accepts an HLS stream whose manifest matches the track duration', async () => {
      const fullPlaylist = Array.from(
        { length: 42 },
        (_, index) => `#EXTINF:6.0,\nsegment-${index}.ts`,
      ).join('\n');
      const getStreamUrl = vi.fn().mockResolvedValue({
        url: 'https://cf-hls-media.sndcdn.com/playlist/full.m3u8',
        protocol: 'hls',
        mimeType: 'audio/mpeg',
        bitrateKbps: 64,
        durationMs: 252_000,
        source: { provider: 'soundcloud-stream', id: 'sc-2' },
      });
      providersHost.register({
        id: 'soundcloud-stream',
        kind: 'streaming',
        name: 'SoundCloud',
        searchForTrack: vi.fn(),
        getStreamUrl,
      });
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          text: async () => `#EXTM3U\n${fullPlaylist}`,
        }),
      );

      const result = await streamingHost.resolveStreamForCandidate({
        id: 'sc-2',
        title: 'Let Me Put My Love Into You',
        durationMs: 255_000,
        failed: false,
        source: { provider: 'soundcloud-stream', id: 'sc-2' },
      });

      expect(result?.failed).toBe(false);
      expect(result?.stream?.protocol).toBe('hls');
    });

    it('deduplicates concurrent resolutions for the same candidate', async () => {
      const mockStream: Stream = {
        url: 'https://example.com/stream.mp3',
        protocol: 'https',
        source: { provider: 'youtube', id: 'vid1' },
      };

      let resolveStream: ((stream: Stream) => void) | undefined;
      const getStreamUrl = vi.fn(
        () =>
          new Promise<Stream>((resolve) => {
            resolveStream = resolve;
          }),
      );

      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: vi.fn(),
        getStreamUrl,
      });

      const candidate: StreamCandidate = {
        id: 'candidate-1',
        title: 'Test Track',
        source: { provider: 'youtube', id: 'vid1' },
        failed: false,
      };

      const first = streamingHost.resolveStreamForCandidate(candidate);
      const second = streamingHost.resolveStreamForCandidate(candidate);

      expect(getStreamUrl).toHaveBeenCalledTimes(1);
      resolveStream?.(mockStream);

      const [firstResult, secondResult] = await Promise.all([first, second]);

      expect(firstResult?.stream).toEqual(mockStream);
      expect(secondResult).toEqual(firstResult);
      expect(getStreamUrl).toHaveBeenCalledTimes(1);
    });

    it('prefers getStreamUrlV2 over getStreamUrl when available', async () => {
      const mockStream = {
        url: 'https://example.com/stream.mp3',
        protocol: 'https' as const,
        source: { provider: 'test', id: 'vid1' },
      };

      const getStreamUrl = vi.fn();
      const getStreamUrlV2 = vi.fn().mockResolvedValue(mockStream);

      const provider: StreamingProvider = {
        id: 'test',
        kind: 'streaming',
        name: 'Test',
        searchForTrack: vi.fn(),
        getStreamUrl,
        getStreamUrlV2,
      };

      providersHost.register(provider);

      const candidate: StreamCandidate = {
        id: 'candidate-1',
        title: 'Test Track',
        source: { provider: 'test', id: 'vid1' },
        failed: false,
      };

      const result = await streamingHost.resolveStreamForCandidate(candidate);

      expect(getStreamUrlV2).toHaveBeenCalledWith(candidate);
      expect(getStreamUrl).not.toHaveBeenCalled();
      expect(result!.stream).toEqual(mockStream);
    });

    it('retries on failure and returns failed candidate after max retries', async () => {
      const getStreamUrl = vi
        .fn()
        .mockRejectedValue(new Error('Stream unavailable'));

      const provider: StreamingProvider = {
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: vi.fn(),
        getStreamUrl,
      };

      providersHost.register(provider);

      const candidate: StreamCandidate = {
        id: 'candidate-1',
        title: 'Test Track',
        source: { provider: 'youtube', id: 'vid1' },
        failed: false,
      };

      const result = await streamingHost.resolveStreamForCandidate(candidate);

      expect(getStreamUrl).toHaveBeenCalledTimes(3);
      expect(result).toEqual({
        ...candidate,
        failed: true,
        stream: undefined,
      });
    });

    it('marks a challenge failure without changing generic failure shape', async () => {
      const getStreamUrl = vi
        .fn()
        .mockRejectedValue(
          new ChallengeRequiredError('Monochrome playback check was cancelled'),
        );
      providersHost.register({
        id: 'sonarium-monochrome',
        kind: 'streaming',
        name: 'Monochrome',
        searchForTrack: vi.fn(),
        getStreamUrl,
      });
      const candidate: StreamCandidate = {
        id: 'challenge-1',
        title: 'Test Track',
        source: { provider: 'sonarium-monochrome', id: 'challenge-1' },
        failed: false,
      };

      const result = await streamingHost.resolveStreamForCandidate(candidate);

      expect(getStreamUrl).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        ...candidate,
        failed: true,
        stream: undefined,
        failureReason: 'challenge',
      });
    });

    it('marks a rate-limited failure as recoverable without retrying it in JS', async () => {
      const getStreamUrl = vi
        .fn()
        .mockRejectedValue(
          new Error('Monochrome source picker rate limited (429)'),
        );
      providersHost.register({
        id: 'sonarium-monochrome',
        kind: 'streaming',
        name: 'Monochrome',
        searchForTrack: vi.fn(),
        getStreamUrl,
      });
      const candidate: StreamCandidate = {
        id: 'rate-1',
        title: 'Test Track',
        source: { provider: 'sonarium-monochrome', id: 'rate-1' },
        failed: false,
      };

      const result = await streamingHost.resolveStreamForCandidate(candidate);

      expect(getStreamUrl).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        ...candidate,
        failed: true,
        stream: undefined,
        failureReason: 'rate-limited',
      });
    });

    it('re-resolves expired stream', async () => {
      const oldStream = {
        url: 'https://example.com/old-stream.mp3',
        protocol: 'https' as const,
        source: { provider: 'youtube', id: 'vid1' },
      };

      const newStream = {
        url: 'https://example.com/new-stream.mp3',
        protocol: 'https' as const,
        source: { provider: 'youtube', id: 'vid1' },
      };

      const getStreamUrl = vi.fn().mockResolvedValue(newStream);

      const provider: StreamingProvider = {
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: vi.fn(),
        getStreamUrl,
      };

      providersHost.register(provider);

      const twoHoursAgo = new Date(Date.now() - 2 * 3600000).toISOString();

      const candidate: StreamCandidate = {
        id: 'candidate-1',
        title: 'Test Track',
        source: { provider: 'youtube', id: 'vid1' },
        failed: false,
        stream: oldStream,
        lastResolvedAtIso: twoHoursAgo,
      };

      const result = await streamingHost.resolveStreamForCandidate(candidate);

      expect(getStreamUrl).toHaveBeenCalledWith('candidate-1');
      expect(result!.stream).toEqual(newStream);
    });

    it('does not reuse a fresh candidate whose stream url is blank', async () => {
      const freshStream = {
        url: 'https://example.com/fresh.mp3',
        protocol: 'https' as const,
        source: { provider: 'youtube', id: 'vid1' },
      };
      const getStreamUrl = vi.fn().mockResolvedValue(freshStream);
      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: vi.fn(),
        getStreamUrl,
      });

      const candidate: StreamCandidate = {
        id: 'candidate-1',
        title: 'Test Track',
        source: { provider: 'youtube', id: 'vid1' },
        failed: false,
        stream: {
          url: '   ',
          protocol: 'https',
          source: { provider: 'youtube', id: 'vid1' },
        },
        lastResolvedAtIso: new Date().toISOString(),
      };

      const result = await streamingHost.resolveStreamForCandidate(candidate);

      expect(getStreamUrl).toHaveBeenCalledTimes(1);
      expect(result?.stream).toEqual(freshStream);
      expect(result?.failed).toBe(false);
    });

    it('fails a candidate once when the provider returns a blank stream url', async () => {
      const getStreamUrl = vi.fn().mockResolvedValue({
        url: '   ',
        protocol: 'https' as const,
        source: { provider: 'youtube', id: 'vid1' },
      });
      providersHost.register({
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: vi.fn(),
        getStreamUrl,
      });

      const candidate: StreamCandidate = {
        id: 'candidate-1',
        title: 'Test Track',
        source: { provider: 'youtube', id: 'vid1' },
        failed: false,
      };

      const result = await streamingHost.resolveStreamForCandidate(candidate);

      expect(getStreamUrl).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        ...candidate,
        failed: true,
        stream: undefined,
      });
    });
  });

  describe('isStreamExpired', () => {
    it('flags googlevideo URLs whose expire= query param is past or within 60s', () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const expiringSoon: StreamCandidate = {
        id: 'vid-soon',
        title: 'Soon Expired',
        source: { provider: 'youtube', id: 'vid-soon' },
        failed: false,
        lastResolvedAtIso: new Date().toISOString(),
        stream: {
          url: `https://rr1---sn.googlevideo.com/videoplayback?expire=${nowSec + 30}&itag=140`,
          protocol: 'https',
          source: { provider: 'youtube', id: 'vid-soon' },
        },
      };
      const stillFresh: StreamCandidate = {
        ...expiringSoon,
        id: 'vid-fresh',
        stream: {
          url: `https://rr1---sn.googlevideo.com/videoplayback?expire=${nowSec + 3600}&itag=140`,
          protocol: 'https',
          source: { provider: 'youtube', id: 'vid-fresh' },
        },
      };

      expect(isStreamExpired(expiringSoon)).toBe(true);
      expect(isStreamExpired(stillFresh)).toBe(false);
    });
  });

  describe('resolveAllProviderCandidates', () => {
    it('prefers studio recordings across providers over live and remix candidates', async () => {
      providersHost.register({
        id: 'provider-a',
        kind: 'streaming',
        name: 'Provider A',
        searchForTrack: vi.fn().mockResolvedValue([
          {
            id: 'live',
            title: 'Test Track (Live)',
            source: { provider: 'provider-a', id: 'live' },
            failed: false,
          },
          {
            id: 'studio',
            title: 'Test Track',
            source: { provider: 'provider-a', id: 'studio' },
            failed: false,
          },
        ]),
        getStreamUrl: vi.fn(),
      });
      providersHost.register({
        id: 'provider-b',
        kind: 'streaming',
        name: 'Provider B',
        searchForTrack: vi.fn().mockResolvedValue([
          {
            id: 'remix',
            title: 'Test Track (Remix)',
            source: { provider: 'provider-b', id: 'remix' },
            failed: false,
          },
        ]),
        getStreamUrl: vi.fn(),
      });

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };

      const candidates = await resolveAllProviderCandidates(track);
      expect(candidates.map((candidate) => candidate.id)).toEqual(['studio']);
    });

    it('keeps a live candidate when no studio version is available', async () => {
      providersHost.register({
        id: 'provider-live',
        kind: 'streaming',
        name: 'Provider Live',
        searchForTrack: vi.fn().mockResolvedValue([
          {
            id: 'live-only',
            title: 'Test Track (Live)',
            source: { provider: 'provider-live', id: 'live-only' },
            failed: false,
          },
        ]),
        getStreamUrl: vi.fn(),
      });

      const track: Track = {
        title: 'Test Track',
        artists: [{ name: 'Test Artist', roles: [] }],
        source: { provider: 'test', id: 'track-1' },
      };

      const candidates = await resolveAllProviderCandidates(track);
      expect(candidates.map((candidate) => candidate.id)).toEqual([
        'live-only',
      ]);
    });

    it('returns candidates from fast providers even when another provider hangs', async () => {
      vi.useRealTimers();
      const fastCandidate: StreamCandidate = {
        id: 'fast-1',
        title: 'Fast Track',
        source: { provider: 'youtube', id: 'fast-1' },
        failed: false,
      };
      const fastProvider: StreamingProvider = {
        id: 'youtube',
        kind: 'streaming',
        name: 'YouTube',
        searchForTrack: vi.fn().mockResolvedValue([fastCandidate]),
        getStreamUrl: vi.fn(),
      };
      const hungProvider: StreamingProvider = {
        id: 'hung',
        kind: 'streaming',
        name: 'Hung Provider',
        searchForTrack: vi.fn().mockImplementation(() => new Promise(() => {})),
        getStreamUrl: vi.fn(),
      };

      providersHost.register(fastProvider);
      providersHost.register(hungProvider);

      const track: Track = {
        title: 'Sweet Dreams',
        artists: [{ name: 'Eurythmics', roles: [] }],
        source: { provider: 'spotify', id: 'sd-1' },
      };

      const candidates = await resolveAllProviderCandidates(track, 50);
      expect(candidates).toEqual([fastCandidate]);
    });
  });
});
