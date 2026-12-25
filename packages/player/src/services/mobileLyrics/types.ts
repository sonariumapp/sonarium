import type { Track } from '@nuclearplayer/model';

export type MobileLrcLine = {
  timeSec: number;
  text: string;
};

export type MobileLyricsSource =
  'nuclear' | 'lrclib' | 'netease' | 'kugou' | 'ovh';

export type MobileLyricsResult = {
  source: string;
  synced: boolean;
  instrumental: boolean;
  lines: MobileLrcLine[];
  plainText: string;
  raw: string;
};

export type MobileLyricsTarget = {
  artist: string;
  title: string;
  fullTitle: string;
  artistHint: string;
  durationSec: number;
};

export type MobileLyricsProviderResult = {
  source: string;
  synced: string;
  plain: string;
  instrumental?: boolean;
};

export type MobileLyricsFetchOptions = {
  track: Track;
  preferSynced?: boolean;
  mainProvider?: MobileLyricsSource | 'nuclear';
  fallbackProvider?: MobileLyricsSource | 'none';
  signal?: AbortSignal;
  /** Skip in-memory cache. */
  force?: boolean;
};

export type MobileLyricsProviderFetcher = (
  target: MobileLyricsTarget,
  signal?: AbortSignal,
) => Promise<MobileLyricsProviderResult | null>;

export type LyricsLine = MobileLrcLine;

export type LyricsHttpResponse = {
  status: number;
  body: string;
};

export type LyricsHttpRequestInit = {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
};

export type LyricsHttp = {
  fetch: (
    url: string,
    init?: LyricsHttpRequestInit,
  ) => Promise<LyricsHttpResponse>;
};

export type LyricsLogger = {
  debug?: (message: string) => void;
  warn?: (message: string) => void;
};

export type LyricsTranslationProvider = 'libretranslate';

export type LyricsTranslationOptions = {
  /** Base URL or full `/translate` URL of the LibreTranslate instance. */
  endpoint: string;
  /** Sonarium locale (e.g. `he_IL`) or LibreTranslate language code. */
  targetLanguage: string;
  /** Source locale/code, or `auto` (default) to let LibreTranslate detect it. */
  sourceLanguage?: string;
  apiKey?: string;
  signal?: AbortSignal;
  /** Max lines per `/translate` request. Defaults to 20. */
  batchSize?: number;
};

export type LyricsTranslationInput = Pick<
  MobileLyricsResult,
  'lines' | 'plainText' | 'instrumental'
>;

export type LyricsTranslationResult = {
  provider: LyricsTranslationProvider;
  sourceLanguage: string;
  targetLanguage: string;
  lines: LyricsLine[];
  plainText: string;
  /** False when the input was instrumental/empty, or already in the target language. */
  translated: boolean;
};

export type LyricsTranslationDependencies = {
  http: LyricsHttp;
  logger?: LyricsLogger;
};
