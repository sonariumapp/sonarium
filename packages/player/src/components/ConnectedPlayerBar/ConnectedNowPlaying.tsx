import { useNavigate } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { FavoriteButton, PlayerBar } from '@nuclearplayer/ui';

import { useStrictOfflineEnabled } from '../../hooks/useArtworkUrl';
import { pickArtwork } from '../../services/artwork';
import { playbackManager } from '../../services/playback';
import { formatPlaybackError } from '../../services/playback/playbackErrors';
import { useFavoritesStore } from '../../stores/favoritesStore';
import { useQueueStore } from '../../stores/queue/queueStore';
import { hasNavigableMetadataSource } from '../../utils/metadataNavigation';

export const ConnectedNowPlaying: FC = () => {
  const { t } = useTranslation('playerBar');
  const { t: tCommon } = useTranslation('common');
  const { t: tStreaming } = useTranslation('streaming');
  const { t: tTrack } = useTranslation('track');
  const navigate = useNavigate();
  const currentItem = useQueueStore((s) => s.getCurrentItem());
  const { isTrackFavorite, addTrack, removeTrack } = useFavoritesStore();

  const track = currentItem?.track;
  const strictOffline = useStrictOfflineEnabled();
  const isFavorite = track ? isTrackFavorite(track.source) : false;
  const playbackError =
    currentItem?.status === 'error'
      ? formatPlaybackError(currentItem.error, tStreaming)
      : undefined;
  const status =
    currentItem?.status === 'loading' ? (
      <span
        data-testid="player-now-playing-resolving"
        className="flex items-center gap-1 opacity-70"
      >
        <Loader2 size={11} className="shrink-0 animate-spin" />
        <span className="truncate">{t('resolving')}</span>
      </span>
    ) : playbackError ? (
      <span
        data-testid="player-now-playing-error"
        className="flex min-w-0 items-center gap-1.5"
      >
        <span className="text-destructive truncate">{playbackError}</span>
        <button
          type="button"
          data-testid="player-now-playing-retry"
          className="text-primary-text shrink-0 cursor-pointer font-semibold underline-offset-2 hover:underline"
          onClick={(event) => {
            event.stopPropagation();
            playbackManager.play();
          }}
        >
          {tCommon('actions.retry')}
        </button>
      </span>
    ) : undefined;

  const artwork = pickArtwork(track?.artwork, 'thumbnail', 64, strictOffline);
  const title = track?.title ?? t('noTrackPlaying');
  const artist = track?.artists?.[0]?.name ?? '';
  const artistSource = track?.artists?.[0]?.source;
  const album = track?.album;

  const handleToggleFavorite = () => {
    if (!track) {
      return;
    }
    if (isFavorite) {
      removeTrack(track.source);
    } else {
      addTrack(track);
    }
  };

  return (
    <PlayerBar.NowPlaying
      title={title}
      artist={artist}
      coverUrl={artwork?.url}
      status={status}
      onArtistClick={
        artist
          ? () => {
              if (hasNavigableMetadataSource(artistSource)) {
                navigate({
                  to: '/artist/$providerId/$artistId',
                  params: {
                    providerId: artistSource.provider,
                    artistId: artistSource.id,
                  },
                });
              } else {
                navigate({ to: '/search', search: { q: artist } });
              }
            }
          : undefined
      }
      onTitleClick={
        album
          ? () =>
              hasNavigableMetadataSource(album.source)
                ? navigate({
                    to: '/album/$providerId/$albumId',
                    params: {
                      providerId: album.source.provider,
                      albumId: album.source.id,
                    },
                  })
                : navigate({
                    to: '/search',
                    search: { q: `${album.title} ${artist}`.trim() },
                  })
          : undefined
      }
      action={
        track && (
          <FavoriteButton
            size="sm"
            isFavorite={isFavorite}
            onToggle={handleToggleFavorite}
            ariaLabelAdd={tTrack('actions.addToFavorites')}
            ariaLabelRemove={tTrack('actions.removeFromFavorites')}
          />
        )
      }
    />
  );
};
