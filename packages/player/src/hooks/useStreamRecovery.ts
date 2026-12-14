import { useEffect, useRef } from 'react';

import { eventBus } from '../services/eventBus';
import { Logger } from '../services/logger';
import { playbackManager } from '../services/playback';
import { streamResolution } from '../services/streamResolution';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSoundStore } from '../stores/soundStore';

export const useStreamRecovery = (maxAttemptsPerItem = 2): void => {
  const recoveringItemIdRef = useRef<string | null>(null);
  const attemptsRef = useRef(0);
  const lastAttemptAtRef = useRef(0);
  const inFlightRef = useRef(false);

  useEffect(() => {
    return eventBus.on('streamSourceInvalid', async () => {
      const item = useQueueStore.getState().getCurrentItem();
      if (!item || inFlightRef.current) {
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
      const failedProvider =
        item.track.streamCandidates?.find((candidate) => candidate.stream)
          ?.source?.provider ?? item.track.source?.provider;
      // Exclude only the provider whose stream failed. Excluding the active
      // provider as well could leave no usable source when the failed
      // candidate came from a non-active provider.
      inFlightRef.current = true;
      try {
        await streamResolution.resolveWithFreshStreams(item, {
          autoPlay:
            useSoundStore.getState().status === 'playing' ||
            playbackManager.hasPendingPlayRequest(),
          startPositionSeconds: useSoundStore.getState().seek,
          allProviders: true,
          excludeProviders: failedProvider ? [failedProvider] : [],
          retryExcludedProviders: true,
        });
      } catch (error) {
        Logger.streaming.error(
          `Stream recovery failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        inFlightRef.current = false;
      }
    });
  }, [maxAttemptsPerItem]);
};
