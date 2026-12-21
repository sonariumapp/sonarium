import { CassetteTape } from 'lucide-react';
import { FC } from 'react';

import { useAllowedArtworkUrl } from '../../../hooks/useArtworkUrl';
import {
  DashboardQuietAction,
  DashboardSectionHeader,
} from './DashboardSectionHeader';

export type JumpBackItem = {
  key: string;
  title: string;
  artist: string;
  coverUrl?: string;
};

type JumpBackInSectionProps = {
  items: JumpBackItem[];
  historyLabel: string;
  onPlay: (item: JumpBackItem) => void;
  onOpenHistory: () => void;
};

const MAX_ROWS = 4;

const JumpBackInRow: FC<{
  item: JumpBackItem;
  historyLabel: string;
  onPlay: (item: JumpBackItem) => void;
}> = ({ item, onPlay }) => {
  const coverUrl = useAllowedArtworkUrl(item.coverUrl);
  return (
    <li className="border-border border-b-(length:--border-width) last:border-b-0">
      <button
        type="button"
        data-testid="jump-back-in-row"
        className="surface-muted active:bg-foreground/10 flex min-h-[56px] w-full cursor-pointer items-center gap-3 px-3 py-2 text-start transition-colors"
        onClick={() => onPlay(item)}
      >
        <span className="surface-background flex size-[40px] shrink-0 items-center justify-center overflow-hidden rounded-md">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              width={40}
              height={40}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <CassetteTape
              size={18}
              absoluteStrokeWidth
              className="opacity-30"
            />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] leading-tight font-bold">
            {item.title}
          </span>
          <span className="mt-0.5 block truncate text-[11px] leading-tight opacity-90">
            {item.artist}
          </span>
        </span>
      </button>
    </li>
  );
};

export const JumpBackInSection: FC<JumpBackInSectionProps> = ({
  items,
  historyLabel,
  onPlay,
  onOpenHistory,
}) => {
  const rows = items.slice(0, MAX_ROWS);

  if (rows.length === 0) {
    return null;
  }

  return (
    <section data-testid="jump-back-in" className="flex w-full flex-col gap-3">
      <DashboardSectionHeader
        title="Jump Back In"
        actions={
          <DashboardQuietAction
            data-testid="dashboard-history-link"
            onClick={onOpenHistory}
          >
            {historyLabel}
          </DashboardQuietAction>
        }
      />
      <ul className="border-border flex flex-col border-(length:--border-width)">
        {rows.map((item) => (
          <JumpBackInRow
            key={item.key}
            item={item}
            historyLabel={historyLabel}
            onPlay={onPlay}
          />
        ))}
      </ul>
    </section>
  );
};
