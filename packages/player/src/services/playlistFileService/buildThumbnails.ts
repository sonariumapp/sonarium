import type { ArtworkSet, PlaylistItem } from '@nuclearplayer/model';
import { MOSAIC_SIZE } from '@nuclearplayer/ui';

import { pickArtwork } from '../artwork';

type PlaylistWithItems = {
  artwork?: ArtworkSet;
  items: PlaylistItem[];
};

const getUniqueTrackArtworkUrls = (
  playlist: PlaylistWithItems,
  strictOffline?: boolean,
): string[] => {
  const urls = playlist.items
    .map(
      (item) =>
        pickArtwork(item.track.artwork, 'cover', 300, strictOffline)?.url,
    )
    .filter((url): url is string => url !== undefined);

  return [...new Set(urls)];
};

export const buildThumbnails = (
  playlist: PlaylistWithItems,
  strictOffline?: boolean,
): string[] => {
  const customUrl = pickArtwork(
    playlist.artwork,
    'cover',
    300,
    strictOffline,
  )?.url;
  if (customUrl) {
    return [customUrl];
  }

  const uniqueUrls = getUniqueTrackArtworkUrls(playlist, strictOffline);

  if (uniqueUrls.length >= MOSAIC_SIZE) {
    return uniqueUrls.slice(0, MOSAIC_SIZE);
  }

  return uniqueUrls.slice(0, 1);
};
