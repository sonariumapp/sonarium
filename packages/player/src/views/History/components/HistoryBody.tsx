import { FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import type { HistoryRowLabels } from '@nuclearplayer/ui';
import { HistoryDayGroup, HistoryRow } from '@nuclearplayer/ui';

import { useAllowedArtworkUrl } from '../../../hooks/useArtworkUrl';
import type { HistoryEntry_Serialize } from '../../../services/tauri/bindings';
import { formatTimeOfDay } from '../../../utils/time';
import { useDayMarker } from '../hooks/useDayMarker';
import { useHistoryRowActions } from '../hooks/useHistoryRowActions';
import { groupEntriesByDay } from '../utils/groupEntriesByDay';
import { HistoryEmptyState } from './HistoryEmptyState';

type HistoryBodyProps = {
  isPending: boolean;
  entries: HistoryEntry_Serialize[];
};

const HistoryRowWithArtwork: FC<{
  entry: HistoryEntry_Serialize;
  labels: HistoryRowLabels;
  actions: ReturnType<ReturnType<typeof useHistoryRowActions>> | undefined;
}> = ({ entry, labels, actions }) => {
  const artworkUrl = useAllowedArtworkUrl(entry.artworkUrl ?? undefined);
  return (
    <HistoryRow
      title={entry.title}
      artist={entry.artists.join(', ')}
      time={formatTimeOfDay(entry.startedAt)}
      artworkUrl={artworkUrl ?? null}
      labels={labels}
      {...(actions ?? {})}
    />
  );
};

export const HistoryBody: FC<HistoryBodyProps> = ({ isPending, entries }) => {
  const { t } = useTranslation('history');
  const markerFor = useDayMarker();
  const actionsFor = useHistoryRowActions();
  const rowLabels: HistoryRowLabels = {
    favorite: t('row.favorite'),
    unfavorite: t('row.unfavorite'),
    addToQueue: t('row.addToQueue'),
  };

  if (isPending) {
    return (
      <p
        role="status"
        data-testid="history-loading"
        className="text-muted-foreground flex-1 p-4 text-sm"
      >
        {t('common:actions.loading')}
      </p>
    );
  }

  if (entries.length === 0) {
    return <HistoryEmptyState />;
  }

  return (
    <div className="flex w-full flex-1 flex-col gap-6 pb-6">
      {groupEntriesByDay(entries).map((group) => (
        <HistoryDayGroup
          key={group.day.toISODate()}
          marker={markerFor(group.day)}
        >
          {group.entries.map((entry) => (
            <HistoryRowWithArtwork
              key={entry.playId}
              entry={entry}
              labels={rowLabels}
              actions={actionsFor(entry)}
            />
          ))}
        </HistoryDayGroup>
      ))}
    </div>
  );
};
