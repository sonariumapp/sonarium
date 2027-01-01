import type { QueueItem } from '@nuclearplayer/model';

import { useDownloadStore } from '../../stores/downloadStore';
import { useQueueStore } from '../../stores/queue/queueStore';
import { errorMessage } from '../../utils/errorMessage';
import { isBrowserOffline } from '../connectivity';
import { Logger } from '../logger';
import { isStrictOfflineEnabled } from '../privacyGuard';
import {
  getActiveStreamingProvider,
  hasActiveStreamingProvider,
  isStreamExpired,
  streamingHost,
} from '../streamingHost';
import { candidateMatchesTrack } from './candidateMatch';
import {
  candidateMatchesProvider,
  candidatesForTrack,
} from './candidateSource';

/**
 * Resolve the next queue item(s) in the background. The queue item keeps its
 * status; only the candidate/stream cache is warmed so next and auto-advance
 * do not wait for a full provider round trip.
 *
 * This is the mobile adaptation of upstream player@1.59.0.
 */
const inflight = new Map<string, Promise<void>>();

const hasFreshStream = (
  item: QueueItem,
  providerId = getActiveStreamingProvider()?.id,
): boolean =>
  Boolean(
    item.track.streamCandidates?.some(
      (candidate) =>
        !candidate.failed &&
        candidate.stream?.url?.trim() &&
        !isStreamExpired(candidate) &&
        candidateMatchesProvider(candidate, providerId),
    ),
  );

const prefetchItem = async (item: QueueItem): Promise<void> => {
  if (hasFreshStream(item)) {
    return;
  }
  // Downloaded tracks resolve from disk; prefetching a remote stream would
  // waste data and can overwrite the local URL in the native lookahead.
  if (useDownloadStore.getState().getDownloadedInfo(item.track)) {
    return;
  }
  if (!hasActiveStreamingProvider()) {
    return;
  }

  const candidates = await candidatesForTrack(item.track);
  if (!candidates || candidates.length === 0) {
    return;
  }
  if (!useQueueStore.getState().getItemById(item.id)) {
    return;
  }

  // Do not overwrite a candidate the user selected while the prefetch was in
  // flight. Only write the fetched list when the head is unchanged.
  const latest = useQueueStore.getState().getItemById(item.id);
  if (!latest) {
    return;
  }
  const latestHead = latest.track.streamCandidates?.[0]?.id;
  const snapshotHead = item.track.streamCandidates?.[0]?.id;
  if (latestHead !== snapshotHead || hasFreshStream(latest)) {
    return;
  }

  useQueueStore.getState().updateItemState(item.id, {
    track: { ...latest.track, streamCandidates: candidates },
  });

  for (const candidate of candidates) {
    if (candidate.failed || !candidateMatchesTrack(item.track, candidate)) {
      continue;
    }
    const resolved = await streamingHost.resolveStreamForCandidate(candidate);
    if (resolved && !resolved.failed && resolved.stream?.url?.trim()) {
      useQueueStore.getState().updateCandidate(item.id, resolved);
      return;
    }
    // A prefetch is best-effort. Leave failed candidates in place so a
    // transient network blip does not erase a good source before the track
    // is actually reached.
  }
};

export const prefetchUpcomingStreams = async (count = 1): Promise<void> => {
  if (
    typeof document !== 'undefined' &&
    document.visibilityState !== 'visible'
  ) {
    return;
  }
  if (isStrictOfflineEnabled() || isBrowserOffline()) {
    return;
  }
  // Performance/power-save mode: avoid background resolve/network work.
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (
      root.dataset.performance === 'true' ||
      root.getAttribute('data-power-save') === 'true'
    ) {
      return;
    }
  }

  const connection =
    typeof navigator !== 'undefined'
      ? (
          navigator as Navigator & {
            connection?: { saveData?: boolean; effectiveType?: string };
          }
        ).connection
      : undefined;
  if (connection?.saveData === true) {
    return;
  }
  const effectiveType = connection?.effectiveType;
  if (effectiveType === '2g' || effectiveType === 'slow-2g') {
    return;
  }

  const safeCount = Math.min(count, 1);

  const { items, currentIndex } = useQueueStore.getState();
  const upcoming = items.slice(currentIndex + 1, currentIndex + 1 + safeCount);
  await Promise.allSettled(
    upcoming.map((item) => {
      const pending = inflight.get(item.id);
      if (pending) {
        return pending;
      }
      const request = prefetchItem(item)
        .catch((error) => {
          Logger.streaming.warn(
            `Prefetch failed for '${item.track.title}': ${errorMessage(error)}`,
          );
        })
        .finally(() => {
          inflight.delete(item.id);
        });
      inflight.set(item.id, request);
      return request;
    }),
  );
};
