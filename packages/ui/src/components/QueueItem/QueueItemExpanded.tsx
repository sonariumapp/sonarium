import { AlertCircle, CassetteTape, X } from 'lucide-react';
import { FC } from 'react';

import { pickArtwork } from '@nuclearplayer/model';

import { applyArtworkUrlFilter, cn } from '../../utils';
import { formatTimeMillis } from '../../utils/time';
import { Box } from '../Box';
import { Button } from '../Button';
import type { QueueItemProps } from './types';
import { queueItemVariants } from './variants';

export const QueueItemExpanded: FC<QueueItemProps> = ({
  track,
  status = 'idle',
  isCurrent = false,
  onSelect,
  onRemove,
  labels,
  classes,
}) => {
  const thumbnail = pickArtwork(track.artwork, 'thumbnail', 64);
  const thumbnailUrl = applyArtworkUrlFilter(thumbnail?.url);
  const duration = formatTimeMillis(track.durationMs);
  const primaryArtist = track.artists?.[0]?.name;

  const content = (
    <>
      {status === 'error' && (
        <div className="surface-accent-red pointer-events-none absolute start-0 end-0 top-0 bottom-0 w-2 border-0" />
      )}
      <div
        data-testid="queue-item-thumbnail"
        className={cn(
          'bg-background flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-sm',
          classes?.thumbnail,
        )}
      >
        {thumbnailUrl ? (
          <img
            src={thumbnailUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        ) : (
          <CassetteTape size={48} absoluteStrokeWidth className="opacity-20" />
        )}
      </div>

      <div className={cn('min-w-0 flex-1', classes?.content)}>
        <div
          data-testid="queue-item-title"
          className={cn(
            'line-clamp-2 text-sm leading-tight font-bold break-words',
            classes?.title,
          )}
        >
          {track.title}
        </div>
        <div
          data-testid="queue-item-artist"
          className={cn(
            'text-muted-foreground truncate text-xs',
            classes?.artist,
          )}
        >
          {primaryArtist}
        </div>
        {status === 'error' && (
          <div
            data-testid="queue-item-error"
            className={cn(
              'surface-accent-red border-border mt-1 inline-flex max-w-full items-center gap-1 rounded-sm border px-1 py-0.5 text-xs',
              classes?.error,
            )}
          >
            <AlertCircle size={12} aria-hidden="true" />
            <span className="truncate">{labels.playbackError}</span>
          </div>
        )}
      </div>
    </>
  );

  return (
    <Box
      data-testid="queue-item"
      data-is-current={isCurrent}
      variant="tertiary"
      shadow="none"
      className={cn(
        'group',
        queueItemVariants({ status, isCurrent, isCollapsed: false }),
        classes?.root,
      )}
    >
      {onSelect ? (
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-start"
          onClick={onSelect}
          aria-current={isCurrent ? 'true' : undefined}
        >
          {content}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2">{content}</div>
      )}

      <div className="relative flex shrink-0 items-center justify-start">
        {duration && (
          <div
            data-testid="queue-item-duration"
            className={cn('me-4 text-sm tabular-nums', classes?.duration)}
          >
            {duration}
          </div>
        )}

        {onRemove && (
          <Button
            data-testid="queue-item-remove-button"
            size="icon-sm"
            variant="noShadow"
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              onRemove();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={labels?.removeButton}
            className={cn(
              // Always visible on touch: hover-only reveal leaves an invisible
              // dead-looking control on phones (R-26) and icon-sm grows to the
              // 44px tap minimum there (R-03).
              'absolute end-4 opacity-0 group-hover:opacity-100 max-md:opacity-100',
              classes?.removeButton,
            )}
          >
            <X size={16} />
          </Button>
        )}
      </div>

      {status === 'loading' && (
        <div
          data-testid="queue-item-loading"
          className="bg-stripes-diagonal absolute inset-x-0 bottom-0 h-1"
        />
      )}
    </Box>
  );
};
