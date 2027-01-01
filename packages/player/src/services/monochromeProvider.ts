import type { StreamCandidate } from '@nuclearplayer/model';
import type { StreamingProvider } from '@nuclearplayer/plugin-sdk';

import { errorMessage } from '../utils/errorMessage';
import { monochromeHost, type MonochromeStreamInfo } from './monochromeHost';
import { providersHost } from './providersHost';
import {
  beginProviderInteraction,
  ChallengeRequiredError,
  endProviderInteraction,
  NonRetryableStreamError,
  RetryableStreamError,
} from './streamingHost';

export const MONOCHROME_PROVIDER_ID = 'sonarium-monochrome';

const normalize = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(feat|featuring|ft)\.?\s+.*$/i, '')
    .replace(/[([{].*?[)\]}]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const VERSION_WORDS =
  /\b(remix|re ?mix|remixed|cover|live|karaoke|instrumental|acoustic|demo|edit|sped up|speed up|slowed|nightcore|8d|reverb|bass boost|mashup|medley|reaction|tutorial|lesson|piano|orchestral|8 bit|8bit|ai cover|ai generated|suno|udio)\b/i;

const tokenOverlap = (wanted: string, candidate: string): number => {
  const wantedTokens = new Set(wanted.split(' ').filter(Boolean));
  const candidateTokens = new Set(candidate.split(' ').filter(Boolean));
  if (wantedTokens.size === 0) {
    return 0;
  }
  let hits = 0;
  for (const token of wantedTokens) {
    if (candidateTokens.has(token)) {
      hits += 1;
    }
  }
  return hits / wantedTokens.size;
};

type RankableResult = {
  title: string;
  channel: string | null;
  duration: number | null;
};

const scoreResult = (
  result: RankableResult,
  artist: string,
  title: string,
  durationMs?: number,
): number => {
  const wantedTitle = normalize(title);
  const wantedArtist = normalize(artist);
  const resultTitle = normalize(result.title);
  const resultChannel = normalize(result.channel ?? '');

  let score = 0;
  if (wantedTitle && resultTitle === wantedTitle) {
    score += 120;
  } else if (wantedTitle && resultTitle.includes(wantedTitle)) {
    score += 80;
  } else if (wantedTitle && wantedTitle.includes(resultTitle)) {
    score += 70;
  } else {
    score += Math.round(tokenOverlap(wantedTitle, resultTitle) * 55);
  }

  if (wantedArtist && resultChannel) {
    if (resultChannel === wantedArtist) {
      score += 55;
    } else if (
      resultChannel.includes(wantedArtist) ||
      wantedArtist.includes(resultChannel)
    ) {
      score += 45;
    } else {
      // Wrong channel is not always fatal (labels, Vevo, topic channels),
      // but an exact-title result from another artist is usually a cover.
      score -= 20;
    }
  }

  const wantedDurationMs = durationMs ?? 0;
  const resultDurationMs =
    result.duration === null ? 0 : Math.round(result.duration * 1000);
  if (wantedDurationMs > 0 && resultDurationMs > 0) {
    const delta = Math.abs(wantedDurationMs - resultDurationMs);
    if (delta <= 2_000) {
      score += 40;
    } else if (delta <= 5_000) {
      score += 25;
    } else if (delta <= 10_000) {
      score += 10;
    } else if (delta > 60_000) {
      score -= 60;
    } else if (delta > 25_000) {
      score -= 30;
    }
  }

  const wantedHasVersion = VERSION_WORDS.test(title);
  const resultHasVersion = VERSION_WORDS.test(result.title);
  if (resultHasVersion && !wantedHasVersion) {
    score -= 45;
  } else if (wantedHasVersion && !resultHasVersion) {
    score -= 25;
  }

  return score;
};

const rankResults = (
  results: Awaited<ReturnType<typeof monochromeHost.search>>,
  artist: string,
  title: string,
  durationMs?: number,
) => {
  const seen = new Set<string>();
  const ranked = results
    .filter((result) => {
      const key = [
        normalize(result.title),
        Math.round(result.duration ?? 0),
        normalize(result.channel ?? ''),
      ].join('|');
      if (seen.has(key) || seen.has(result.id)) {
        return false;
      }
      seen.add(key);
      seen.add(result.id);
      return true;
    })
    .map((result) => ({
      result,
      score: scoreResult(result, artist, title, durationMs),
    }))
    .sort((a, b) => b.score - a.score);

  // Keep strong matches only; a single weak match is still better than
  // failing outright when the catalogue has nothing closer.
  const cutoff = Math.max(0, (ranked[0]?.score ?? 0) - 45);
  const strong = ranked.filter((entry) => entry.score >= cutoff);
  return strong.length > 0 ? strong : ranked.slice(0, 1);
};

// Stream resolutions can be retried by the streaming host. Coalesce calls for
// the same track and remember recent failures so a slow/hung Cloudflare check
// cannot spawn a new challenge for every retry.
const streamRequests = new Map<string, Promise<MonochromeStreamInfo>>();

const resolveStreamOnce = (trackId: string): Promise<MonochromeStreamInfo> => {
  const pending = streamRequests.get(trackId);
  if (pending) {
    return pending;
  }

  // Coalesce concurrent lookups but do not cache failures: the retry policy
  // sleeps before retrying, and a failure memo shorter than that sleep would
  // reject the retry without ever talking to the provider again.
  beginProviderInteraction(MONOCHROME_PROVIDER_ID);
  let request: Promise<MonochromeStreamInfo>;
  try {
    request = monochromeHost.getStream(trackId);
  } catch (error) {
    endProviderInteraction(MONOCHROME_PROVIDER_ID);
    throw error;
  }
  streamRequests.set(trackId, request);
  const clear = () => {
    endProviderInteraction(MONOCHROME_PROVIDER_ID);
    if (streamRequests.get(trackId) === request) {
      streamRequests.delete(trackId);
    }
  };
  void request.then(clear, clear);
  return request;
};

const searchRequests = new Map<
  string,
  Promise<Awaited<ReturnType<typeof monochromeHost.search>>>
>();
const searchFailures = new Map<string, { error: unknown; expiresAt: number }>();
const SEARCH_FAILURE_TTL_MS = 20_000;

export const clearMonochromeProviderCaches = (): void => {
  streamRequests.clear();
  searchRequests.clear();
  searchFailures.clear();
};

const searchOnce = async (
  query: string,
): Promise<Awaited<ReturnType<typeof monochromeHost.search>>> => {
  const key = query.trim().toLowerCase();
  const failure = searchFailures.get(key);
  if (failure && failure.expiresAt > Date.now()) {
    throw failure.error;
  }
  const pending = searchRequests.get(key);
  if (pending) {
    return pending;
  }
  const request = monochromeHost
    .search(query, 12)
    .then((results) => {
      searchFailures.delete(key);
      return results;
    })
    .catch((error) => {
      searchFailures.set(key, {
        error,
        expiresAt: Date.now() + SEARCH_FAILURE_TTL_MS,
      });
      throw error;
    });
  searchRequests.set(key, request);
  const clear = () => {
    if (searchRequests.get(key) === request) {
      searchRequests.delete(key);
    }
  };
  void request.then(clear, clear);
  return request;
};

const searchMonochrome = async (
  query: string,
  artist: string,
  title: string,
  durationMs?: number,
): Promise<StreamCandidate[]> => {
  if (!query) {
    return [];
  }
  const results = await searchOnce(query);
  return rankResults(results, artist, title, durationMs).map(({ result }) => ({
    id: result.id,
    title: result.title,
    durationMs:
      result.duration === null ? undefined : Math.round(result.duration * 1000),
    thumbnail: result.thumbnail ?? undefined,
    failed: false,
    source: { provider: MONOCHROME_PROVIDER_ID, id: result.id },
  }));
};

export const reportMonochromeCandidate = async (
  candidate: Pick<StreamCandidate, 'id' | 'source' | 'stream'>,
  ok = false,
): Promise<boolean> => {
  if (candidate.source?.provider !== MONOCHROME_PROVIDER_ID) {
    return false;
  }
  const source = candidate.stream?.providerSource?.trim();
  if (!source) {
    return false;
  }
  const result = await monochromeHost.report(candidate.id, source, ok);
  if (
    result !== null &&
    typeof result === 'object' &&
    'ok' in result &&
    (result as { ok?: unknown }).ok === false
  ) {
    return false;
  }
  return true;
};

export const registerBuiltInMonochromeProvider = (): void => {
  if (providersHost.get(MONOCHROME_PROVIDER_ID, 'streaming')) {
    return;
  }

  const provider: StreamingProvider = {
    id: MONOCHROME_PROVIDER_ID,
    kind: 'streaming',
    name: 'Monochrome',
    searchForTrackV2: async (track) => {
      const artist = track.artists
        .map((entry) => entry.name)
        .filter(Boolean)
        .join(' ');
      const title = track.title;
      const query = [artist, title].filter(Boolean).join(' ').trim();
      return searchMonochrome(query, artist, title, track.durationMs);
    },
    searchForTrack: async (artist: string, title: string) => {
      const query = [artist, title].filter(Boolean).join(' ').trim();
      return searchMonochrome(query, artist, title);
    },
    getStreamUrl: async (candidateId: string) => {
      let info: MonochromeStreamInfo;
      try {
        info = await resolveStreamOnce(candidateId);
      } catch (error) {
        const message = errorMessage(error);
        // The Cloudflare check outcome is user-facing state, not a provider
        // failure. Never retry it and never switch the track to another
        // provider because the user cancelled, timed out, or closed it.
        if (/playback check/i.test(message)) {
          throw new ChallengeRequiredError(message);
        }
        // A strict-offline refusal is not transient; retrying only stalls
        // playback. Only real network/rate-limit/5xx failures retry.
        const rateLimited = /rate.?limit|429|too many requests/i.test(message);
        const retryable =
          /timeout|timed out|failed to connect|enetunreach|\b5\d\d\b/i.test(
            message,
          ) || rateLimited;
        if (retryable && !/strict offline/i.test(message)) {
          // Native picker already did bounded Retry-After-aware retries for
          // 429s, so do not hammer the endpoint again from JS.
          throw new RetryableStreamError(message, 8_000, rateLimited ? 1 : 2);
        }
        throw new NonRetryableStreamError(message);
      }
      const container = info.container ?? 'flac';
      const mimeType =
        container === 'flac'
          ? 'audio/flac'
          : container === 'mp3'
            ? 'audio/mpeg'
            : container === 'webm'
              ? 'audio/webm'
              : container === 'ogg'
                ? 'audio/ogg'
                : 'audio/mp4';
      return {
        url: info.stream_url,
        protocol: 'https',
        mimeType,
        container,
        codec: info.codec ?? undefined,
        durationMs:
          info.duration === null ? undefined : Math.round(info.duration * 1000),
        bitrateKbps: info.bitrate ?? undefined,
        bitDepth: info.bit_depth ?? undefined,
        sampleRateHz: info.sample_rate ?? undefined,
        source: { provider: MONOCHROME_PROVIDER_ID, id: candidateId },
        providerSource: info.source ?? undefined,
      };
    },
  };

  providersHost.register(provider);
};
