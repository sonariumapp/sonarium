import { FC, useEffect } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { ViewShell } from '@nuclearplayer/ui';

import { useStartupStore } from '../../stores/startupStore';
import { DashboardStartupSkeleton } from './components/DashboardStartupSkeleton';
import { PersonalizedDashboard } from './components/PersonalizedDashboard';

export const Dashboard: FC = () => {
  const { t } = useTranslation('dashboard');
  const isStartingUp = useStartupStore((state) => state.isStartingUp);

  // The device harness measures real time-to-content from this marker.
  useEffect(() => {
    if (!isStartingUp) {
      console.info('sonarium:content-ready');
    }
  }, [isStartingUp]);

  // Phones drop the fixed page title: the bottom nav already labels this
  // screen Home, and the shelves should start at the top of the scroll.
  return (
    <ViewShell
      data-testid="dashboard-view"
      hideTitleOnMobile
      title={t('title')}
    >
      {isStartingUp ? <DashboardStartupSkeleton /> : <PersonalizedDashboard />}
    </ViewShell>
  );
};
