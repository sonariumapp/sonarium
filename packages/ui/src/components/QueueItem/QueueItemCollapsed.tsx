import { CassetteTape } from 'lucide-react';
import { FC } from 'react';

import { pickArtwork } from '@nuclearplayer/model';

import { applyArtworkUrlFilter, cn } from '../../utils';
import type { QueueItemProps } from './types';
import { queueItemVariants } from './variants';

export const QueueItemCollapsed: FC<QueueItemProps> = ({
  track,
  status = 'idle',
  isCurrent = false,
  onSelect,
  classes,
}) => {
  const thumbnail = pickArtwork(track.artwork, 'thumbnail', 64);
  const thumbnailUrl = applyArtworkUrlFilter(thumbnail?.url);
  const itemClassName = cn(
    'border-border surface-muted flex items-center justify-center overflow-hidden rounded-md border-(length:--border-width)',
    queueItemVariants({ status, isCurrent, isCollapsed: true }),
    classes?.root,
  );
  const content = (
    <>
      {thumbnailUrl ? (
        <img
          src={thumbnailUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className={cn('h-full w-full object-cover', classes?.thumbnail)}
        />
      ) : (
        <CassetteTape size={20} className="opacity-20" />
      )}

      {status === 'loading' && (
        <div
          data-testid="queue-item-loading"
          className="bg-stripes-diagonal absolute inset-x-0 bottom-0 h-1"
        />
      )}
    </>
  );

  return (
    <div className="relative" data-testid="queue-item">
      <div
        className={cn(
          'pointer-events-none absolute -start-0.5 -top-0.5 h-10 w-10 rounded-md transition-all md:h-11 md:w-11',
          isCurrent && 'surface-primary',
          status === 'error' && 'surface-accent-red',
        )}
      />
      {onSelect ? (
        <button
          type="button"
          className={cn('cursor-pointer', itemClassName)}
          onClick={onSelect}
          aria-label={track.title}
          aria-current={isCurrent ? 'true' : undefined}
        >
          {content}
        </button>
      ) : (
        <div className={itemClassName}>{content}</div>
      )}
    </div>
  );
};
