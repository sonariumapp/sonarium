import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import de_DE from './locales/de_DE.json';
import en_US from './locales/en_US.json';
import es_ES from './locales/es_ES.json';
import fr_FR from './locales/fr_FR.json';
import he_IL from './locales/he_IL.json';
import it_IT from './locales/it_IT.json';
import ja_JP from './locales/ja_JP.json';
import pl_PL from './locales/pl_PL.json';
import pt_BR from './locales/pt_BR.json';
import ru_RU from './locales/ru_RU.json';
import zh_CN from './locales/zh_CN.json';

export const resources = {
  en_US,
  de_DE,
  es_ES,
  fr_FR,
  he_IL,
  it_IT,
  ja_JP,
  pl_PL,
  pt_BR,
  ru_RU,
  zh_CN,
} as const;

export const DEFAULT_LOCALE = 'en_US';
export const supportedLocales: string[] = Object.keys(resources);

// Persisted settings or remote commands may contain an old, malformed, or
// unsupported locale. Match region/case variants when possible and fall back
// to English rather than setting Luxon/DOM to an invalid locale.
export const resolveLocale = (locale: unknown): string => {
  if (typeof locale !== 'string') {
    return DEFAULT_LOCALE;
  }
  const normalized = locale.trim().replace(/-/g, '_');
  if (!normalized) {
    return DEFAULT_LOCALE;
  }
  const lower = normalized.toLowerCase();
  const exact = supportedLocales.find(
    (candidate) => candidate.toLowerCase() === lower,
  );
  if (exact) {
    return exact;
  }
  const base = lower.split('_')[0];
  return (
    supportedLocales.find(
      (candidate) => candidate.toLowerCase().split('_')[0] === base,
    ) ?? DEFAULT_LOCALE
  );
};

const RTL_LANGUAGES = new Set([
  'ar',
  'arc',
  'ckb',
  'dv',
  'fa',
  'he',
  'iw',
  'ps',
  'sd',
  'ug',
  'ur',
  'yi',
]);

export const getLanguageDirection = (locale?: string): 'rtl' | 'ltr' => {
  const resolved = locale ? resolveLocale(locale) : DEFAULT_LOCALE;
  const base = resolved.toLowerCase().split(/[-_]/)[0];
  return RTL_LANGUAGES.has(base) ? 'rtl' : 'ltr';
};

// Keep the document language and direction in sync so screen readers, font
// fallback, hyphenation and RTL layouts follow the selected locale.
const applyDocumentLanguage = (locale: string): void => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale.replaceAll('_', '-');
    document.documentElement.dir = getLanguageDirection(locale);
  }
};

let normalizingLanguage = false;
i18n.on('languageChanged', (locale) => {
  const resolved = resolveLocale(locale);
  if (!normalizingLanguage && resolved !== locale) {
    normalizingLanguage = true;
    void Promise.resolve(i18n.changeLanguage(resolved)).finally(() => {
      normalizingLanguage = false;
    });
    return;
  }
  applyDocumentLanguage(resolved);
});

void i18n
  .use(initReactI18next)
  .init({
    resources,
    lng: DEFAULT_LOCALE,
    fallbackLng: DEFAULT_LOCALE,
    supportedLngs: supportedLocales,
    defaultNS: 'common',
    ns: [
      'common',
      'navigation',
      'history',
      'sources',
      'discovery',
      'favorites',
      'playlists',
      'search',
      'artist',
      'album',
      'themes',
      'dashboard',
      'plugins',
      'flatpak',
      'preferences',
      'queue',
      'track',
      'trackTable',
      'pagination',
      'streaming',
      'dsp',
      'playerBar',
      'lyrics',
      'logs',
      'remote',
      'titleBar',
      'changelog',
      'mobile',
    ],
    interpolation: {
      escapeValue: false,
    },
    react: {
      useSuspense: true,
    },
  })
  .then(() => applyDocumentLanguage(resolveLocale(i18n.language)));

export default i18n;
