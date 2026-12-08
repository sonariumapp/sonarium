import type { StreamCandidate, Track } from '@nuclearplayer/model';

import { isStreamExpired, streamingHost } from '../streamingHost';

export const candidatesForTrack = async (
  track: Track,
  providerId?: string,
): Promise<StreamCandidate[] | undefined> => {
  // A forced provider (stream recovery fallback) must not reuse the dead
  // candidates that came from the provider that just failed.
  const cached = providerId ? undefined : track.streamCandidates;
  if (cached?.length && !cached.some(isStreamExpired)) {
    return cached;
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
