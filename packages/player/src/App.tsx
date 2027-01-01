import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { platform } from '@tauri-apps/plugin-os';
import { MotionConfig } from 'motion/react';
import { FC, useEffect } from 'react';
import { I18nextProvider } from 'react-i18next';

import { i18n } from '@nuclearplayer/i18n';
import { Platform, PlatformProvider } from '@nuclearplayer/ui';

import { useHistoryRecoveryNotice } from './hooks/useHistoryRecoveryNotice';
import { usePowerSaveMode } from './hooks/usePowerSaveMode';
import { routeTree } from './routeTree.gen';
import { registerPressureCacheHandler } from './services/cacheControl';
import { isOfflineError } from './services/connectivity';
import { mountNavigationRouter } from './services/navigationHost';
import { useSettingsStore } from './stores/settingsStore';

const router = createRouter({ routeTree });
const defaultQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Browsing routes used to keep every fetched artist/album/search result
      // for five minutes; two minutes still covers back navigation on mobile
      // while letting stale pages leave the JS heap sooner.
      gcTime: 2 * 60_000,
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
      // Local queries (history, downloads) and local fallbacks must still run
      // offline. Network queries then fail fast through the offline guards
      // instead of pausing in a permanent loading state.
      networkMode: 'always',
      retry: (failureCount, error) =>
        !isOfflineError(error) && failureCount < 1,
    },
  },
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const QueryCacheTrim: FC<{ client: QueryClient }> = ({ client }) => {
  useEffect(() => registerPressureCacheHandler(() => client.clear()), [client]);
  return null;
};

type AppProps = {
  routerProp?: typeof router;
  queryClientProp?: QueryClient;
};

const App: FC<AppProps> = ({ routerProp, queryClientProp }) => {
  useHistoryRecoveryNotice();
  const powerSave = usePowerSaveMode();
  const performanceMode = useSettingsStore((state) =>
    Boolean(state.getValue('core.appearance.performanceMode')),
  );
  const reducedMotion = powerSave || performanceMode;
  const activeRouter = routerProp ?? router;
  useEffect(() => {
    mountNavigationRouter(activeRouter);
  }, [activeRouter]);

  const queryClient = queryClientProp ?? defaultQueryClient;

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      <PlatformProvider platform={platform() as Platform}>
        <I18nextProvider i18n={i18n}>
          <QueryClientProvider client={queryClient}>
            <QueryCacheTrim client={queryClient} />
            <RouterProvider router={activeRouter} />
          </QueryClientProvider>
        </I18nextProvider>
      </PlatformProvider>
    </MotionConfig>
  );
};

export default App;
