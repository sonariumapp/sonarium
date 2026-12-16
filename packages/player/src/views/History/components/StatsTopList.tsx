import { FC } from 'react';

import { Box, TopList } from '@nuclearplayer/ui';
import type { TopListEntry } from '@nuclearplayer/ui';

import { useStrictOfflineEnabled } from '../../../hooks/useArtworkUrl';
import { filterArtworkUrl } from '../../../services/artwork';
import { formatListeningDuration } from '../../../services/history/format';

type StatsTopListProps = {
  testId: string;
  title: string;
  entries: TopListEntry[];
};

export const StatsTopList: FC<StatsTopListProps> = ({
  testId,
  title,
  entries,
}) => {
  const strictOffline = useStrictOfflineEnabled();
  if (!entries.length) {
    return null;
  }

  const visibleEntries = entries.map((entry) => ({
    ...entry,
    imageUrl: filterArtworkUrl(entry.imageUrl, strictOffline),
  }));

  return (
    <Box variant="tertiary" className="min-w-0 flex-col">
      <TopList
        data-testid={testId}
        title={title}
        entries={visibleEntries}
        formatValue={formatListeningDuration}
      />
    </Box>
  );
};
