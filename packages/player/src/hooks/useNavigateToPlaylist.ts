import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';

import type { PlaylistProvider } from '@nuclearplayer/plugin-sdk';

import { providersHost } from '../services/providersHost';

export const useNavigateToPlaylist = () => {
  const navigate = useNavigate();

  return useCallback(
    async (url: string) => {
      const providers = providersHost.list('playlists') as PlaylistProvider[];
      // Worker-hosted providers answer over RPC, so matchesUrl may be async
      // even though the SDK keeps its synchronous boolean signature.
      let matchingProvider: PlaylistProvider | undefined;
      for (const provider of providers) {
        if (await Promise.resolve(provider.matchesUrl(url))) {
          matchingProvider = provider;
          break;
        }
      }

      if (!matchingProvider) {
        return;
      }

      await navigate({
        to: '/playlists/import/$providerId',
        params: { providerId: matchingProvider.id },
        search: { url: encodeURIComponent(url) },
      });
    },
    [navigate],
  );
};
