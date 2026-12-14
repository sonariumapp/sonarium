import { Settings } from 'luxon';

import { i18n, resolveLocale } from '@nuclearplayer/i18n';

import { coreSettingsHost } from './settingsHost';

export const changeLanguage = async (locale: string) => {
  const resolved = resolveLocale(locale);
  await i18n.changeLanguage(resolved);
  Settings.defaultLocale = resolved.replaceAll('_', '-');
};

export const applyLanguageFromSettings = async () => {
  const savedLanguage = await coreSettingsHost.get<string>('general.language');
  if (savedLanguage && typeof savedLanguage === 'string') {
    await changeLanguage(savedLanguage);
  }
};

export const initLanguageWatcher = () => {
  coreSettingsHost.subscribe('general.language', (value) => {
    if (value && typeof value === 'string') {
      void changeLanguage(value);
    }
  });
};
