export const DEFAULT_THEME_ID = 'sonarium:brand';

export const BUILTIN_BASIC_THEME_IDS = [
  DEFAULT_THEME_ID,
  'nuclear:aurora',
  'nuclear:ember',
  'nuclear:lagoon',
  'nuclear:arctic-moss',
  'nuclear:spotify',
  'nuclear:apple-music',
] as const;

export type BuiltinBasicThemeId = (typeof BUILTIN_BASIC_THEME_IDS)[number];
