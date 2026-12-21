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

  it('falls back to english for unsupported or malformed locales', async () => {
    await changeLanguage('de_DE');
    await changeLanguage('not-a-real-locale');

    expect(i18n.language).toBe('en_US');
    expect(Settings.defaultLocale).toBe('en-US');
    expect(document.documentElement.lang).toBe('en-US');
    expect(i18n.t('search:noResults')).toBe('No results found');
  });

  it('normalises region variants to a supported locale', async () => {
    await changeLanguage('pt-BR');

    expect(i18n.language).toBe('pt_BR');
    expect(Settings.defaultLocale).toBe('pt-BR');
  });

  it('switches Hebrew to RTL and back to LTR for English', async () => {
    await changeLanguage('he_IL');

    expect(i18n.language).toBe('he_IL');
    expect(Settings.defaultLocale).toBe('he-IL');
    expect(document.documentElement.lang).toBe('he-IL');
    expect(document.documentElement.dir).toBe('rtl');
    expect(i18n.t('common:actions.save')).not.toBe('Save');

    await changeLanguage('en_US');
    expect(document.documentElement.lang).toBe('en-US');
    expect(document.documentElement.dir).toBe('ltr');
  });
});
