import { Music2 } from 'lucide-react';
import { FC, ReactNode } from 'react';

import { applyArtworkUrlFilter, cn } from '../../utils';
import { MarqueeText } from '../MarqueeText';

type PlayerBarNowPlayingProps = {
  title: string;
  artist: string;
  coverUrl?: string;
  /** Optional playback status line (resolving, error/retry, etc.). */
  status?: ReactNode;
  className?: string;
  action?: ReactNode;
  onTitleClick?: () => void;
  onArtistClick?: () => void;
};

export const PlayerBarNowPlaying: FC<PlayerBarNowPlayingProps> = ({
  title,
  artist,
  coverUrl,
  status,
  className = '',
  action,
  onTitleClick,
  onArtistClick,
}) => {
  const visibleCoverUrl = applyArtworkUrlFilter(coverUrl);
  return (
    <div className={cn('flex min-w-0 items-center gap-3', className)}>
      <div className="border-border bg-muted size-12 shrink-0 overflow-hidden rounded-md border-(length:--border-width)">
        {visibleCoverUrl ? (
          <img
            src={visibleCoverUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover select-none"
            data-testid="player-now-playing-thumbnail"
          />
        ) : (
          <div
            className="text-muted-foreground flex size-full items-center justify-center"
            data-testid="player-now-playing-placeholder"
          >
            <Music2 size={20} />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <MarqueeText
          className={cn('text-sm font-bold', {
            'cursor-pointer hover:underline': onTitleClick,
          })}
          data-testid="now-playing-title"
          onClick={onTitleClick}
        >
          {title}
        </MarqueeText>
        <div
          className={cn('truncate text-xs opacity-70', {
            'cursor-pointer hover:underline': onArtistClick,
          })}
          data-testid="player-now-playing-artist"
          onClick={onArtistClick}
        >
          {artist}
        </div>
        {status ? (
          <div
            className="min-w-0 text-[11px] leading-tight"
            data-testid="player-now-playing-status"
          >
            {status}
          </div>
        ) : null}
      </div>
      {action}
    </div>
  );
};
