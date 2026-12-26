import { useMemo } from 'react';

import type {
  MetadataProvider,
  ProviderDescriptor,
} from '@nuclearplayer/plugin-sdk';

type StreamingPairing = {
  lockedStreamingId: string | undefined;
  metadataName: string | undefined;
  streamingName: string | undefined;
};

export const useStreamingPairing = (
  activeMetadata: MetadataProvider | undefined,
  streamingProviders: ProviderDescriptor<'streaming'>[],
  activeStreamingId?: string,
): StreamingPairing => {
  // We check if the paired streaming provider for this metadata provider is
  // available, and return it.
  // This is a display-only match. The streaming provider gets activated for real here:
  // packages/player/src/services/streamingPairingSync.ts
  return useMemo(() => {
    const desiredStreamingId = activeMetadata?.streamingProviderId;
    const pairedStreamingProvider = desiredStreamingId
      ? streamingProviders.find(
          (provider) => provider.id === desiredStreamingId,
        )
      : undefined;
    // An explicit/persisted streaming provider is not overridden by metadata
    // pairing, so only show the lock when that paired provider is the active one.
    const lockApplies =
      pairedStreamingProvider &&
      (activeStreamingId === undefined ||
        activeStreamingId === pairedStreamingProvider.id);
    const lockedStreamingProvider = lockApplies
      ? pairedStreamingProvider
      : undefined;

    return {
      lockedStreamingId: lockedStreamingProvider
        ? desiredStreamingId
        : undefined,
      metadataName: activeMetadata?.name,
      streamingName: lockedStreamingProvider?.name,
    };
  }, [activeMetadata, streamingProviders, activeStreamingId]);
};
