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
  const titleNode = (
    <MarqueeText
      as="span"
      className="text-sm font-bold"
      data-testid="now-playing-title"
    >
      {title}
    </MarqueeText>
  );
  const artistNode = (
    <span className="text-muted-foreground block truncate text-xs">
      {artist}
    </span>
  );
  return (
    <div className={cn('flex min-w-0 items-center gap-3', className)}>
      <div className="border-border size-12 shrink-0 overflow-hidden rounded-md border-(length:--border-width) bg-[var(--artwork-placeholder-bg)]">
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
            className="flex size-full items-center justify-center text-[var(--artwork-placeholder-icon)]"
            aria-hidden="true"
            data-testid="player-now-playing-placeholder"
          >
            <Music2 size={20} />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        {onTitleClick ? (
          <button
            type="button"
            className="block max-w-full min-w-0 cursor-pointer text-start hover:underline"
            onClick={onTitleClick}
          >
            {titleNode}
          </button>
        ) : (
          titleNode
        )}
        {onArtistClick ? (
          <button
            type="button"
            className="block max-w-full min-w-0 cursor-pointer text-start hover:underline"
            data-testid="player-now-playing-artist"
            onClick={onArtistClick}
          >
            {artistNode}
          </button>
        ) : (
          <div data-testid="player-now-playing-artist">{artistNode}</div>
        )}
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
