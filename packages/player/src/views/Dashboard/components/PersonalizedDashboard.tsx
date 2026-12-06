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

import {
  pickArtwork,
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

import { haptic } from '../../../services/androidMediaBridge';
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
import { commands } from '../../../services/tauri/bindings';
import { useFavoritesStore } from '../../../stores/favoritesStore';
import { usePlaylistStore } from '../../../stores/playlistStore';
import { useQueueStore } from '../../../stores/queue/queueStore';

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

type JumpBackItem = {
  key: string;
  title: string;
  artist: string;
  coverUrl?: string;
};

// Matches @nuclearplayer/ui CardGrid (minmax(10rem, 1fr), gap-4 = 16px, pr-2 = 8px)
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
  expanded: boolean;
  onToggleExpand: (shelfKey: string) => void;
  headerExtras?: ReactNode;
  renderCard: (item: T) => ReactNode;
};

function ShelfSection<T>({
  shelfKey,
  titleText,
  subtitleText,
  avatarUrl,
  items,
  containerWidth,
  expanded,
  onToggleExpand,
  headerExtras,
  renderCard,
}: ShelfSectionProps<T>) {
  const rowLimit = computeGridCols(containerWidth, 160, 16);
  const canExpand = items.length > rowLimit;
  const visibleItems =
    canExpand && !expanded ? items.slice(0, rowLimit) : items;

  return (
    <section className="flex w-full flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {avatarUrl && (
            <img
              src={avatarUrl}
              alt=""
              className="size-7 shrink-0 rounded-full object-cover"
            />
          )}
          <div className="min-w-0">
            <h2 className="truncate text-xl font-bold">{titleText}</h2>
            {subtitleText && (
              <p className="truncate text-xs opacity-60">{subtitleText}</p>
            )}
          </div>
        </div>

        {(headerExtras || canExpand) && (
          <div className="flex flex-wrap items-center gap-2">
            {headerExtras}
            {canExpand && (
              <Button
                variant="tertiary"
                size="xs"
                onClick={() => onToggleExpand(shelfKey)}
              >
                {expanded ? 'Show less' : `Show all (${items.length})`}
              </Button>
            )}
          </div>
        )}
      </div>

      <CardGrid>{visibleItems.map((item) => renderCard(item))}</CardGrid>
    </section>
  );
}

export const PersonalizedDashboard: FC = () => {
  const navigate = useNavigate();
  const {
    index: playlistIndex,
    loaded: playlistsLoaded,
    loadIndex,
  } = usePlaylistStore();
  const {
    tracks: favoriteTracks,
    artists: favoriteArtists,
    loaded: favsLoaded,
    loadFromDisk,
  } = useFavoritesStore();

  const feed = usePersonalizedFeedStore((s) => s.feed);
  const feedLoading = usePersonalizedFeedStore((s) => s.loading);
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
          tracks.map((t, idx) => ({
            key: `hist-${idx}-${t.title}`,
            title: t.title,
            artist: t.artists.join(', ') || 'Unknown Artist',
            coverUrl: t.artworkUrl ?? undefined,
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
    () => flattenPlaylists(playlistIndex).slice(0, 8),
    [playlistIndex],
  );

  const hasSeeds =
    favoriteTracks.length > 0 ||
    favoriteArtists.length > 0 ||
    playlists.length > 0 ||
    historyTopTracks.length > 0 ||
    historyTopArtists.length > 0 ||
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
    toast.success(`Added "${track.title}" to queue`);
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
    toast.success(`Playing ${label} (${tracks.length} tracks)`);
  };

  const queueTrackList = (tracks: Track[], label: string) => {
    if (tracks.length === 0) {
      return;
    }
    haptic('light');
    useQueueStore.getState().addToQueue(tracks);
    toast.success(`Queued ${tracks.length} tracks from ${label}`);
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
      toast.info('Heart some songs first to shuffle your favorites!');
      return;
    }
    const shuffled = favoriteTracks.map((f) => f.ref);
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    playbackManager.playTracks(shuffled);
    toast.success(`Shuffling ${favoriteTracks.length} favorite tracks`);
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
            <span>Shuffle Favorites ({favoriteTracks.length})</span>
          </Button>
        </div>
      )}

      {/* Cold-Start Empty State */}
      {!hasSeeds && !feedLoading && historyLoaded && (
        <EmptyState
          data-testid="personalized-empty-state"
          icon={<Music2 size={32} />}
          title="Start listening to build your feed"
          description="Play a few songs, favorite tracks, or import a playlist to build your feed."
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
                Search Music
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  haptic('light');
                  void navigate({ to: '/playlists' });
                }}
              >
                Playlists
              </Button>
            </div>
          }
        />
      )}

      {/* Jump Back In */}
      {historyTopTracks.length > 0 && (
        <ShelfSection
          shelfKey="jump-back-in"
          titleText="Jump Back In"
          items={historyTopTracks}
          containerWidth={containerWidth}
          expanded={Boolean(expandedShelves['jump-back-in'])}
          onToggleExpand={toggleShelfExpanded}
          renderCard={(t) => {
            const trackObj = makeStatTrack(t);
            return (
              <Card
                key={t.key}
                className="w-full"
                src={t.coverUrl}
                title={t.title}
                subtitle={t.artist}
                onClick={() => playTrackNow(trackObj)}
                onPlay={() => playTrackNow(trackObj)}
                labels={{ play: 'Play', menu: 'Track actions' }}
                menuItems={
                  <Popover.Item
                    icon={<Plus size={14} />}
                    onClick={() => queueSingleTrack(trackObj)}
                  >
                    Add to Queue
                  </Popover.Item>
                }
              />
            );
          }}
        />
      )}

      {/* Your Playlists */}
      {playlists.length > 0 && (
        <ShelfSection
          shelfKey="your-playlists"
          titleText="Your Playlists"
          items={playlists}
          containerWidth={containerWidth}
          expanded={Boolean(expandedShelves['your-playlists'])}
          onToggleExpand={toggleShelfExpanded}
          headerExtras={
            <Button
              variant="tertiary"
              size="xs"
              className="gap-1"
              onClick={() => void navigate({ to: '/playlists' })}
            >
              <span>See all</span>
              <ArrowRight size={13} />
            </Button>
          }
          renderCard={(pl) => {
            const thumbs = pl.thumbnails ?? [];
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
                subtitle={`${pl.itemCount} track${pl.itemCount === 1 ? '' : 's'}`}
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
      {historyTopArtists.length > 0 && (
        <section className="flex w-full flex-col gap-3">
          <h2 className="text-xl font-bold">Your Top Artists</h2>
          <div className="flex flex-wrap gap-2">
            {historyTopArtists.map((a) => (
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
          <h2 className="text-xl font-bold">Made for You</h2>
          <CardGrid.Skeleton count={4} />
        </section>
      )}

      {hasSeeds && !feed && !feedLoading && (
        <div className="border-border surface-card flex flex-wrap items-center justify-between gap-3 rounded-md border-(length:--border-width) p-4">
          <div className="min-w-0">
            <div className="text-sm font-bold">
              Recommendations are unavailable
            </div>
            <div className="text-xs opacity-60">
              Your history and playlists still work offline.
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              haptic('light');
              void refreshFeed(true);
            }}
          >
            <RefreshCw size={13} />
            <span className="ml-2">Retry</span>
          </Button>
        </div>
      )}

      {/* Recommended for You */}
      {feed && feed.recommendedTracks.length > 0 && (
        <ShelfSection
          shelfKey="recommended-tracks"
          titleText="Made for You"
          subtitleText={
            feed.seedArtists.length > 0
              ? `Based on ${feed.seedArtists.slice(0, 3).join(', ')}`
              : undefined
          }
          items={feed.recommendedTracks}
          containerWidth={containerWidth}
          expanded={Boolean(expandedShelves['recommended-tracks'])}
          onToggleExpand={toggleShelfExpanded}
          headerExtras={
            <>
              <Button
                variant="default"
                size="xs"
                className="gap-1"
                onClick={() =>
                  playTrackList(
                    feed.recommendedTracks.map((item) => item.track),
                    'Made for You',
                  )
                }
              >
                <Play size={12} fill="currentColor" />
                <span>Play Mix</span>
              </Button>
              <Button
                variant="secondary"
                size="xs"
                className="gap-1"
                onClick={() =>
                  queueTrackList(
                    feed.recommendedTracks.map((item) => item.track),
                    'Made for You',
                  )
                }
              >
                <Plus size={12} />
                <span>Queue All</span>
              </Button>
            </>
          }
          renderCard={(item) => {
            const coverUrl =
              pickArtwork(item.track.artwork, 'cover', 300)?.url ??
              pickArtwork(item.track.artwork, 'thumbnail', 180)?.url ??
              pickArtwork(item.track.album?.artwork, 'cover', 300)?.url ??
              pickArtwork(item.track.album?.artwork, 'thumbnail', 180)?.url;
            const artistLabel =
              item.track.artists?.map((a) => a.name).join(', ') ||
              'Unknown Artist';
            return (
              <Card
                key={`${item.track.source.provider}-${item.track.source.id}`}
                className="w-full"
                src={coverUrl}
                title={item.track.title}
                subtitle={`${artistLabel} - ${item.reason}`}
                onClick={() => playTrackNow(item.track)}
                onPlay={() => playTrackNow(item.track)}
                labels={{ play: 'Play', menu: 'Track actions' }}
                menuItems={
                  <Popover.Item
                    icon={<Plus size={14} />}
                    onClick={() => queueSingleTrack(item.track)}
                  >
                    Add to Queue
                  </Popover.Item>
                }
              />
            );
          }}
        />
      )}

      {/* Because You Listen to <Artist> */}
      {feed?.artistShelves.map((shelf) => (
        <ShelfSection
          key={shelf.seedArtist}
          shelfKey={`shelf:${shelf.seedArtist}`}
          titleText={`Because You Listen to ${shelf.seedArtist}`}
          avatarUrl={shelf.seedImageUrl}
          items={shelf.tracks}
          containerWidth={containerWidth}
          expanded={Boolean(expandedShelves[`shelf:${shelf.seedArtist}`])}
          onToggleExpand={toggleShelfExpanded}
          headerExtras={
            <Button
              variant="secondary"
              size="xs"
              className="gap-1"
              onClick={() =>
                playTrackList(shelf.tracks, `${shelf.seedArtist} Radio`)
              }
            >
              <Play size={12} fill="currentColor" />
              <span>Play Radio</span>
            </Button>
          }
          renderCard={(track) => {
            const coverUrl =
              pickArtwork(track.artwork, 'cover', 300)?.url ??
              pickArtwork(track.artwork, 'thumbnail', 180)?.url ??
              pickArtwork(track.album?.artwork, 'cover', 300)?.url ??
              pickArtwork(track.album?.artwork, 'thumbnail', 180)?.url;
            const artistLabel =
              track.artists?.map((a) => a.name).join(', ') || 'Unknown Artist';
            return (
              <Card
                key={`${shelf.seedArtist}-${track.source.id}`}
                className="w-full"
                src={coverUrl}
                title={track.title}
                subtitle={artistLabel}
                onClick={() => playTrackNow(track)}
                onPlay={() => playTrackNow(track)}
                labels={{ play: 'Play', menu: 'Track actions' }}
                menuItems={
                  <Popover.Item
                    icon={<Plus size={14} />}
                    onClick={() => queueSingleTrack(track)}
                  >
                    Add to Queue
                  </Popover.Item>
                }
              />
            );
          }}
        />
      ))}

      {/* Similar Artists */}
      {feed && feed.similarArtists.length > 0 && (
        <ShelfSection
          shelfKey="similar-artists"
          titleText="Similar Artists"
          items={feed.similarArtists}
          containerWidth={containerWidth}
          expanded={Boolean(expandedShelves['similar-artists'])}
          onToggleExpand={toggleShelfExpanded}
          renderCard={(artist) => (
            <Card
              key={artist.id}
              className="w-full"
              src={artist.imageUrl}
              title={artist.name}
              subtitle={artist.reason}
              isLoading={playingArtistId === artist.id}
              onClick={() => {
                haptic('light');
                void navigate({ to: '/search', search: { q: artist.name } });
              }}
              onPlay={() => void handlePlaySimilarArtist(artist)}
              labels={{
                play: `Play ${artist.name}`,
                menu: 'Artist actions',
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
                  Search Artist
                </Popover.Item>
              }
            />
          )}
        />
      )}

      {/* Albums & Releases */}
      {feed && feed.albums.length > 0 && (
        <ShelfSection
          shelfKey="albums"
          titleText="New Releases"
          items={feed.albums}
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
                src={album.coverUrl}
                title={album.title}
                subtitle={subtitle}
                onClick={() => void handleOpenAlbum(album)}
                onPlay={() => void handleOpenAlbum(album)}
                labels={{ play: 'Play album' }}
              />
            );
          }}
        />
      )}

      {/* Mixes for You */}
      {feed && feed.mixes.length > 0 && (
        <ShelfSection
          shelfKey="mixes"
          titleText="Mixes"
          items={feed.mixes}
          containerWidth={containerWidth}
          expanded={Boolean(expandedShelves['mixes'])}
          onToggleExpand={toggleShelfExpanded}
          renderCard={(mix) => (
            <Card
              key={mix.id}
              className="w-full"
              src={mix.pictureUrl}
              title={mix.title}
              subtitle={`${mix.trackCount} tracks · ${mix.seedArtist}`}
              onClick={() => void handleMixAction(mix, 'play')}
              onPlay={() => void handleMixAction(mix, 'play')}
              labels={{ play: 'Play mix', menu: 'Mix actions' }}
              menuItems={
                <Popover.Item
                  icon={<Bookmark size={14} />}
                  onClick={() => void handleMixAction(mix, 'save')}
                >
                  Save to Playlists
                </Popover.Item>
              }
            />
          )}
        />
      )}
    </div>
  );
};
