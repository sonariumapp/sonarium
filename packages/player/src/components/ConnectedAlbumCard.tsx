import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { type AlbumRef } from '@nuclearplayer/model';
import { Card } from '@nuclearplayer/ui';

import { useStrictOfflineEnabled } from '../hooks/useArtworkUrl';
import { useFetchedTracksActions } from '../hooks/useFetchedTracksActions';
import { albumDetailsQuery, albumToTracks } from '../queries/albumDetails';
import { pickArtwork } from '../services/artwork';
import { useFavoritesStore } from '../stores/favoritesStore';
import { hasNavigableMetadataSource } from '../utils/metadataNavigation';
import { CardMenuItems } from './CardMenuItems';

type ConnectedAlbumCardProps = {
  album: AlbumRef;
};

export const ConnectedAlbumCard: FC<ConnectedAlbumCardProps> = ({ album }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const strictOffline = useStrictOfflineEnabled();
  const provider = album.source?.provider;
  const id = album.source?.id;
  const isFavorite = useFavoritesStore((state) =>
    album.source ? state.isAlbumFavorite(album.source) : false,
  );
  const addAlbum = useFavoritesStore((state) => state.addAlbum);
  const removeAlbum = useFavoritesStore((state) => state.removeAlbum);
  const queryClient = useQueryClient();

  const fetchTracks = async () => {
    if (!provider || !id) {
      return [];
    }
    const albumDetails = await queryClient.fetchQuery(
      albumDetailsQuery(provider, id),
    );
    return albumToTracks(albumDetails);
  };

  const { play, enqueue, isLoading } = useFetchedTracksActions(fetchTracks, {
    scope: 'metadata',
    message: t('album:errors.failedToLoadTracks'),
  });

  const toggleFavorite = () => {
    if (!album.source) {
      return;
    }
    if (isFavorite) {
      removeAlbum(album.source);
      return;
    }
    addAlbum(album);
  };

  return (
    <Card
      title={album.title}
      subtitle={album.artists?.map((artist) => artist.name).join(', ')}
      src={pickArtwork(album.artwork, 'cover', 300, strictOffline)?.url}
      onClick={() => {
        if (hasNavigableMetadataSource(album.source)) {
          void navigate({
            to: '/album/$providerId/$albumId',
            params: { providerId: provider, albumId: id },
          });
        } else {
          void navigate({
            to: '/search',
            search: {
              q: `${album.title} ${album.artists?.map((artist) => artist.name).join(' ') ?? ''}`.trim(),
            },
          });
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
