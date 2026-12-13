import { Settings } from 'luxon';
import { afterAll, describe, expect, it } from 'vitest';

import { i18n } from '@nuclearplayer/i18n';

import { changeLanguage } from './languageService';

afterAll(async () => {
  await changeLanguage('en_US');
});

describe('changeLanguage', () => {
  it('moves i18n, luxon and the document language to the locale', async () => {
    await changeLanguage('de_DE');

    expect(i18n.language).toBe('de_DE');
    expect(Settings.defaultLocale).toBe('de-DE');
    expect(document.documentElement.lang).toBe('de-DE');
  });

  it('falls back to english for keys a locale is missing', async () => {
    await changeLanguage('de_DE');

    expect(i18n.t('navigation.pluginSettings', { ns: 'preferences' })).toBe(
      'Plugin settings',
    );
  });
});
