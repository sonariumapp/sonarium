import { MicOffIcon } from 'lucide-react';
import { FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { EmptyState } from '@nuclearplayer/ui';

type NoLyricsEmptyStateProps = {
  providerNames: string[];
  offline?: boolean;
};

export const NoLyricsEmptyState: FC<NoLyricsEmptyStateProps> = ({
  providerNames,
  offline = false,
}) => {
  const { t } = useTranslation('lyrics');

  return (
    <EmptyState
      data-testid="lyrics-empty-state"
      icon={<MicOffIcon size={48} />}
      title={offline ? t('noLyricsOffline') : t('noLyrics')}
      description={
        offline
          ? t('noLyricsOfflineDescription')
          : t('noLyricsDescription', { providers: providerNames })
      }
      className="flex-1"
    />
  );
};
