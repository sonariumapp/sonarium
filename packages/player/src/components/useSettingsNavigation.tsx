import {
  ActivityIcon,
  BlocksIcon,
  KeyboardIcon,
  PaletteIcon,
  ScrollTextIcon,
  SparklesIcon,
} from 'lucide-react';
import { ReactNode } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { SettingsNavigationSection } from '@nuclearplayer/ui';

import { haptic } from '../services/androidMediaBridge';
import { useSettingsModalStore } from '../stores/settingsModalStore';
import { KeyboardShortcuts } from '../views/KeyboardShortcuts';
import { LibraryHealth } from '../views/LibraryHealth/LibraryHealth';
import { Logs } from '../views/Logs/Logs';
import { Plugins } from '../views/Plugins/Plugins';
import { Settings } from '../views/Settings/Settings';
import { useSettingsGroups } from '../views/Settings/useSettingsGroups';
import { Themes } from '../views/Themes/Themes';
import { WhatsNew } from '../views/WhatsNew';

const APP_TABS = [
  {
    id: 'app-plugins',
    labelKey: 'plugins.title',
    icon: <BlocksIcon />,
    view: <Plugins />,
  },
  {
    id: 'themes',
    labelKey: 'themes.title',
    icon: <PaletteIcon />,
    view: <Themes />,
  },
  {
    id: 'whats-new',
    labelKey: 'whats-new.title',
    icon: <SparklesIcon />,
    view: <WhatsNew />,
  },
  {
    id: 'logs',
    labelKey: 'logs.title',
    icon: <ScrollTextIcon />,
    view: <Logs />,
  },
  {
    id: 'library-health',
    labelKey: 'Library health',
    icon: <ActivityIcon />,
    view: <LibraryHealth />,
  },
  {
    id: 'shortcuts',
    labelKey: 'shortcuts.title',
    icon: <KeyboardIcon />,
    view: <KeyboardShortcuts />,
  },
];

type SettingsNavigation = {
  sections: SettingsNavigationSection[];
  content: ReactNode;
};

export const useSettingsNavigation = (): SettingsNavigation => {
  const { t } = useTranslation('preferences');
  const { activeItemId, selectItem } = useSettingsModalStore();
  const settingsGroups = useSettingsGroups();
  const isAndroid =
    typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
  const visibleAppTabs = isAndroid
    ? APP_TABS.filter((tab) => tab.id !== 'shortcuts')
    : APP_TABS;
  // On a phone the Appearance section lives at the top of General, so a
  // separate nav chip just scrolls the same page and costs a row.
  const navigationGroups = isAndroid
    ? settingsGroups.filter((group) => group.name !== 'appearance')
    : settingsGroups;

  const activeTab = visibleAppTabs.find((tab) => tab.id === activeItemId);
  const highlightedItemId = activeItemId ?? navigationGroups[0]?.name ?? null;
  const selectItemWithHaptic = (id: string) => {
    haptic('light');
    selectItem(id);
  };

  return {
    sections: [
      {
        id: 'general',
        label: t('navigation.general'),
        items: navigationGroups.map((group) => ({
          id: group.name,
          label:
            group.name === 'plugins'
              ? t('navigation.pluginSettings')
              : t(`${group.name}.title`, group.name),
        })),
        activeItemId: highlightedItemId,
        onSelect: selectItemWithHaptic,
      },
      {
        id: 'app',
        label: t('navigation.app'),
        items: visibleAppTabs.map((tab) => ({
          id: tab.id,
          label: t(tab.labelKey),
          icon: tab.icon,
        })),
        activeItemId: highlightedItemId,
        onSelect: selectItemWithHaptic,
      },
    ],
    content: activeTab?.view ?? <Settings />,
  };
};
