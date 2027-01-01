import type { StreamCandidate, Track } from '@nuclearplayer/model';

import {
  getActiveStreamingProvider,
  isStreamExpired,
  streamingHost,
} from '../streamingHost';

const isLocalStreamUrl = (url: string | undefined): boolean => {
  if (!url) {
    return false;
  }
  return (
    /^(blob:|data:|file:|tauri:|asset:)/.test(url) ||
    /^http:\/\/(127\.0\.0\.1|localhost)(?::|\/)/.test(url)
  );
};

export const candidateMatchesProvider = (
  candidate: StreamCandidate,
  providerId: string | undefined,
): boolean => {
  if (!providerId) {
    return true;
  }
  if (isLocalStreamUrl(candidate.stream?.url)) {
    return true;
  }
  const source = candidate.source?.provider;
  if (!source) {
    return true;
  }
  if (source === 'local' || source === 'offline') {
    return true;
  }
  return source === providerId;
};

export const candidatesForTrack = async (
  track: Track,
  providerId?: string,
): Promise<StreamCandidate[] | undefined> => {
  // A forced provider (stream recovery fallback) must not reuse the dead
  // candidates that came from the provider that just failed.
  const activeProviderId = providerId ?? getActiveStreamingProvider()?.id;
  const cached = providerId ? undefined : track.streamCandidates;
  const matching = cached?.filter(
    (candidate) =>
      !isStreamExpired(candidate) &&
      candidateMatchesProvider(candidate, activeProviderId),
  );
  if (matching?.length) {
    return matching;
  }

  const result = await streamingHost.resolveCandidatesForTrack(
    track,
    providerId,
  );

  if (!result.success) {
    return undefined;
  }

  return result.candidates;
};
