import { useEffect, useRef } from 'react';

import type { QueueItem } from '@nuclearplayer/model';

import { eventBus } from '../services/eventBus';
import { playbackManager } from '../services/playback';
import { streamResolution } from '../services/streamResolution';
import { candidateMatchesProvider } from '../services/streamResolution/candidateSource';
import { isOfflineBypassed } from '../services/streamResolution/offlineBypass';
import { useProvidersStore } from '../stores/providersStore';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSoundStore } from '../stores/soundStore';
import { isAndroidRuntime } from '../utils/runtime';
import { useStreamRecovery } from './useStreamRecovery';

const RESOLUTION_DEBOUNCE_MS = 150;

const buildResolutionKey = (item: QueueItem): string => {
  const headCandidate = item.track.streamCandidates?.[0];
  return [
    item.id,
    headCandidate?.id,
    headCandidate?.failed,
    isOfflineBypassed(item.id),
  ].join(':');
};

export const useStreamResolution = (): void => {
  const resolutionKeyRef = useRef<string | null>(null);
  const lastItemIdRef = useRef<string | null>(null);
  const lastHeadCandidateIdRef = useRef<string | undefined>(undefined);
  const isFirstResolutionRef = useRef(true);

  useStreamRecovery();

  useEffect(() => {
    const initialItem = useQueueStore.getState().getCurrentItem();
    const initialSound = useSoundStore.getState();
    // A position restored from disk belongs only to the queue item that was
    // current at startup. Never carry it over to a later skip.
    const restoredPosition =
      initialItem && !initialSound.src && initialSound.seek > 0
        ? { itemId: initialItem.id, seconds: initialSound.seek }
        : null;
    const autoAdvanceRef = { current: false };
    const unsubscribeTrackFinished = eventBus.on('trackFinished', async () => {
      autoAdvanceRef.current = true;
    });
    let resolveTimer: ReturnType<typeof setTimeout> | null = null;
    const clearPendingResolve = () => {
      if (resolveTimer !== null) {
        clearTimeout(resolveTimer);
        resolveTimer = null;
      }
    };

    const onCurrentItemChanged = (currentItem: QueueItem | undefined): void => {
      if (!currentItem) {
        // Queue cleared: the next item added is not a playback advance.
        clearPendingResolve();
        lastItemIdRef.current = null;
        resolutionKeyRef.current = null;
        return;
      }

      const resolutionKey = buildResolutionKey(currentItem);
      if (resolutionKey === resolutionKeyRef.current) {
        return;
      }
      const headCandidateId = currentItem.track.streamCandidates?.[0]?.id;
      const offlineBypassed = isOfflineBypassed(currentItem.id);
      const prevItemId = lastItemIdRef.current;
      const prevHeadCandidateId = lastHeadCandidateIdRef.current;
      const prevResolutionKey = resolutionKeyRef.current;
      const candidateChanged =
        prevItemId === currentItem.id && prevResolutionKey !== resolutionKey;
      resolutionKeyRef.current = resolutionKey;
      lastItemIdRef.current = currentItem.id;
      lastHeadCandidateIdRef.current = headCandidateId;

      if (currentItem.status === 'loading') {
        return;
      }

      // Do not re-resolve and restart an already-playing ('success') track just
      // because metadata/candidates were backfilled onto a track that previously
      // had no head candidate (e.g. Stream Picker search on a legacy offline file).
      if (
        prevItemId === currentItem.id &&
        currentItem.status === 'success' &&
        !prevHeadCandidateId &&
        Boolean(headCandidateId) &&
        !offlineBypassed
      ) {
        return;
      }

      // On a cold Android start, do not resolve the restored item until the
      // user actually presses play. A resolve can open the Monochrome
      // Cloudflare dialog; launching into a challenge is the wrong moment.
      if (
        isFirstResolutionRef.current &&
        isAndroidRuntime() &&
        !playbackManager.hasPendingPlayRequest()
      ) {
        isFirstResolutionRef.current = false;
        return;
      }

      // Only auto-play when the current item replaced another current item,
      // or when a candidate/source changed while playback was active. Adding
      // a track to an empty queue (notably "play next" with nothing playing)
      // must queue it, not start playback.
      const autoPlay =
        !isFirstResolutionRef.current &&
        (prevItemId !== null
          ? prevItemId !== currentItem.id ||
            useSoundStore.getState().status === 'playing' ||
            playbackManager.hasPendingPlayRequest()
          : false);
      isFirstResolutionRef.current = false;
      // Rapid next/previous taps update the queue immediately, but resolving
      // every intermediate item starts a provider request storm and causes
      // long silence/jank before the item the user actually stopped on.
      // Natural track completion is not a skip burst: resolve it immediately
      // so gapless/auto-advance timing stays intact.
      clearPendingResolve();
      const itemId = currentItem.id;
      const resolveNow = () => {
        const latest = useQueueStore.getState().getCurrentItem();
        if (latest?.id !== itemId) {
          return;
        }
        const sound = useSoundStore.getState();
        // A source already loaded for this exact item (native restore or a
        // directly mounted stream) is authoritative. Do not resolve over it
        // just because the queue re-rendered; candidate switches still resolve.
        if (!candidateChanged && sound.src && sound.srcItemId === itemId) {
          return;
        }
        const resumePosition = !sound.src
          ? playbackManager.takePendingResumePosition(itemId)
          : undefined;
        const startPositionSeconds =
          resumePosition ??
          (!sound.src && restoredPosition?.itemId === itemId
            ? restoredPosition.seconds
            : undefined);
        void streamResolution.resolve(latest, {
          autoPlay,
          startPositionSeconds,
        });
      };
      if (autoAdvanceRef.current) {
        autoAdvanceRef.current = false;
        resolveNow();
      } else {
        resolveTimer = setTimeout(() => {
          resolveTimer = null;
          resolveNow();
        }, RESOLUTION_DEBOUNCE_MS);
      }
    };

    const unsubscribe = useQueueStore.subscribe((state) => {
      onCurrentItemChanged(state.getCurrentItem());
    });

    let previousStreamingId = useProvidersStore.getState().active.streaming;
    const unsubscribeProviders = useProvidersStore.subscribe((state) => {
      const nextStreamingId = state.active.streaming;
      if (nextStreamingId === previousStreamingId) {
        return;
      }
      previousStreamingId = nextStreamingId;
      if (!nextStreamingId) {
        return;
      }
      const queue = useQueueStore.getState();
      for (const item of queue.items) {
        if (isOfflineBypassed(item.id)) {
          continue;
        }
        const candidates = item.track.streamCandidates;
        if (!candidates?.length) {
          continue;
        }
        const matching = candidates.filter((candidate) =>
          candidateMatchesProvider(candidate, nextStreamingId),
        );
        if (matching.length === candidates.length) {
          continue;
        }
        queue.updateItemState(item.id, {
          ...(item.status === 'error'
            ? { status: 'idle', error: undefined }
            : {}),
          track: {
            ...item.track,
            streamCandidates: matching.length > 0 ? matching : undefined,
          },
        });
      }
    });

    onCurrentItemChanged(useQueueStore.getState().getCurrentItem());

    return () => {
      clearPendingResolve();
      unsubscribeTrackFinished();
      unsubscribe();
      unsubscribeProviders();
    };
  }, []);
};
