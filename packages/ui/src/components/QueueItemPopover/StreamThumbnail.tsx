import { CassetteTape } from 'lucide-react';
import { FC } from 'react';

import type { StreamCandidate } from '@nuclearplayer/model';

import { applyArtworkUrlFilter } from '../../utils';
import { Badge } from '../Badge';

type StreamThumbnailProps = {
  candidate: StreamCandidate;
};

export const StreamThumbnail: FC<StreamThumbnailProps> = ({ candidate }) => {
  const thumbnail = applyArtworkUrlFilter(candidate.thumbnail);
  return (
    <div className="relative shrink-0">
      {thumbnail ? (
        <img
          src={thumbnail}
          alt={candidate.title}
          loading="lazy"
          decoding="async"
          className="h-36 w-full object-cover"
        />
      ) : (
        <div className="bg-background flex h-36 w-full items-center justify-center">
          <CassetteTape
            size={96}
            absoluteStrokeWidth
            className="text-foreground opacity-20"
          />
        </div>
      )}
      <Badge
        variant="pill"
        color="secondary"
        className="absolute start-2 top-2"
      >
        {candidate.source.provider}
      </Badge>
    </div>
  );
};
