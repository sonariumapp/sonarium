import { useEffect, useRef } from 'react';

import { eventBus } from '../services/eventBus';
import { Logger } from '../services/logger';
import { playbackManager } from '../services/playback';
import { isStrictOfflineEnabled } from '../services/privacyGuard';
import { getActiveStreamingProvider } from '../services/streamingHost';
import {
  streamResolution,
  type ResolveOptions,
} from '../services/streamResolution';
import { isOfflineBypassed } from '../services/streamResolution/offlineBypass';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSoundStore } from '../stores/soundStore';

export const useStreamRecovery = (maxAttemptsPerItem = 2): void => {
  const recoveringItemIdRef = useRef<string | null>(null);
  const attemptsRef = useRef(0);
  const lastAttemptAtRef = useRef(0);
  const inFlightRef = useRef(false);
  const pendingInvalidationRef = useRef(false);
  const explicitSelectionRef = useRef(
    new Map<string, { providerId: string; candidateId: string }>(),
  );

  useEffect(() => {
    let disposed = false;
    const recover = async () => {
      while (!disposed) {
        pendingInvalidationRef.current = false;
        const item = useQueueStore.getState().getCurrentItem();
        if (!item) {
          return;
        }

        if (isStrictOfflineEnabled()) {
          pendingInvalidationRef.current = false;
          Logger.streaming.warn(
            `Strict offline mode blocked stream recovery for '${item.track.title}'`,
          );
          useSoundStore.getState().stop();
          useSoundStore.getState().setSrc(null);
          playbackManager.clearPendingPlayback(item.id);
          useQueueStore.getState().updateItemState(item.id, {
            status: 'error',
            error: 'streaming:errors.streamRecoveryFailed',
          });
          return;
        }

        const now = Date.now();
        const explicitRetry = item.status === 'error';
        if (
          explicitRetry ||
          item.id !== recoveringItemIdRef.current ||
          now - lastAttemptAtRef.current > 60_000
        ) {
          recoveringItemIdRef.current = item.id;
          attemptsRef.current = 0;
        }
        lastAttemptAtRef.current = now;
        if (attemptsRef.current >= maxAttemptsPerItem) {
          pendingInvalidationRef.current = false;
          Logger.streaming.warn(
            `Stream for '${item.track.title}' became invalid again after ${attemptsRef.current} recoveries; giving up`,
          );
          useSoundStore.getState().stop();
          useSoundStore.getState().setSrc(null);
          playbackManager.clearPendingPlayback(item.id);
          useQueueStore.getState().updateItemState(item.id, {
            status: 'error',
            error: 'streaming:errors.streamRecoveryFailed',
          });
          return;
        }
        attemptsRef.current += 1;

        Logger.streaming.warn(
          `Stream for '${item.track.title}' became invalid; resolving a fresh URL (attempt ${attemptsRef.current})`,
        );

        // A dead stream usually means one provider is broken (a 401/403 from
        // its endpoint), not that the track is gone. Try every other streaming
        // provider and keep the one that actually plays.
        const selectedCandidate = item.track.streamCandidates?.[0];
        if (isOfflineBypassed(item.id)) {
          if (selectedCandidate?.source?.provider) {
            explicitSelectionRef.current.set(item.id, {
              providerId: selectedCandidate.source.provider,
              candidateId: selectedCandidate.id,
            });
          }
        } else {
          explicitSelectionRef.current.delete(item.id);
        }
        const lockedSelection = isOfflineBypassed(item.id)
          ? explicitSelectionRef.current.get(item.id)
          : undefined;
        const failedProvider =
          selectedCandidate?.source?.provider ??
          item.track.streamCandidates?.find((candidate) => candidate.stream)
            ?.source?.provider ??
          item.track.source?.provider;
        const activeProvider = getActiveStreamingProvider();
        // Refresh the provider the user selected first instead of silently
        // switching the track to YouTube when its URL goes stale.
        const activeProviderFailed =
          activeProvider !== undefined && failedProvider === activeProvider.id;
        // Exclude only the provider whose stream failed. Excluding the active
        // provider as well could leave no usable source when the failed
        // candidate came from a non-active provider.
        inFlightRef.current = true;
        try {
          const options: ResolveOptions = {
            autoPlay:
              useSoundStore.getState().status === 'playing' ||
              playbackManager.hasPendingPlayRequest(),
            startPositionSeconds: useSoundStore.getState().seek,
          };
          if (lockedSelection) {
            options.providerId = lockedSelection.providerId;
            options.explicitCandidateId = lockedSelection.candidateId;
            options.lockProvider = true;
          } else if (!activeProviderFailed) {
            options.allProviders = true;
            options.excludeProviders = failedProvider ? [failedProvider] : [];
            options.retryExcludedProviders = true;
          }
          await streamResolution.resolveWithFreshStreams(item, options);
        } catch (error) {
          Logger.streaming.error(
            `Stream recovery failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        } finally {
          inFlightRef.current = false;
        }
        if (!pendingInvalidationRef.current) {
          return;
        }
      }
    };

    const unsubscribe = eventBus.on('streamSourceInvalid', async () => {
      if (disposed) {
        return;
      }
      if (inFlightRef.current) {
        // Keep a second invalidation that arrives during recovery instead of
        // dropping it; recover() re-checks the current item when it settles.
        pendingInvalidationRef.current = true;
        return;
      }
      await recover();
    });
    return () => {
      disposed = true;
      pendingInvalidationRef.current = false;
      unsubscribe();
    };
  }, [maxAttemptsPerItem]);
};
