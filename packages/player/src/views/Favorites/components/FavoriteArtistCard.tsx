import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { type ArtistRef } from '@nuclearplayer/model';
import { Card } from '@nuclearplayer/ui';

import { CardMenuItems } from '../../../components/CardMenuItems';
import { useStrictOfflineEnabled } from '../../../hooks/useArtworkUrl';
import { useFetchedTracksActions } from '../../../hooks/useFetchedTracksActions';
import { artistTopTracksQuery } from '../../../queries/artistTopTracks';
import { pickArtwork } from '../../../services/artwork';
import { useFavoritesStore } from '../../../stores/favoritesStore';
import { hasNavigableMetadataSource } from '../../../utils/metadataNavigation';

type FavoriteArtistCardProps = {
  artist: ArtistRef;
};

export const FavoriteArtistCard: FC<FavoriteArtistCardProps> = ({ artist }) => {
  const { t } = useTranslation('favorites');
  const navigate = useNavigate();
  const strictOffline = useStrictOfflineEnabled();
  const isFavorite = useFavoritesStore((state) =>
    state.isArtistFavorite(artist.source),
  );
  const addArtist = useFavoritesStore((state) => state.addArtist);
  const removeArtist = useFavoritesStore((state) => state.removeArtist);
  const { provider, id } = artist.source;

  const toggleFavorite = () => {
    if (isFavorite) {
      removeArtist(artist.source);
      return;
    }
    addArtist(artist);
  };
  const queryClient = useQueryClient();

  const fetchTracks = () =>
    queryClient.fetchQuery(artistTopTracksQuery(provider, id));

  const { play, enqueue, isLoading } = useFetchedTracksActions(fetchTracks, {
    scope: 'metadata',
    message: t('artist:errors.failedToLoadPopularTracks'),
  });

  return (
    <Card
      title={artist.name}
      src={pickArtwork(artist.artwork, 'cover', 300, strictOffline)?.url}
      onClick={() => {
        if (hasNavigableMetadataSource(artist.source)) {
          void navigate({
            to: '/artist/$providerId/$artistId',
            params: { providerId: provider, artistId: id },
          });
        } else {
          void navigate({ to: '/search', search: { q: artist.name } });
        }
      }}
      onPlay={play}
      isLoading={isLoading}
      menuItems={
        <CardMenuItems
          isFavorite={isFavorite}
          onAddToQueue={enqueue}
          onToggleFavorite={toggleFavorite}
        />
      }
      labels={{
        play: t('playlists:play'),
        menu: t('common:actions.moreActions'),
      }}
    />
  );
};
