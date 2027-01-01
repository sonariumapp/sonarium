import { useNavigate } from '@tanstack/react-router';
import {
  ArrowRight,
  Bookmark,
  Heart,
  Music2,
  Play,
  Plus,
  RefreshCw,
} from 'lucide-react';
import {
  FC,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';

import { useTranslation } from '@nuclearplayer/i18n';
import {
  type PlaylistIndexEntry,
  type PlaylistIndexNode,
  type Track,
} from '@nuclearplayer/model';
import {
  Badge,
  Button,
  Card,
  CardGrid,
  EmptyState,
  Mosaic,
  Popover,
} from '@nuclearplayer/ui';

import { useStrictOfflineEnabled } from '../../../hooks/useArtworkUrl';
import { useReducedWorkMode } from '../../../hooks/useReducedWorkMode';
import { haptic } from '../../../services/androidMediaBridge';
import {
  filterArtworkUrl,
  filterArtworkUrls,
  pickArtwork,
} from '../../../services/artwork';
import { useOnlineStatus } from '../../../services/connectivity';
import {
  playOrSaveRecommendedMix,
  playRecommendedAlbum,
  playSimilarArtistMix,
  usePersonalizedFeedStore,
  type PersonalizedAlbumCard,
  type PersonalizedArtistCard,
  type PersonalizedMixCard,
} from '../../../services/personalizedFeed';
import { playbackManager } from '../../../services/playback';
import {
  HIDE_SLOP_SETTING_ID,
  isSlopArtistText,
  isSlopRelease,
  isSlopTrack,
  withoutSlop,
} from '../../../services/slopFilter';
import { commands } from '../../../services/tauri/bindings';
import { useFavoritesStore } from '../../../stores/favoritesStore';
import { usePlaylistStore } from '../../../stores/playlistStore';
import { useQueueStore } from '../../../stores/queue/queueStore';
import { useSettingsStore } from '../../../stores/settingsStore';
import {
  DashboardQuietAction,
  DashboardSectionHeader,
} from './DashboardSectionHeader';
import { JumpBackInSection, type JumpBackItem } from './JumpBackInSection';

const flattenPlaylists = (nodes: PlaylistIndexNode[]): PlaylistIndexEntry[] => {
  const out: PlaylistIndexEntry[] = [];
  for (const node of nodes) {
    if (node.kind === 'playlist') {
      out.push(node);
    } else if (node.kind === 'folder') {
      out.push(...node.playlists);
    }
  }
  return out;
};

// Matches @nuclearplayer/ui CardGrid (minmax(10rem, 1fr), gap-4 = 16px, pe-2 = 8px)
const computeGridCols = (
  width: number,
  minCardWidth = 160,
  gap = 16,
): number => {
  if (!Number.isFinite(width) || width <= 0) {
    return 5;
  }
  const usable = Math.max(0, width - 8);
  return Math.max(2, Math.floor((usable + gap) / (minCardWidth + gap)));
};

type ShelfSectionProps<T> = {
  shelfKey: string;
  titleText: string;
  subtitleText?: string;
  avatarUrl?: string;
  items: T[];
  containerWidth: number;
  expanded?: boolean;
  onToggleExpand?: (shelfKey: string) => void;
  actions?: ReactNode;
  renderCard: (item: T) => ReactNode;
  /** When set, caps the collapsed row to fewer cards (performance/power-save). */
  maxVisibleItems?: number;
};

function ShelfSection<T>({
  shelfKey,
  titleText,
  subtitleText,
  avatarUrl,
  items,
  containerWidth,
  expanded = false,
  onToggleExpand,
  actions,
  renderCard,
  maxVisibleItems,
}: ShelfSectionProps<T>) {
  const { t } = useTranslation('dashboard');
  const rowLimit = Math.min(
    computeGridCols(containerWidth, 160, 16),
    maxVisibleItems ?? Number.POSITIVE_INFINITY,
  );
  const canExpand = Boolean(onToggleExpand) && items.length > rowLimit;
  const visibleItems =
    canExpand && !expanded ? items.slice(0, rowLimit) : items;

  return (
    <section
      className="flex w-full flex-col gap-3"
      style={{ contentVisibility: 'auto', containIntrinsicSize: '1px 320px' }}
    >
      <DashboardSectionHeader
        title={titleText}
        subtitle={subtitleText}
        avatarUrl={avatarUrl}
        actions={
          (actions || canExpand) && (
            <>
              {actions}
              {canExpand && (
                <DashboardQuietAction
                  onClick={() => onToggleExpand?.(shelfKey)}
                >
                  {expanded
                    ? t('personalized.showLess')
                    : t('personalized.showAll', { count: items.length })}
                </DashboardQuietAction>
              )}
            </>
          )
        }
      />
      <CardGrid>{visibleItems.map((item) => renderCard(item))}</CardGrid>
    </section>
  );
}

export const PersonalizedDashboard: FC = () => {
  const navigate = useNavigate();
  const strictOffline = useStrictOfflineEnabled();
  const online = useOnlineStatus();
  const reducedWork = useReducedWorkMode();
  const { t: tNavigation } = useTranslation('navigation');
  const { t } = useTranslation('dashboard');
  const playlistIndex = usePlaylistStore((s) => s.index);
  const playlistsLoaded = usePlaylistStore((s) => s.loaded);
  const loadIndex = usePlaylistStore((s) => s.loadIndex);
  const favoriteTracks = useFavoritesStore((s) => s.tracks);
  const favoriteArtists = useFavoritesStore((s) => s.artists);
  const favsLoaded = useFavoritesStore((s) => s.loaded);
  const loadFromDisk = useFavoritesStore((s) => s.loadFromDisk);

  const feed = usePersonalizedFeedStore((s) => s.feed);
  const feedLoading = usePersonalizedFeedStore((s) => s.loading);
  const hideSlop = useSettingsStore(
    (s) => s.getValue(HIDE_SLOP_SETTING_ID) !== false,
  );
  const recommendedTracks = useMemo(
    () =>
      withoutSlop(feed?.recommendedTracks ?? [], hideSlop, (item) =>
        isSlopTrack(item.track),
      ),
    [feed, hideSlop],
  );
  const artistShelves = useMemo(
    () =>
      (feed?.artistShelves ?? [])
        .map((shelf) => ({
          ...shelf,
          tracks: withoutSlop(shelf.tracks, hideSlop, isSlopTrack),
        }))
        .filter((shelf) => shelf.tracks.length > 0),
    [feed, hideSlop],
  );
  const similarArtists = useMemo(
    () =>
      withoutSlop(feed?.similarArtists ?? [], hideSlop, (artist) =>
        isSlopArtistText(artist.name),
      ),
    [feed, hideSlop],
  );
  const visibleAlbums = useMemo(
    () =>
      withoutSlop(feed?.albums ?? [], hideSlop, (album) =>
        isSlopRelease(album.title, album.artistName),
      ),
    [feed, hideSlop],
  );
  const visibleMixes = useMemo(
    () =>
      withoutSlop(feed?.mixes ?? [], hideSlop, (mix) =>
        isSlopRelease(mix.title, mix.seedArtist),
      ),
    [feed, hideSlop],
  );
  const refreshFeed = usePersonalizedFeedStore((s) => s.refreshFeed);
  const [historyTopTracks, setHistoryTopTracks] = useState<JumpBackItem[]>([]);
  const [historyTopArtists, setHistoryTopArtists] = useState<
    { name: string; plays: number }[]
  >([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [playingArtistId, setPlayingArtistId] = useState<string | null>(null);
  const [expandedShelves, setExpandedShelves] = useState<
    Record<string, boolean>
  >({});
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  const toggleShelfExpanded = useCallback((shelfKey: string) => {
    setExpandedShelves((prev) => ({
      ...prev,
      [shelfKey]: !prev[shelfKey],
    }));
  }, []);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) {
      return;
    }
    const updateWidth = (next: number) => {
      if (next <= 0) {
        return;
      }
      setContainerWidth((prev) => {
        if (
          prev === 0 ||
          computeGridCols(prev, 160, 16) !== computeGridCols(next, 160, 16)
        ) {
          return next;
        }
        return prev;
      });
    };
    updateWidth(node.clientWidth);
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const ro = new ResizeObserver((entries) => {
      updateWidth(entries[0]?.contentRect.width ?? node.clientWidth);
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!playlistsLoaded) {
      void loadIndex();
    }
    if (!favsLoaded) {
      void loadFromDisk();
    }
  }, [playlistsLoaded, loadIndex, favsLoaded, loadFromDisk]);

  useEffect(() => {
    void refreshFeed(false);
  }, [
    refreshFeed,
    online,
    playlistsLoaded,
    favsLoaded,
    favoriteTracks.length,
    favoriteArtists.length,
    playlistIndex.length,
  ]);

  useEffect(() => {
    let cancelled = false;
    const range = { from: 0, to: Date.now() + 86_400_000 };
    void Promise.all([
      commands.historyTopTracks(range, 8).catch(() => []),
      commands.historyTopArtists(range, 6).catch(() => []),
    ]).then(([tracks, artists]) => {
      if (cancelled) {
        return;
      }
      if (Array.isArray(tracks)) {
        setHistoryTopTracks(
          tracks.map((track, idx) => ({
            key: `hist-${idx}-${track.title}`,
            title: track.title,
            artist: track.artists.join(', ') || t('personalized.unknownArtist'),
            coverUrl: track.artworkUrl ?? undefined,
          })),
        );
      }
      if (Array.isArray(artists)) {
        setHistoryTopArtists(
          artists.map((a) => ({ name: a.name, plays: a.plays })),
        );
      }
      setHistoryLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const playlists = useMemo(
    () => flattenPlaylists(playlistIndex).slice(0, reducedWork ? 4 : 8),
    [playlistIndex, reducedWork],
  );

  const visibleHistoryTopTracks = useMemo(
    () =>
      withoutSlop(historyTopTracks, hideSlop, (item) =>
        isSlopRelease(item.title, item.artist),
      ),
    [historyTopTracks, hideSlop],
  );
  const visibleHistoryTopArtists = useMemo(
    () =>
      withoutSlop(historyTopArtists, hideSlop, (artist) =>
        isSlopArtistText(artist.name),
      ),
    [historyTopArtists, hideSlop],
  );

  const hasSeeds =
    favoriteTracks.length > 0 ||
    favoriteArtists.length > 0 ||
    playlists.length > 0 ||
    visibleHistoryTopTracks.length > 0 ||
    visibleHistoryTopArtists.length > 0 ||
    Boolean(feed && feed.seedArtists.length > 0);

  const playTrackNow = (track: Track) => {
    haptic('medium');
    const q = useQueueStore.getState();
    const idx = q.items.length;
    q.addToQueue([track]);
    q.goToIndex(idx);
    playbackManager.play();
  };

  const queueSingleTrack = (track: Track) => {
    haptic('light');
    useQueueStore.getState().addToQueue([track]);
    toast.success(t('personalized.addedToQueue', { title: track.title }));
  };

  const playTrackList = (tracks: Track[], label: string) => {
    if (tracks.length === 0) {
      return;
    }
    haptic('medium');
    const q = useQueueStore.getState();
    q.clearQueue();
    q.addToQueue(tracks);
    playbackManager.play();
    toast.success(t('personalized.playing', { label, count: tracks.length }));
  };

  const queueTrackList = (tracks: Track[], label: string) => {
    if (tracks.length === 0) {
      return;
    }
    haptic('light');
    useQueueStore.getState().addToQueue(tracks);
    toast.success(t('personalized.queued', { label, count: tracks.length }));
  };

  const makeStatTrack = (t: JumpBackItem): Track => ({
    title: t.title,
    artists: [
      {
        name: t.artist,
        roles: [],
        source: { provider: 'personalized', id: t.artist },
      },
    ],
    artwork: t.coverUrl
      ? { items: [{ url: t.coverUrl, purpose: 'thumbnail' }] }
      : undefined,
    source: { provider: 'personalized', id: t.key },
  });

  const shuffleFavorites = () => {
    haptic('medium');
    if (favoriteTracks.length === 0) {
      toast.info(t('personalized.shuffleFavoritesEmpty'));
      return;
    }
    const shuffled = favoriteTracks.map((f) => f.ref);
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    playbackManager.playTracks(shuffled);
    toast.success(
      t('personalized.shufflingFavorites', {
        count: favoriteTracks.length,
      }),
    );
  };

  const handleOpenAlbum = async (album: PersonalizedAlbumCard) => {
    haptic('medium');
    const played = await playRecommendedAlbum(album);
    if (!played) {
      void navigate({
        to: '/search',
        search: { q: `${album.artistName} ${album.title}` },
      });
    }
  };

  const handlePlaySimilarArtist = async (artist: PersonalizedArtistCard) => {
    if (playingArtistId === artist.id) {
      return;
    }
    haptic('medium');
    setPlayingArtistId(artist.id);
    try {
      const played = await playSimilarArtistMix(artist);
      if (!played) {
        void navigate({ to: '/search', search: { q: artist.name } });
      }
    } finally {
      setPlayingArtistId(null);
    }
  };

  const handleMixAction = async (
    mix: PersonalizedMixCard,
    mode: 'play' | 'save',
  ) => {
    haptic('medium');
    await playOrSaveRecommendedMix(mix, mode);
  };

  return (
    <div ref={containerRef} className="flex w-full flex-col gap-6 pb-8">
      {favoriteTracks.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            className="gap-2"
            onClick={shuffleFavorites}
          >
            <Heart size={13} fill="currentColor" />
            <span>
              {t('personalized.shuffleFavorites', {
                count: favoriteTracks.length,
              })}
            </span>
          </Button>
        </div>
      )}

      {/* Cold-Start Empty State */}
      {!hasSeeds && !feedLoading && historyLoaded && (
        <EmptyState
          data-testid="personalized-empty-state"
          icon={<Music2 size={32} />}
          title={t('personalized.startListeningTitle')}
          description={t('personalized.startListeningDescription')}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                data-testid="personalized-empty-search"
                variant="secondary"
                size="sm"
                onClick={() => {
                  haptic('light');
                  void navigate({ to: '/search' });
                }}
              >
                {t('personalized.searchMusic')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  haptic('light');
                  void navigate({ to: '/playlists' });
                }}
              >
                {t('personalized.playlists')}
              </Button>
            </div>
          }
        />
      )}

      {/* Jump Back In */}
      {visibleHistoryTopTracks.length > 0 && (
        <JumpBackInSection
          items={
            reducedWork
              ? visibleHistoryTopTracks.slice(0, 4)
              : visibleHistoryTopTracks
          }
          historyLabel={tNavigation('history')}
          onPlay={(item) => playTrackNow(makeStatTrack(item))}
          onOpenHistory={() => {
            haptic('light');
            void navigate({ to: '/history' });
          }}
        />
      )}

      {/* Your Playlists */}
      {playlists.length > 0 && (
        <ShelfSection
          shelfKey="your-playlists"
          titleText={t('personalized.yourPlaylists')}
          items={playlists}
          containerWidth={containerWidth}
          maxVisibleItems={reducedWork ? 4 : undefined}
          actions={
            <DashboardQuietAction
              data-testid="dashboard-see-all"
              onClick={() => {
                haptic('light');
                void navigate({ to: '/playlists' });
              }}
            >
              {t('personalized.seeAll')}
            </DashboardQuietAction>
          }
          renderCard={(pl) => {
            const thumbs = filterArtworkUrls(
              pl.thumbnails ?? [],
              strictOffline,
            );
            const singleThumb = thumbs[0];
            return (
              <Card
                key={pl.id}
                className="w-full"
                src={thumbs.length >= 4 ? undefined : singleThumb}
                image={
                  thumbs.length >= 4 ? (
                    <Mosaic urls={thumbs} className="h-full w-full" />
                  ) : undefined
                }
                title={pl.name}
                subtitle={t('personalized.trackCount', {
                  count: pl.itemCount,
                })}
                onClick={() => {
                  haptic('light');
                  void navigate({
                    to: '/playlists/$playlistId',
                    params: { playlistId: pl.id },
                  });
                }}
              />
            );
          }}
        />
      )}

      {/* Your Top Artists */}
      {visibleHistoryTopArtists.length > 0 && (
        <section className="flex w-full flex-col gap-3">
          <DashboardSectionHeader title={t('personalized.yourTopArtists')} />
          <div className="flex flex-wrap gap-2">
            {(reducedWork
              ? visibleHistoryTopArtists.slice(0, 4)
              : visibleHistoryTopArtists
            ).map((a) => (
              <Button
                key={a.name}
                variant="secondary"
                size="sm"
                className="gap-2"
                onClick={() => {
                  haptic('light');
                  void navigate({ to: '/search', search: { q: a.name } });
                }}
              >
                <span>{a.name}</span>
                <Badge variant="pill" color="secondary">
                  {a.plays}
                </Badge>
              </Button>
            ))}
          </div>
        </section>
      )}

      {feedLoading && !feed && hasSeeds && (
        <section className="flex w-full flex-col gap-3">
          <DashboardSectionHeader title={t('personalized.madeForYou')} />
          <CardGrid.Skeleton count={4} />
        </section>
      )}

      {hasSeeds && !feed && !feedLoading && (
        <div className="border-border surface-card flex flex-wrap items-center justify-between gap-3 rounded-md border-(length:--border-width) p-4">
          <div className="min-w-0">
            <div className="text-sm font-bold">
              {t('personalized.recommendationsUnavailable')}
            </div>
            <div className="text-xs opacity-90">
              {t('personalized.historyOffline')}
            </div>
          </div>
          {online && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                haptic('light');
                void refreshFeed(true);
              }}
            >
              <RefreshCw size={13} />
              <span className="ms-2">{t('personalized.retry')}</span>
            </Button>
          )}
        </div>
      )}

      {/* Recommended for You */}
      {feed && recommendedTracks.length > 0 && (
        <ShelfSection
          shelfKey="recommended-tracks"
          titleText={t('personalized.madeForYou')}
          subtitleText={
            feed.seedArtists.length > 0
              ? t('personalized.basedOn', {
                  artists: feed.seedArtists.slice(0, 3).join(', '),
                })
              : undefined
          }
          items={recommendedTracks}
          containerWidth={containerWidth}
          maxVisibleItems={reducedWork ? 4 : undefined}
          expanded={Boolean(expandedShelves['recommended-tracks'])}
          onToggleExpand={toggleShelfExpanded}
          actions={
            <>
              <Button
                variant="default"
                size="xs"
                className="gap-1"
                onClick={() =>
                  playTrackList(
                    recommendedTracks.map((item) => item.track),
                    t('personalized.madeForYou'),
                  )
                }
              >
                <Play size={12} fill="currentColor" />
                <span>{t('personalized.playMix')}</span>
              </Button>
              <Button
                variant="secondary"
                size="xs"
                className="gap-1"
                onClick={() =>
                  queueTrackList(
                    recommendedTracks.map((item) => item.track),
                    t('personalized.madeForYou'),
                  )
                }
              >
                <Plus size={12} />
                <span>{t('personalized.queueAll')}</span>
              </Button>
            </>
          }
          renderCard={(item) => {
            const coverUrl =
              pickArtwork(item.track.artwork, 'cover', 300, strictOffline)
                ?.url ??
              pickArtwork(item.track.artwork, 'thumbnail', 180, strictOffline)
                ?.url ??
              pickArtwork(
                item.track.album?.artwork,
                'cover',
                300,
                strictOffline,
              )?.url ??
              pickArtwork(
                item.track.album?.artwork,
                'thumbnail',
                180,
                strictOffline,
              )?.url;
            const artistLabel =
              item.track.artists?.map((a) => a.name).join(', ') ||
              t('personalized.unknownArtist');
            return (
              <Card
                key={`${item.track.source.provider}-${item.track.source.id}`}
                className="w-full"
                src={coverUrl}
                title={item.track.title}
                subtitle={`${artistLabel} - ${item.reason}`}
                onClick={() => playTrackNow(item.track)}
                onPlay={() => playTrackNow(item.track)}
                labels={{
                  play: t('personalized.play'),
                  menu: t('personalized.trackActions'),
                }}
                menuItems={
                  <Popover.Item
                    icon={<Plus size={14} />}
                    onClick={() => queueSingleTrack(item.track)}
                  >
                    {t('personalized.addToQueue')}
                  </Popover.Item>
                }
              />
            );
          }}
        />
      )}

      {/* Because You Listen to <Artist> */}
      {(reducedWork ? artistShelves.slice(0, 1) : artistShelves).map(
        (shelf) => (
          <ShelfSection
            key={shelf.seedArtist}
            shelfKey={`shelf:${shelf.seedArtist}`}
            titleText={t('personalized.becauseYouListenTo', {
              artist: shelf.seedArtist,
            })}
            avatarUrl={shelf.seedImageUrl}
            items={shelf.tracks}
            containerWidth={containerWidth}
            maxVisibleItems={reducedWork ? 4 : undefined}
            expanded={Boolean(expandedShelves[`shelf:${shelf.seedArtist}`])}
            onToggleExpand={toggleShelfExpanded}
            actions={
              <Button
                variant="secondary"
                size="xs"
                className="gap-1"
                onClick={() =>
                  playTrackList(
                    shelf.tracks,
                    t('personalized.radioLabel', { artist: shelf.seedArtist }),
                  )
                }
              >
                <Play size={12} fill="currentColor" />
                <span>{t('personalized.playRadio')}</span>
              </Button>
            }
            renderCard={(track) => {
              const coverUrl =
                pickArtwork(track.artwork, 'cover', 300, strictOffline)?.url ??
                pickArtwork(track.artwork, 'thumbnail', 180, strictOffline)
                  ?.url ??
                pickArtwork(track.album?.artwork, 'cover', 300, strictOffline)
                  ?.url ??
                pickArtwork(
                  track.album?.artwork,
                  'thumbnail',
                  180,
                  strictOffline,
                )?.url;
              const artistLabel =
                track.artists?.map((a) => a.name).join(', ') ||
                t('personalized.unknownArtist');
              return (
                <Card
                  key={`${shelf.seedArtist}-${track.source.id}`}
                  className="w-full"
                  src={coverUrl}
                  title={track.title}
                  subtitle={artistLabel}
                  onClick={() => playTrackNow(track)}
                  onPlay={() => playTrackNow(track)}
                  labels={{
                    play: t('personalized.play'),
                    menu: t('personalized.trackActions'),
                  }}
                  menuItems={
                    <Popover.Item
                      icon={<Plus size={14} />}
                      onClick={() => queueSingleTrack(track)}
                    >
                      {t('personalized.addToQueue')}
                    </Popover.Item>
                  }
                />
              );
            }}
          />
        ),
      )}

      {/* Similar Artists */}
      {!reducedWork && feed && similarArtists.length > 0 && (
        <ShelfSection
          shelfKey="similar-artists"
          titleText={t('personalized.similarArtists')}
          items={similarArtists}
          containerWidth={containerWidth}
          expanded={Boolean(expandedShelves['similar-artists'])}
          onToggleExpand={toggleShelfExpanded}
          renderCard={(artist) => (
            <Card
              key={artist.id}
              className="w-full"
              src={filterArtworkUrl(artist.imageUrl, strictOffline)}
              title={artist.name}
              subtitle={artist.reason}
              isLoading={playingArtistId === artist.id}
              onClick={() => {
                haptic('light');
                void navigate({ to: '/search', search: { q: artist.name } });
              }}
              onPlay={() => void handlePlaySimilarArtist(artist)}
              labels={{
                play: `${t('personalized.play')} ${artist.name}`,
                menu: t('personalized.artistActions'),
              }}
              menuItems={
                <Popover.Item
                  icon={<ArrowRight size={14} />}
                  onClick={() => {
                    haptic('light');
                    void navigate({
                      to: '/search',
                      search: { q: artist.name },
                    });
                  }}
                >
                  {t('personalized.searchArtist')}
                </Popover.Item>
              }
            />
          )}
        />
      )}

      {/* Albums & Releases */}
      {!reducedWork && feed && visibleAlbums.length > 0 && (
        <ShelfSection
          shelfKey="albums"
          titleText={t('personalized.newReleases')}
          items={visibleAlbums}
          containerWidth={containerWidth}
          expanded={Boolean(expandedShelves['albums'])}
          onToggleExpand={toggleShelfExpanded}
          renderCard={(album) => {
            const releaseYear = album.releaseDate?.slice(0, 4);
            const subtitle = releaseYear
              ? `${album.artistName} (${releaseYear})`
              : album.artistName;
            return (
              <Card
                key={`${album.id}-${album.title}`}
                className="w-full"
                src={filterArtworkUrl(album.coverUrl, strictOffline)}
                title={album.title}
                subtitle={subtitle}
                onClick={() => void handleOpenAlbum(album)}
                onPlay={() => void handleOpenAlbum(album)}
                labels={{ play: t('personalized.playAlbum') }}
              />
            );
          }}
        />
      )}

      {/* Mixes for You */}
      {!reducedWork && feed && visibleMixes.length > 0 && (
        <ShelfSection
          shelfKey="mixes"
          titleText={t('personalized.mixes')}
          items={visibleMixes}
          containerWidth={containerWidth}
          expanded={Boolean(expandedShelves['mixes'])}
          onToggleExpand={toggleShelfExpanded}
          renderCard={(mix) => (
            <Card
              key={mix.id}
              className="w-full"
              src={filterArtworkUrl(mix.pictureUrl, strictOffline)}
              title={mix.title}
              subtitle={t('personalized.mixSubtitle', {
                count: mix.trackCount,
                artist: mix.seedArtist,
              })}
              onClick={() => void handleMixAction(mix, 'play')}
              onPlay={() => void handleMixAction(mix, 'play')}
              labels={{
                play: t('personalized.playMixAction'),
                menu: t('personalized.mixActions'),
              }}
              menuItems={
                <Popover.Item
                  icon={<Bookmark size={14} />}
                  onClick={() => void handleMixAction(mix, 'save')}
                >
                  {t('personalized.saveToPlaylists')}
                </Popover.Item>
              }
            />
          )}
        />
      )}
    </div>
  );
};
