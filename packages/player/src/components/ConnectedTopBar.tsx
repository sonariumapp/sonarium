import { useCanGoBack, useRouter } from '@tanstack/react-router';
import { ArrowLeft, ListMusic, Menu } from 'lucide-react';
import { FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import {
  Button,
  Tooltip,
  TopBar,
  TopBarLogo,
  TopBarNavigation,
} from '@nuclearplayer/ui';

import { useAppVersion } from '../hooks/useAppVersion';
import { useCanGoForward } from '../hooks/useCanGoForward';
import { haptic } from '../services/androidMediaBridge';
import { useMobileEnhancementsStore } from '../services/mobileEnhancements';
import { useLayoutStore } from '../stores/layoutStore';
import { useQueueStore } from '../stores/queue/queueStore';
import { blurActiveTextEntry } from '../utils/focus';
import { ConnectedThemeController } from './ConnectedThemeController';
import { JamQrCodeButton } from './JamQrCodeButton';
import { SearchBox } from './SearchBox';

export const ConnectedTopBar: FC = () => {
  const { t: tCommon } = useTranslation('common');
  const { t: tQueue } = useTranslation('queue');
  const router = useRouter();
  const { version } = useAppVersion();
  const canGoBack = useCanGoBack();
  const canGoForward = useCanGoForward();
  const { toggleLeftSidebar, toggleRightSidebar } = useLayoutStore();
  const queueCount = useQueueStore((state) => state.items.length);
  const setNowPlayingOpen = useMobileEnhancementsStore(
    (state) => state.setNowPlayingOpen,
  );
  const setNowPlayingTab = useMobileEnhancementsStore(
    (state) => state.setNowPlayingTab,
  );
  const isAndroid =
    typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
  const openQueue = () => {
    if (isAndroid) {
      setNowPlayingTab('queue');
      setNowPlayingOpen(true);
      return;
    }
    toggleRightSidebar();
  };

  const handleMobileBack = () => {
    // The on-screen back arrow navigates immediately even if a text field is
    // focused; only the system back gesture consumes the first press to blur.
    blurActiveTextEntry();
    const backFn = (window as unknown as { __NUCLEAR_BACK__?: () => boolean })
      .__NUCLEAR_BACK__;
    if (backFn && backFn()) {
      return;
    }
    router.history.back();
  };

  return (
    <TopBar draggable={false}>
      <div className="flex flex-row items-center gap-1.5 md:gap-4">
        <Button
          size="icon"
          variant="text"
          className={isAndroid ? 'size-11' : 'md:hidden'}
          onClick={() => {
            haptic('light');
            toggleLeftSidebar();
          }}
          aria-label="Menu"
        >
          <Menu size={16} />
        </Button>
        <Button
          size="icon"
          variant="text"
          className={isAndroid ? 'size-11' : 'md:hidden'}
          onClick={() => {
            haptic('light');
            handleMobileBack();
          }}
          aria-label={tCommon('actions.back')}
        >
          <ArrowLeft size={16} />
        </Button>
        {!isAndroid && (
          <div className="hidden md:flex">
            <Tooltip
              content={`Sonarium ${version}`}
              side="bottom"
              wrapperClassName="flex items-center"
            >
              <TopBarLogo />
            </Tooltip>
          </div>
        )}
        {!isAndroid && (
          <div className="hidden md:flex">
            <TopBarNavigation
              onBack={() => router.history.back()}
              onForward={() => router.history.forward()}
              canGoBack={canGoBack}
              canGoForward={canGoForward}
            />
          </div>
        )}
      </div>
      <SearchBox />
      <div className="flex flex-row items-center justify-end gap-1.5 md:gap-2">
        {!isAndroid && (
          <div className="hidden md:flex">
            <JamQrCodeButton />
          </div>
        )}
        <ConnectedThemeController />
        <Button
          size="icon"
          variant="text"
          className={isAndroid ? 'relative size-11' : 'relative md:hidden'}
          onClick={() => {
            haptic('light');
            openQueue();
          }}
          aria-label={
            queueCount > 0
              ? `${tQueue('title')} (${queueCount})`
              : tQueue('title')
          }
        >
          <ListMusic size={16} />
          {queueCount > 0 && (
            <span className="bg-primary text-primary-foreground border-border absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full border px-0.5 text-[11px] font-bold">
              {queueCount}
            </span>
          )}
        </Button>
      </div>
    </TopBar>
  );
};
