import {
  AlertCircle,
  Check,
  Download,
  Heart,
  ListEnd,
  ListMusicIcon,
  ListStart,
  Loader2,
  Play,
  Share2,
} from 'lucide-react';
import { FC, ReactNode, useState } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { Track } from '@nuclearplayer/model';
import { Input, TrackContextMenu } from '@nuclearplayer/ui';

import { useStrictOfflineEnabled } from '../hooks/useArtworkUrl';
import { usePlaylistSubmenu } from '../hooks/usePlaylistSubmenu';
import { useTrackActions } from '../hooks/useTrackActions';
import { pickArtwork } from '../services/artwork';
import { shareTrack } from '../services/shareService';
import { getTrackDownloadKey, useDownloadStore } from '../stores/downloadStore';
import { usePlaylistStore } from '../stores/playlistStore';
import { trackIdentityKey } from '../stores/queue/shuffleSequencing';
import { DuplicateTracksDialog } from './DuplicateTracksDialog';
import { RemoveDownloadDialog } from './RemoveDownloadDialog';

type ConnectedTrackContextMenuProps = {
  track: Track;
  children: ReactNode;
  extraItems?: ReactNode;
};

export const ConnectedTrackContextMenu: FC<ConnectedTrackContextMenuProps> = ({
  track,
  children,
  extraItems,
}) => {
  const { t } = useTranslation('track');
  const { t: tPlaylists } = useTranslation('playlists');
  const trackActions = useTrackActions();
  const playlistSubmenu = usePlaylistSubmenu();
  const strictOffline = useStrictOfflineEnabled();
  const [removeDialogOpen, setRemoveDialogOpen] = useState(false);
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    playlistId: string;
    playlistName: string;
    tracks: Track[];
    duplicateCount: number;
  } | null>(null);

  const handleAddToPlaylist = async (
    playlistId: string,
    playlistName: string,
    tracks: Track[],
  ) => {
    const playlist = await usePlaylistStore.getState().loadPlaylist(playlistId);
    const existingKeys = new Set(
      (playlist?.items ?? []).map((item) => trackIdentityKey(item.track)),
    );
    const duplicates = tracks.filter((t) =>
      existingKeys.has(trackIdentityKey(t)),
    );
    if (duplicates.length === 0) {
      await usePlaylistStore.getState().addTracks(playlistId, tracks);
      return;
    }
    setDuplicatePrompt({
      playlistId,
      playlistName,
      tracks,
      duplicateCount: duplicates.length,
    });
  };

  const closeDuplicatePrompt = () => setDuplicatePrompt(null);

  const confirmAddAnyway = async () => {
    if (!duplicatePrompt) {
      return;
    }
    const { playlistId, tracks } = duplicatePrompt;
    closeDuplicatePrompt();
    await usePlaylistStore.getState().addTracks(playlistId, tracks);
  };

  const confirmSkipDuplicates = async () => {
    if (!duplicatePrompt) {
      return;
    }
    const { playlistId, tracks } = duplicatePrompt;
    closeDuplicatePrompt();
    const playlist = await usePlaylistStore.getState().loadPlaylist(playlistId);
    const existingKeys = new Set(
      (playlist?.items ?? []).map((item) => trackIdentityKey(item.track)),
    );
    const unique = tracks.filter((t) => !existingKeys.has(trackIdentityKey(t)));
    if (unique.length > 0) {
      await usePlaylistStore.getState().addTracks(playlistId, unique);
    }
  };

  const isFavorite = trackActions.isFavorite(track);
  const dlKey = getTrackDownloadKey(track);
  const isDownloaded = useDownloadStore((state) => Boolean(state.items[dlKey]));
  const isDownloading = useDownloadStore((state) =>
    Boolean(state.downloadingKeys[dlKey]),
  );
  const downloadState = useDownloadStore(
    (state) => state.downloadStates[dlKey],
  );
  const isDownloadFailed = downloadState?.phase === 'failed';
  const downloadTrack = useDownloadStore((state) => state.downloadTrack);
  const retryDownload = useDownloadStore((state) => state.retryDownload);
  const removeDownload = useDownloadStore((state) => state.removeDownload);
  const thumbnail = pickArtwork(
    track.artwork,
    'thumbnail',
    64,
    strictOffline,
  )?.url;
  const artistNames = (track.artists ?? [])
    .map((artist) => artist.name)
    .join(', ');

  return (
    <>
      <TrackContextMenu>
        <TrackContextMenu.Trigger>{children}</TrackContextMenu.Trigger>
        <TrackContextMenu.Content>
          <TrackContextMenu.Header
            title={track.title}
            subtitle={artistNames}
            coverUrl={thumbnail}
          />
          <TrackContextMenu.Action
            icon={<Play size={16} />}
            onClick={() => trackActions.playNow(track)}
          >
            {t('actions.playNow')}
          </TrackContextMenu.Action>
          <TrackContextMenu.Action
            icon={
              isDownloading ? (
                <Loader2 size={16} className="animate-spin" />
              ) : isDownloadFailed ? (
                <AlertCircle size={16} className="text-rose-400" />
              ) : isDownloaded ? (
                <Check size={16} />
              ) : (
                <Download size={16} />
              )
            }
            onClick={() => {
              if (isDownloading) {
                return;
              }
              if (isDownloaded) {
                setRemoveDialogOpen(true);
              } else if (isDownloadFailed) {
                void retryDownload(track);
              } else {
                void downloadTrack(track);
              }
            }}
          >
            {isDownloading
              ? 'Downloading...'
              : isDownloadFailed
                ? 'Retry download'
                : isDownloaded
                  ? 'Downloaded ✓ (Tap to remove)'
                  : 'Download Song'}
          </TrackContextMenu.Action>
          <TrackContextMenu.Action
            icon={<Share2 size={16} />}
            onClick={() => void shareTrack(track)}
          >
            Share Song
          </TrackContextMenu.Action>
          <TrackContextMenu.Action
            icon={<ListStart size={16} />}
            onClick={() => trackActions.addNext(track)}
          >
            {t('actions.playNext')}
          </TrackContextMenu.Action>
          <TrackContextMenu.Action
            icon={<ListEnd size={16} />}
            onClick={() => trackActions.addToQueue(track)}
          >
            {t('actions.addToQueue')}
          </TrackContextMenu.Action>
          <TrackContextMenu.Action
            icon={
              <Heart size={16} fill={isFavorite ? 'currentColor' : 'none'} />
            }
            onClick={() => trackActions.toggleFavorite(track)}
          >
            {isFavorite
              ? t('actions.removeFromFavorites')
              : t('actions.addToFavorites')}
          </TrackContextMenu.Action>
          {extraItems}
          {playlistSubmenu.hasPlaylists && (
            <TrackContextMenu.Submenu>
              <TrackContextMenu.Submenu.Trigger
                icon={<ListMusicIcon size={16} />}
              >
                {tPlaylists('addToPlaylist')}
              </TrackContextMenu.Submenu.Trigger>
              <TrackContextMenu.Submenu.Content>
                {playlistSubmenu.showFilter && (
                  <div
                    onKeyDown={(event) => event.stopPropagation()}
                    onClick={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <Input
                      size="sm"
                      variant="borderless"
                      placeholder={tPlaylists('filterPlaylists')}
                      value={playlistSubmenu.filterText}
                      onChange={(event) =>
                        playlistSubmenu.setFilterText(event.target.value)
                      }
                      data-testid="playlist-filter-input"
                    />
                  </div>
                )}
                {playlistSubmenu.playlists.map((entry) => (
                  <TrackContextMenu.Action
                    key={entry.id}
                    onClick={() =>
                      void handleAddToPlaylist(entry.id, entry.name, [track])
                    }
                    data-testid="playlist-submenu-item"
                  >
                    {entry.name}
                  </TrackContextMenu.Action>
                ))}
              </TrackContextMenu.Submenu.Content>
            </TrackContextMenu.Submenu>
          )}
        </TrackContextMenu.Content>
      </TrackContextMenu>
      <RemoveDownloadDialog
        isOpen={removeDialogOpen}
        trackTitle={track.title}
        onClose={() => setRemoveDialogOpen(false)}
        onConfirm={async () => {
          setRemoveDialogOpen(false);
          await removeDownload(track);
        }}
      />
      <DuplicateTracksDialog
        isOpen={duplicatePrompt !== null}
        duplicateCount={duplicatePrompt?.duplicateCount ?? 0}
        trackTitle={duplicatePrompt?.tracks[0]?.title}
        playlistName={duplicatePrompt?.playlistName ?? ''}
        onClose={closeDuplicatePrompt}
        onAddAnyway={confirmAddAnyway}
        onSkipDuplicates={confirmSkipDuplicates}
      />
    </>
  );
};
