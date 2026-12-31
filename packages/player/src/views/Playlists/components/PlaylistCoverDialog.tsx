import { MusicIcon } from 'lucide-react';
import { FC, useMemo } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { type Playlist } from '@nuclearplayer/model';
import { Dialog } from '@nuclearplayer/ui';

import { useStrictOfflineEnabled } from '../../../hooks/useArtworkUrl';
import { pickArtwork } from '../../../services/artwork';
import { usePlaylistStore } from '../../../stores/playlistStore';

type PlaylistCoverDialogProps = {
  playlist: Playlist;
  isOpen: boolean;
  onClose: () => void;
};

const coverUrl = (url: string) => ({
  items: [{ url, purpose: 'cover' as const }],
});

export const PlaylistCoverDialog: FC<PlaylistCoverDialogProps> = ({
  playlist,
  isOpen,
  onClose,
}) => {
  const { t } = useTranslation('playlists');
  const updatePlaylist = usePlaylistStore((state) => state.updatePlaylist);
  const strictOffline = useStrictOfflineEnabled();

  const options = useMemo(() => {
    const urls = playlist.items
      .map(
        (item) =>
          pickArtwork(item.track.artwork, 'cover', 600, strictOffline)?.url,
      )
      .filter((url): url is string => Boolean(url));
    return [...new Set(urls)];
  }, [playlist.items, strictOffline]);

  const selected = pickArtwork(
    playlist.artwork,
    'cover',
    600,
    strictOffline,
  )?.url;

  const choose = (url: string) => {
    void updatePlaylist(playlist.id, { artwork: coverUrl(url) });
    onClose();
  };

  const reset = () => {
    void updatePlaylist(playlist.id, { artwork: undefined });
    onClose();
  };
  const isAndroid =
    typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

  return (
    <Dialog.Root isOpen={isOpen} onClose={onClose}>
      <Dialog.Title>{t('cover.title')}</Dialog.Title>
      <Dialog.Description>{t('cover.description')}</Dialog.Description>

      {options.length === 0 ? (
        <div className="text-muted-foreground mt-4 flex items-center gap-2 text-sm">
          <MusicIcon size={16} />
          {t('cover.empty')}
        </div>
      ) : (
        <div className="mt-4 grid max-h-[50dvh] grid-cols-3 gap-2 overflow-y-auto">
          {options.map((url) => {
            const isSelected = url === selected;
            return (
              <button
                key={url}
                type="button"
                onClick={() => choose(url)}
                aria-label={
                  isSelected ? t('cover.selected') : t('cover.choose')
                }
                aria-pressed={isAndroid ? undefined : isSelected}
                data-testid="playlist-cover-option"
                className={`border-border overflow-hidden rounded-md border-(length:--border-width) transition active:scale-95 ${
                  isSelected ? 'ring-primary ring-2' : ''
                }`}
              >
                <img
                  src={url}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="aspect-square w-full object-cover"
                />
              </button>
            );
          })}
        </div>
      )}

      <Dialog.Actions>
        {selected && (
          <button
            type="button"
            onClick={reset}
            data-testid="reset-playlist-cover"
            className="text-foreground me-auto min-h-11 px-2 text-sm font-semibold underline-offset-4 hover:underline max-md:min-h-11"
          >
            {t('cover.reset')}
          </button>
        )}
        <Dialog.Close>{t('common:actions.cancel')}</Dialog.Close>
      </Dialog.Actions>
    </Dialog.Root>
  );
};
