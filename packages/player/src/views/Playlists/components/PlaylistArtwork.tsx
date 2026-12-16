import { CassetteTape } from 'lucide-react';
import type { FC } from 'react';

import { cn, ImageReveal, Mosaic, MOSAIC_SIZE } from '@nuclearplayer/ui';

import { useStrictOfflineEnabled } from '../../../hooks/useArtworkUrl';
import { filterArtworkUrls } from '../../../services/artwork';

type PlaylistArtworkProps = {
  name: string;
  thumbnails?: string[];
  className?: string;
};

export const PlaylistArtwork: FC<PlaylistArtworkProps> = ({
  name,
  thumbnails = [],
  className,
}) => {
  const strictOffline = useStrictOfflineEnabled();
  const visibleThumbnails = filterArtworkUrls(thumbnails, strictOffline);

  if (visibleThumbnails.length >= MOSAIC_SIZE) {
    return (
      <Mosaic
        urls={visibleThumbnails}
        className={cn('h-full w-full', className)}
      />
    );
  }

  if (visibleThumbnails.length > 0) {
    return (
      <ImageReveal
        src={visibleThumbnails[0]}
        alt={name}
        className={cn('h-full w-full', className)}
        imgClassName="h-full w-full object-cover"
      />
    );
  }

  return (
    <div
      className={cn(
        'flex h-full w-full items-center justify-center',
        className,
      )}
    >
      <CassetteTape size={96} absoluteStrokeWidth className="opacity-20" />
    </div>
  );
};
