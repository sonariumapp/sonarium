import { Play } from 'lucide-react';
import { FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { Button, TrackTable } from '@nuclearplayer/ui';

import { ConnectedTrackTable } from '../../../components/ConnectedTrackTable';
import { ErrorState } from '../../../components/ErrorState';
import { useArtistTopTracks } from '../../../queries/artistTopTracks';
import { haptic } from '../../../services/androidMediaBridge';
import { playbackManager } from '../../../services/playback';

type ArtistPopularTracksProps = {
  providerId: string;
  artistId: string;
};

export const ArtistPopularTracks: FC<ArtistPopularTracksProps> = ({
  providerId,
  artistId,
}) => {
  const { t } = useTranslation('artist');
  const { t: tTrackTable } = useTranslation('trackTable');
  const {
    data: tracks,
    isLoading,
    isError,
    refetch,
  } = useArtistTopTracks(providerId, artistId);

  if (isLoading) {
    return (
      <div className="mx-4 mb-4 flex flex-col">
        <h2 className="mb-2 text-lg font-semibold">{t('popularTracks')}</h2>
        <TrackTable.Skeleton
          display={{ displayDuration: false }}
          data-testid="popular-tracks-skeleton"
        />
      </div>
    );
  }

  if (isError) {
    return (
      <ErrorState
        message={t('errors.failedToLoadPopularTracks')}
        onRetry={() => void refetch()}
        size="sm"
        data-testid="artist-popular-tracks-error"
      />
    );
  }

  return (
    <div className="mx-4 mb-4 flex flex-col">
      <h2 className="mb-2 text-lg font-semibold">{t('popularTracks')}</h2>
      <Button
        data-testid="artist-play-button"
        className="mb-3 w-fit gap-2"
        disabled={!tracks?.length}
        onClick={() => {
          haptic('medium');
          playbackManager.playTracks(tracks ?? []);
        }}
      >
        <Play size={16} strokeWidth={3} />
        {tTrackTable('playAll')}
      </Button>
      <ConnectedTrackTable
        tracks={tracks ?? []}
        features={{ filterable: false, addAllToQueue: true }}
        display={{ displayDuration: false }}
      />
    </div>
  );
};
