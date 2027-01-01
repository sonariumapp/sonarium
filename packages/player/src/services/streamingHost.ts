import type { StreamCandidate, Track } from '@nuclearplayer/model';
import type {
  StreamingHost,
  StreamingProvider,
  StreamResolutionResult,
} from '@nuclearplayer/plugin-sdk';

import { getSetting, useSettingsStore } from '../stores/settingsStore';
import { errorMessage } from '../utils/errorMessage';
import { isBrowserOffline } from './connectivity';
import { Logger } from './logger';
import {
  isStrictOfflineEnabled,
  isStrictOfflineError,
  StrictOfflineError,
} from './privacyGuard';
import { providersHost } from './providersHost';
import { isUnwantedVersionCandidate } from './streamResolution/candidateMatch';
import { isTruncatedStream } from './streamResolution/streamProbe';

const CANDIDATES_CACHE_TTL_MS = 5 * 60 * 1000;
const CANDIDATES_CACHE_MAX_ENTRIES = 64;
const RETRY_JITTER_MAX_MS = 250;

type CandidateCacheEntry = {
  result: StreamResolutionResult;
  expiresAt: number;
};

const candidateCache = new Map<string, CandidateCacheEntry>();
const pendingCandidateRequests = new Map<
  string,
  Promise<StreamResolutionResult>
>();
const pendingStreamRequests = new Map<
  string,
  Promise<ResolvedStreamCandidate | undefined>
>();
const pendingProviderInteractions = new Map<string, number>();

// SoundCloud serves 30 s previews for many uploads. Playing one for a normal
// album track sounds like an unrelated clip (or an ad) before the real song.
const isPreviewCandidate = (
  track: Track,
  candidate: StreamCandidate,
): boolean =>
  Boolean(
    track.durationMs &&
    track.durationMs >= 90_000 &&
    candidate.durationMs &&
    candidate.durationMs < 60_000,
  );

const pruneCandidateCache = (): void => {
  if (candidateCache.size <= CANDIDATES_CACHE_MAX_ENTRIES) {
    return;
  }

  const now = Date.now();
  for (const [key, entry] of candidateCache) {
    if (entry.expiresAt <= now) {
      candidateCache.delete(key);
    }
  }

  while (candidateCache.size > CANDIDATES_CACHE_MAX_ENTRIES) {
    const oldestKey = candidateCache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    candidateCache.delete(oldestKey);
  }
};

export const clearStreamingHostCaches = (): void => {
  candidateCache.clear();
  pendingCandidateRequests.clear();
  pendingStreamRequests.clear();
  pendingProviderInteractions.clear();
};

// Providers that own an interactive flow (Monochrome's Cloudflare check)
// report when a lookup is waiting on it. Stream resolution uses this to avoid
// racing the user-facing challenge with provider failover.
export const beginProviderInteraction = (providerId: string): void => {
  pendingProviderInteractions.set(
    providerId,
    (pendingProviderInteractions.get(providerId) ?? 0) + 1,
  );
};

export const endProviderInteraction = (providerId: string): void => {
  const next = (pendingProviderInteractions.get(providerId) ?? 0) - 1;
  if (next > 0) {
    pendingProviderInteractions.set(providerId, next);
  } else {
    pendingProviderInteractions.delete(providerId);
  }
};

export const isProviderInteractionPending = (
  providerId: string | undefined,
): boolean =>
  Boolean(providerId && (pendingProviderInteractions.get(providerId) ?? 0) > 0);

const normalizeCachePart = (value: string | undefined): string =>
  (value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const candidatesCacheKey = (providerId: string, track: Track): string =>
  [
    providerId,
    normalizeCachePart(track.artists[0]?.name),
    normalizeCachePart(track.title),
    normalizeCachePart(track.album?.title),
    track.durationMs === undefined ? '' : String(track.durationMs),
  ].join('|');

const coalesce = <T>(
  inFlight: Map<string, Promise<T>>,
  key: string,
  task: () => Promise<T>,
): Promise<T> => {
  const existing = inFlight.get(key);
  if (existing) {
    return existing;
  }

  const promise = (async () => await task())();
  inFlight.set(key, promise);
  // Only clear our own entry; a cache reset can allow a newer request for the
  // same key to be registered before this one settles.
  const clear = () => {
    if (inFlight.get(key) === promise) {
      inFlight.delete(key);
    }
  };
  void promise.then(clear, clear);
  return promise;
};

export const getActiveStreamingProvider = (): StreamingProvider | undefined =>
  providersHost.get<StreamingProvider>(
    providersHost.getActive('streaming'),
    'streaming',
  );

export const hasActiveStreamingProvider = (): boolean =>
  Boolean(getActiveStreamingProvider());

export const isStreamExpired = (candidate: StreamCandidate): boolean => {
  const url = candidate.stream?.url;
  if (url) {
    const match = /[?&]expire=(\d+)/.exec(url);
    if (match) {
      const expireMs = Number.parseInt(match[1], 10) * 1000;
      if (Number.isFinite(expireMs) && Date.now() >= expireMs - 60_000) {
        return true;
      }
    }
  }

  if (!candidate.lastResolvedAtIso) {
    return false;
  }

  const expiryMs =
    (getSetting('core.playback.streamExpiryMs') as number) ??
    (getSetting('playback.streamExpiryMs') as number) ??
    30 * 60 * 1000;
  const resolvedAt = new Date(candidate.lastResolvedAtIso).getTime();
  if (!Number.isFinite(resolvedAt)) {
    return true;
  }

  return Date.now() - resolvedAt > expiryMs;
};

export const hasFreshStream = (candidate: StreamCandidate): boolean =>
  Boolean(candidate.stream?.url?.trim()) &&
  Boolean(candidate.lastResolvedAtIso) &&
  !isStreamExpired(candidate);

export class NonRetryableStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableStreamError';
  }
}

// A provider blocked behind a user-facing challenge (e.g. Cloudflare Turnstile).
// This is not a reason to silently switch the track to another provider.
export class ChallengeRequiredError extends NonRetryableStreamError {
  constructor(message: string) {
    super(message);
    this.name = 'ChallengeRequiredError';
  }
}

export type StreamFailureReason = 'challenge' | 'rate-limited';

export type ResolvedStreamCandidate = StreamCandidate & {
  failureReason?: StreamFailureReason;
};

const isRateLimitError = (error: unknown): boolean => {
  const message = errorMessage(error);
  return /rate.?limit|429|too many requests/i.test(message);
};

export class RetryableStreamError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs = 2_000,
    readonly maxAttempts = 2,
  ) {
    super(message);
    this.name = 'RetryableStreamError';
  }
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const withRetry = async <T>(
  fn: () => Promise<T>,
  maxAttempts: number,
  baseDelayMs = 500,
): Promise<T> => {
  const total = Math.max(1, maxAttempts);
  let lastError: unknown;
  let retryableFailures = 0;
  for (let attempt = 0; attempt < total; attempt++) {
    if (isStrictOfflineEnabled()) {
      throw new StrictOfflineError('network');
    }
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (error instanceof NonRetryableStreamError) {
        throw error;
      }
      if (isStrictOfflineError(error)) {
        throw error;
      }
      if (error instanceof RetryableStreamError) {
        retryableFailures += 1;
        if (retryableFailures >= error.maxAttempts || attempt === total - 1) {
          throw error;
        }
        await sleep(error.retryAfterMs);
        continue;
      }
      // Rate limits must not be hammered with generic fast retries. Native
      // providers should handle Retry-After; manual retry stays available.
      if (isRateLimitError(error)) {
        throw error;
      }
      if (attempt === total - 1) {
        throw error;
      }
      const jitterMs = Math.floor(Math.random() * RETRY_JITTER_MAX_MS);
      await sleep(baseDelayMs * 2 ** attempt + jitterMs);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('Stream resolution failed');
};

export type SonariumStreamingHost = Omit<
  StreamingHost,
  'resolveStreamForCandidate'
> & {
  resolveCandidatesForTrack(
    track: Track,
    providerId?: string,
  ): Promise<StreamResolutionResult>;
  resolveStreamForCandidate(
    candidate: StreamCandidate,
  ): Promise<ResolvedStreamCandidate | undefined>;
};

export const createStreamingHost = (): SonariumStreamingHost => ({
  resolveCandidatesForTrack: async (track: Track, providerId?: string) => {
    if (isStrictOfflineEnabled()) {
      return {
        success: false,
        error: 'Strict offline mode is enabled',
      };
    }

    if (isBrowserOffline()) {
      return {
        success: false,
        error: 'Device is offline',
      };
    }

    const provider = providerId
      ? providersHost.get<StreamingProvider>(providerId, 'streaming')
      : getActiveStreamingProvider();

    if (!provider) {
      Logger.streaming.warn('No streaming provider available');
      return {
        success: false,
        error: 'No streaming provider available',
      };
    }

    const cacheKey = candidatesCacheKey(provider.id, track);
    const cached = candidateCache.get(cacheKey);
    if (cached) {
      if (cached.expiresAt > Date.now()) {
        return cached.result;
      }
      candidateCache.delete(cacheKey);
    }

    return coalesce(
      pendingCandidateRequests,
      cacheKey,
      async (): Promise<StreamResolutionResult> => {
        try {
          // Temporarily provide both methods to avoid breaking existing providers until we have autoupdate for plugins
          const candidates = provider.searchForTrackV2
            ? await provider.searchForTrackV2(track)
            : await provider.searchForTrack(
                track.artists[0]?.name ?? 'Unknown Artist',
                track.title,
                track.album?.title,
              );

          const normalized = candidates.map((candidate) => ({
            ...candidate,
            source: candidate.source?.provider
              ? candidate.source
              : { provider: provider.id, id: candidate.id },
          }));
          const filtered = normalized.filter(
            (candidate) => !isPreviewCandidate(track, candidate),
          );
          const preferred = filtered.filter(
            (candidate) => !isUnwantedVersionCandidate(track, candidate),
          );

          const result: StreamResolutionResult = {
            success: true,
            candidates: preferred.length > 0 ? preferred : filtered,
          };
          candidateCache.set(cacheKey, {
            result,
            expiresAt: Date.now() + CANDIDATES_CACHE_TTL_MS,
          });
          pruneCandidateCache();
          return result;
        } catch (error) {
          Logger.streaming.error(
            `resolveCandidatesForTrack error: ${errorMessage(error)}`,
          );
          const message = errorMessage(error);
          return {
            success: false,
            error: `Failed to resolve candidates: ${message}`,
          };
        }
      },
    );
  },

  resolveStreamForCandidate: async (candidate: StreamCandidate) => {
    if (candidate.failed) {
      Logger.streaming.warn('Candidate already marked as failed');
      return candidate;
    }

    if (hasFreshStream(candidate)) {
      return candidate;
    }

    if (isStrictOfflineEnabled()) {
      Logger.streaming.warn('Strict offline mode blocked stream resolution');
      return {
        ...candidate,
        failed: true,
        stream: undefined,
      };
    }

    if (isBrowserOffline()) {
      Logger.streaming.warn('Device is offline, skipped stream resolution');
      return {
        ...candidate,
        failed: true,
        stream: undefined,
      };
    }

    const provider =
      (candidate.source?.provider
        ? providersHost.get<StreamingProvider>(
            candidate.source.provider,
            'streaming',
          )
        : undefined) ?? getActiveStreamingProvider();

    if (!provider) {
      Logger.streaming.warn('No provider for stream resolution');
      return undefined;
    }

    const cacheKey = `${provider.id}:${candidate.id}`;

    return coalesce(pendingStreamRequests, cacheKey, async () => {
      const retries =
        (useSettingsStore
          .getState()
          .getValue('playback.streamResolutionRetries') as number) ?? 3;

      try {
        // Temporarily provide both methods to avoid breaking existing providers until we have autoupdate for plugins
        const stream = await withRetry(async () => {
          const resolved = provider.getStreamUrlV2
            ? await provider.getStreamUrlV2(candidate)
            : await provider.getStreamUrl(candidate.id);
          if (!resolved?.url?.trim()) {
            throw new NonRetryableStreamError(
              'Provider returned a stream without a URL',
            );
          }
          return resolved;
        }, retries);

        if (await isTruncatedStream(candidate, stream)) {
          Logger.streaming.warn(
            `Rejected truncated stream for candidate '${candidate.id}'`,
          );
          return {
            ...candidate,
            failed: true,
            stream: undefined,
          };
        }

        return {
          ...candidate,
          stream,
          lastResolvedAtIso: new Date().toISOString(),
          failed: false,
        };
      } catch (error) {
        Logger.streaming.error(`getStreamUrl failed: ${errorMessage(error)}`);
        const failure: ResolvedStreamCandidate = {
          ...candidate,
          failed: true,
          stream: undefined,
        };
        if (error instanceof ChallengeRequiredError) {
          failure.failureReason = 'challenge';
        } else if (isRateLimitError(error)) {
          failure.failureReason = 'rate-limited';
        }
        return failure;
      }
    });
  },
});

export const streamingHost: SonariumStreamingHost = createStreamingHost();

/**
 * Queries ALL installed streaming providers (e.g., YouTube, SoundCloud, Bandcamp, etc.)
 * and returns a deduplicated list of every available stream candidate for the track.
 */
export const resolveAllProviderCandidates = async (
  track: Track,
  timeoutMs = 8_000,
  excludeProviderIds: string[] = [],
  onlyProviderIds?: string[],
): Promise<StreamCandidate[]> => {
  if (isStrictOfflineEnabled() || isBrowserOffline()) {
    return [];
  }

  const excluded = new Set(excludeProviderIds);
  const allowed = onlyProviderIds ? new Set(onlyProviderIds) : null;
  const providers = (
    providersHost.list('streaming') as StreamingProvider[]
  ).filter(
    (provider) =>
      !excluded.has(provider.id) && (!allowed || allowed.has(provider.id)),
  );
  if (providers.length === 0) {
    return [];
  }

  const withTimeout = <T>(
    promise: Promise<T>,
    providerId: string,
  ): Promise<T> => {
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => {
        reject(
          new Error(`Provider ${providerId} timed out after ${timeoutMs}ms`),
        );
      }, timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => {
      if (timerId !== undefined) {
        clearTimeout(timerId);
      }
    });
  };

  const results = await Promise.allSettled(
    providers.map(async (provider) => {
      const searchPromise = provider.searchForTrackV2
        ? provider.searchForTrackV2(track)
        : provider.searchForTrack(
            track.artists[0]?.name ?? 'Unknown Artist',
            track.title,
            track.album?.title,
          );
      const list = await withTimeout(searchPromise, provider.id);
      return list.map((c) => ({
        ...c,
        source: c.source?.provider
          ? c.source
          : { provider: provider.id, id: c.id },
      }));
    }),
  );

  const seen = new Set<string>();
  const filtered: StreamCandidate[] = [];
  const preferred: StreamCandidate[] = [];
  for (const res of results) {
    if (res.status !== 'fulfilled') {
      continue;
    }
    for (const c of res.value) {
      const key = `${c.source?.provider ?? 'default'}:${c.id}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      if (isPreviewCandidate(track, c)) {
        continue;
      }
      filtered.push(c);
      if (!isUnwantedVersionCandidate(track, c)) {
        preferred.push(c);
      }
    }
  }
  return preferred.length > 0 ? preferred : filtered;
};
