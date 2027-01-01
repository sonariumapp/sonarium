import { WifiOff } from 'lucide-react';
import { FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';

import { useStrictOfflineEnabled } from '../hooks/useArtworkUrl';
import { useOnlineStatus } from '../services/connectivity';

export const OfflineBanner: FC = () => {
  const { t } = useTranslation('common');
  const online = useOnlineStatus();
  const strictOffline = useStrictOfflineEnabled();

  if (online || strictOffline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-banner"
      className="border-border bg-muted text-foreground flex min-h-8 items-center justify-center gap-2 border-b-(length:--border-width) px-3 py-1.5"
    >
      <WifiOff
        size={14}
        aria-hidden="true"
        className="text-accent-orange shrink-0"
      />
      <span className="font-mono text-[10px] font-bold tracking-[0.08em] uppercase">
        {t('offline.bannerTitle')}
      </span>
      <span className="text-muted-foreground truncate text-[11px]">
        {t('offline.bannerDescription')}
      </span>
    </div>
  );
};
