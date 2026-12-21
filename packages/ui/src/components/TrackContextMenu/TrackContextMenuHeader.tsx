import { FC } from 'react';

import { applyArtworkUrlFilter, cn } from '../../utils';

type TrackContextMenuHeaderProps = {
  title: string;
  subtitle?: string;
  coverUrl?: string;
};

export const TrackContextMenuHeader: FC<TrackContextMenuHeaderProps> = ({
  title,
  subtitle,
  coverUrl,
}) => {
  const visibleCoverUrl = applyArtworkUrlFilter(coverUrl);
  return (
    <div className="border-border flex items-center gap-3 border-b">
      {visibleCoverUrl && (
        <img
          src={visibleCoverUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="border-border size-16 border-e object-cover"
        />
      )}
      <div
        className={cn('min-w-0 flex-1 py-3 pe-3', {
          'ps-3': !visibleCoverUrl,
        })}
      >
        <div className="text-popover-foreground truncate text-sm font-bold">
          {title}
        </div>
        {subtitle && (
          <div className="text-popover-foreground/60 truncate text-xs">
            {subtitle}
          </div>
        )}
      </div>
    </div>
  );
};
