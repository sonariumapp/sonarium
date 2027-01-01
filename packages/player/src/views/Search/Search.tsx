import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Search as SearchIcon } from 'lucide-react';
import { FC, useEffect, useMemo, useRef } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import type { Track } from '@nuclearplayer/model';
import type {
  MetadataProvider,
  SearchResults,
} from '@nuclearplayer/plugin-sdk';
import {
  Card,
  CardGrid,
  EmptyState,
  Tabs,
  TabsItem,
  ViewShell,
} from '@nuclearplayer/ui';

import { ConnectedTrackTable } from '../../components/ConnectedTrackTable';
import { ErrorState } from '../../components/ErrorState';
import { useActiveProvider } from '../../hooks/useActiveProvider';
import { haptic } from '../../services/androidMediaBridge';
import { pickArtwork } from '../../services/artwork';
import { isOfflineError, useOnlineStatus } from '../../services/connectivity';
import { getTopmostDialog } from '../../services/dialogFocus';
import { metadataHost } from '../../services/metadataHost';
import {
  buildOfflineSearchTracks,
  searchOfflineTracks,
} from '../../services/offlineSearch';
import { STRICT_OFFLINE_SETTING_ID } from '../../services/privacyGuard';
import {
  HIDE_SLOP_SETTING_ID,
  isSlopAlbum,
  isSlopArtist,
  isSlopTrack,
  withoutSlop,
} from '../../services/slopFilter';
import { useDownloadStore } from '../../stores/downloadStore';
import { useFavoritesStore } from '../../stores/favoritesStore';
import { usePlaylistStore } from '../../stores/playlistStore';
import { useQueueStore } from '../../stores/queue/queueStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { isTextEntryElement } from '../../utils/focus';
import { SearchEmptyState } from './SearchEmptyState';

const SearchContent: FC<{
  provider: MetadataProvider | undefined;
  isLoading: boolean;
  isError: boolean;
  results: SearchResults | undefined;
  refetch: () => void;
}> = ({ provider, isLoading, isError, results: allResults, refetch }) => {
  const { t } = useTranslation('search');
  const navigate = useNavigate();
  const strictOffline = Boolean(
    useSettingsStore((s) => s.getValue(STRICT_OFFLINE_SETTING_ID)),
  );
  const hideSlop = useSettingsStore(
    (s) => s.getValue(HIDE_SLOP_SETTING_ID) !== false,
  );
  const results = useMemo(() => {
    if (!allResults) {
      return allResults;
    }
    return {
      ...allResults,
      tracks:
        allResults.tracks &&
        withoutSlop(allResults.tracks, hideSlop, isSlopTrack),
      albums:
        allResults.albums &&
        withoutSlop(allResults.albums, hideSlop, isSlopAlbum),
      artists:
        allResults.artists &&
        withoutSlop(allResults.artists, hideSlop, isSlopArtist),
    };
  }, [allResults, hideSlop]);
  // A failed offline search should recover on its own once the user turns
  // strict offline off instead of waiting for a manual Retry.
  const wasStrictOffline = useRef(strictOffline);
  useEffect(() => {
    if (wasStrictOffline.current && !strictOffline && isError) {
      refetch();
    }
    wasStrictOffline.current = strictOffline;
  }, [strictOffline, isError, refetch]);

  if (!provider) {
    return <SearchEmptyState />;
  }

  if (isLoading) {
    return <CardGrid.Skeleton data-testid="search-skeleton" />;
  }

  if (isError) {
    return (
      <ErrorState
        message={
          strictOffline
            ? t('search:failedStrictOffline')
            : t('search:failedToLoad')
        }
        onRetry={() => void refetch()}
        data-testid="search-error"
      />
    );
  }

  const tabsItems = [
    results?.albums &&
      results.albums.length > 0 && {
        id: 'albums',
        label: t('search:results.albums'),
        content: (
          <CardGrid>
            {results.albums.map((item) => (
              <Card
                key={item.source.id}
                title={item.title}
                src={pickArtwork(item.artwork, 'cover', 300)?.url}
                onClick={() => {
                  haptic('light');
                  void navigate({
                    to: '/album/$providerId/$albumId',
                    params: {
                      providerId: provider.id,
                      albumId: item.source.id,
                    },
                  });
                }}
              />
            ))}
          </CardGrid>
        ),
      },
    results?.artists &&
      results.artists.length > 0 && {
        id: 'artists',
        label: t('search:results.artists'),
        content: (
          <CardGrid>
            {results.artists.map((item) => (
              <Card
                key={item.source.id}
                title={item.name}
                src={pickArtwork(item.artwork, 'cover', 300)?.url}
                onClick={() => {
                  haptic('light');
                  void navigate({
                    to: '/artist/$providerId/$artistId',
                    params: {
                      providerId: provider.id,
                      artistId: item.source.id,
                    },
                  });
                }}
              />
            ))}
          </CardGrid>
        ),
      },
    results?.tracks &&
      results.tracks.length > 0 && {
        id: 'tracks',
        label: t('search:results.tracks'),
        content: (
          <div className="flex flex-col">
            <ConnectedTrackTable
              features={{ playAll: true, addAllToQueue: true }}
              tracks={results.tracks}
            />
          </div>
        ),
      },
  ].filter(Boolean);

  if (results && tabsItems.length === 0) {
    return (
      <EmptyState
        data-testid="search-no-results"
        icon={<SearchIcon size={48} />}
        title={t('search:noResults')}
        className="flex-1"
      />
    );
  }

  return <Tabs items={tabsItems as TabsItem[]} className="flex-1" />;
};

const OfflineSearchContent: FC<{ results: Track[] }> = ({ results }) => {
  const { t } = useTranslation('search');

  return (
    <div className="flex flex-1 flex-col gap-3" data-testid="search-offline">
      <p className="text-muted-foreground border-border surface-muted rounded-md border-(length:--border-width) px-3 py-2 text-xs">
        {t('search:offlineNote')}
      </p>
      {results.length > 0 ? (
        <div className="flex flex-col">
          <ConnectedTrackTable
            features={{ playAll: true, addAllToQueue: true }}
            tracks={results}
          />
        </div>
      ) : (
        <EmptyState
          data-testid="search-offline-empty"
          icon={<SearchIcon size={48} />}
          title={t('search:offlineEmptyTitle')}
          description={t('search:offlineEmptyDescription')}
          className="flex-1"
        />
      )}
    </div>
  );
};

export const Search: FC = () => {
  const { q } = useSearch({ from: '/search' });
  const { t } = useTranslation('search');
  const query = q ?? '';
  const strictOffline = Boolean(
    useSettingsStore((s) => s.getValue(STRICT_OFFLINE_SETTING_ID)),
  );
  const online = useOnlineStatus();
  const browserOffline = !online && !strictOffline;

  const provider = useActiveProvider('metadata') as
    MetadataProvider | undefined;

  const downloads = useDownloadStore((state) => state.items);
  const favoriteEntries = useFavoritesStore((state) => state.tracks);
  const playlists = usePlaylistStore((state) => state.playlists);
  const playlistIndex = usePlaylistStore((state) => state.index);
  const loadPlaylist = usePlaylistStore((state) => state.loadPlaylist);
  const queueItems = useQueueStore((state) => state.items);
  const requestedPlaylistsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    requestedPlaylistsRef.current.clear();
  }, [playlistIndex]);

  useEffect(() => {
    if (!browserOffline || !query.trim()) {
      return;
    }
    const ids = new Set<string>();
    for (const node of playlistIndex) {
      if (node.kind === 'playlist') {
        ids.add(node.id);
      } else {
        for (const child of node.playlists) {
          ids.add(child.id);
        }
      }
    }
    for (const id of ids) {
      if (playlists.has(id) || requestedPlaylistsRef.current.has(id)) {
        continue;
      }
      requestedPlaylistsRef.current.add(id);
      void loadPlaylist(id).catch(() => {});
    }
  }, [browserOffline, query, playlistIndex, playlists, loadPlaylist]);

  const offlineTracks = useMemo(
    () =>
      buildOfflineSearchTracks({
        downloads,
        queueTracks: queueItems.map((item) => item.track),
        favoriteTracks: favoriteEntries.map((entry) => entry.ref),
        playlists: Array.from(playlists.values()),
      }),
    [downloads, queueItems, favoriteEntries, playlists],
  );
  const offlineResults = useMemo(
    () => searchOfflineTracks(offlineTracks, query),
    [offlineTracks, query],
  );

  useEffect(() => {
    if (query.trim()) {
      return;
    }
    // The search field lives in the top bar, so focus it when an empty
    // search view is opened from the dashboard. Do not pull focus out of an
    // open dialog or another text field while the route updates.
    if (getTopmostDialog() || isTextEntryElement(document.activeElement)) {
      return;
    }
    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="search-box"]',
    );
    input?.focus();
  }, [query]);

  const {
    data: results,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery<SearchResults>({
    queryKey: ['metadata-search', provider?.id, query],
    queryFn: () =>
      metadataHost.search({
        query,
      }),
    enabled: Boolean(provider && query) && !browserOffline,
  });

  const wasOnline = useRef(online);
  useEffect(() => {
    if (!wasOnline.current && online && isError && isOfflineError(error)) {
      void refetch();
    }
    wasOnline.current = online;
  }, [online, isError, error, refetch]);

  if (!query.trim()) {
    return (
      <ViewShell data-testid="search-view">
        <EmptyState
          data-testid="search-empty-query"
          icon={<SearchIcon size={48} />}
          title={t('search:start-title')}
          description={t('search:start-description')}
          className="flex-1"
        />
      </ViewShell>
    );
  }

  if (browserOffline || isOfflineError(error)) {
    return (
      <ViewShell data-testid="search-view">
        <OfflineSearchContent results={offlineResults} />
      </ViewShell>
    );
  }

  return (
    <ViewShell data-testid="search-view">
      <SearchContent
        provider={provider}
        isLoading={isLoading}
        isError={isError}
        results={results}
        refetch={refetch}
      />
    </ViewShell>
  );
};
