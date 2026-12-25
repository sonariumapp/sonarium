import { LYRICS_USER_AGENT } from './providers';
import type {
  LyricsHttp,
  LyricsLine,
  LyricsTranslationDependencies,
  LyricsTranslationInput,
  LyricsTranslationOptions,
  LyricsTranslationResult,
} from './types';

/** Sonarium UI locales mapped to LibreTranslate language codes. */
export const SONARIUM_TRANSLATION_LANGUAGES = {
  en_US: 'en',
  de_DE: 'de',
  es_ES: 'es',
  fr_FR: 'fr',
  he_IL: 'he',
  it_IT: 'it',
  ja_JP: 'ja',
  pl_PL: 'pl',
  pt_BR: 'pt',
  ru_RU: 'ru',
  zh_CN: 'zh',
} as const satisfies Record<string, string>;

export const DEFAULT_LIBRETRANSLATE_BATCH_SIZE = 20;
export const DEFAULT_LIBRETRANSLATE_CACHE_SIZE = 512;

export class LyricsTranslationError extends Error {
  readonly provider = 'libretranslate';
  readonly status?: number;

  constructor(message: string, options?: { status?: number }) {
    super(message);
    this.name = 'LyricsTranslationError';
    this.status = options?.status;
  }
}

export const toLibreTranslateLanguage = (language: unknown): string => {
  const raw = String(language ?? '').trim();
  if (!raw || raw.toLowerCase() === 'auto') {
    return '';
  }

  const exact = (SONARIUM_TRANSLATION_LANGUAGES as Record<string, string>)[raw];
  if (exact) {
    return exact;
  }

  const normalized = raw.replace(/-/g, '_');
  const localeMatch = Object.entries(SONARIUM_TRANSLATION_LANGUAGES).find(
    ([locale]) => locale.toLowerCase() === normalized.toLowerCase(),
  );
  if (localeMatch) {
    return localeMatch[1];
  }

  return normalized.toLowerCase().split('_')[0] ?? '';
};

const normalizeEndpoint = (endpoint: unknown): string => {
  const base = String(endpoint ?? '').trim();
  if (!base) {
    throw new LyricsTranslationError('LibreTranslate endpoint is required');
  }

  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    throw new LyricsTranslationError('LibreTranslate endpoint is invalid');
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new LyricsTranslationError('LibreTranslate endpoint is invalid');
  }

  const path = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = path.toLowerCase().endsWith('/translate')
    ? path
    : `${path}/translate`;
  return parsed.toString();
};

const hasTranslatableText = (text: string): boolean =>
  /\p{L}|\p{N}/u.test(text);

const isAbortError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'name' in error &&
  (error as { name?: unknown }).name === 'AbortError';

const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
};

type FetchJson = (
  http: LyricsHttp,
  url: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<Record<string, unknown>>;

const fetchLibreTranslate: FetchJson = async (http, url, body, signal) => {
  throwIfAborted(signal);
  let response;
  try {
    response = await http.fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': LYRICS_USER_AGENT,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw error;
    }
    throw new LyricsTranslationError('LibreTranslate request failed');
  }
  throwIfAborted(signal);

  if (response.status < 200 || response.status >= 300) {
    throw new LyricsTranslationError(
      `LibreTranslate returned HTTP ${response.status}`,
      { status: response.status },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(response.body);
  } catch {
    throw new LyricsTranslationError('LibreTranslate returned invalid JSON');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new LyricsTranslationError(
      'LibreTranslate returned an invalid response',
    );
  }

  return parsed as Record<string, unknown>;
};

const requestTranslation = async (
  http: LyricsHttp,
  url: string,
  texts: string[],
  options: {
    sourceLanguage: string;
    targetLanguage: string;
    apiKey?: string;
    signal?: AbortSignal;
  },
): Promise<string[]> => {
  throwIfAborted(options.signal);
  const payload: Record<string, unknown> = {
    q: texts.length === 1 ? texts[0] : texts,
    source: options.sourceLanguage,
    target: options.targetLanguage,
    format: 'text',
  };
  if (options.apiKey) {
    payload.api_key = options.apiKey;
  }

  const data = await fetchLibreTranslate(http, url, payload, options.signal);
  const translated = data.translatedText;

  const translateIndividually = async (): Promise<string[]> => {
    const results: string[] = [];
    for (const text of texts) {
      const [line] = await requestTranslation(http, url, [text], options);
      results.push(line ?? text);
    }
    return results;
  };

  if (Array.isArray(translated)) {
    if (
      translated.length === texts.length &&
      translated.every((item) => typeof item === 'string')
    ) {
      return translated as string[];
    }
    if (texts.length > 1) {
      return translateIndividually();
    }
    throw new LyricsTranslationError(
      'LibreTranslate returned a mismatched line batch',
    );
  }

  if (typeof translated === 'string') {
    if (texts.length === 1) {
      return [translated];
    }
    const lines = translated.split('\n');
    if (lines.length === texts.length) {
      return lines;
    }
    // Some older LibreTranslate setups flatten array input into a single
    // string. Fall back to single-line requests rather than misaligning lines.
    return translateIndividually();
  }

  throw new LyricsTranslationError(
    'LibreTranslate response did not include translatedText',
  );
};

export const createLyricsTranslationEngine = (
  deps: LyricsTranslationDependencies,
  config: { maxCacheEntries?: number } = {},
) => {
  const rawMaxCacheEntries = Number(
    config.maxCacheEntries ?? DEFAULT_LIBRETRANSLATE_CACHE_SIZE,
  );
  const maxCacheEntries =
    rawMaxCacheEntries === Number.POSITIVE_INFINITY
      ? Number.MAX_SAFE_INTEGER
      : Number.isFinite(rawMaxCacheEntries)
        ? Math.max(0, Math.floor(rawMaxCacheEntries))
        : DEFAULT_LIBRETRANSLATE_CACHE_SIZE;
  const cache = new Map<string, string>();

  const cacheKey = (
    url: string,
    sourceLanguage: string,
    targetLanguage: string,
    text: string,
  ): string =>
    `${url}\u0000${sourceLanguage}\u0000${targetLanguage}\u0000${text}`;

  const setCached = (key: string, value: string): void => {
    if (cache.has(key)) {
      cache.delete(key);
    }
    cache.set(key, value);
    while (cache.size > maxCacheEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      cache.delete(oldest);
    }
  };

  const translateLines = async (
    lines: string[],
    context: {
      http: LyricsHttp;
      url: string;
      sourceLanguage: string;
      targetLanguage: string;
      apiKey?: string;
      signal?: AbortSignal;
      batchSize: number;
    },
  ): Promise<{ translated: string[]; performed: boolean }> => {
    const unique = [...new Set(lines.filter(hasTranslatableText))];
    if (unique.length === 0) {
      return { translated: lines.slice(), performed: false };
    }

    const missing: string[] = [];
    for (const text of unique) {
      if (
        !cache.has(
          cacheKey(
            context.url,
            context.sourceLanguage,
            context.targetLanguage,
            text,
          ),
        )
      ) {
        missing.push(text);
      }
    }

    for (let index = 0; index < missing.length; index += context.batchSize) {
      throwIfAborted(context.signal);
      const batch = missing.slice(index, index + context.batchSize);
      const translated = await requestTranslation(
        context.http,
        context.url,
        batch,
        context,
      );
      if (
        translated.length !== batch.length ||
        translated.some((value) => typeof value !== 'string' || !value.trim())
      ) {
        throw new LyricsTranslationError(
          'LibreTranslate returned an empty translation',
        );
      }
      batch.forEach((text, batchIndex) => {
        setCached(
          cacheKey(
            context.url,
            context.sourceLanguage,
            context.targetLanguage,
            text,
          ),
          translated[batchIndex],
        );
      });
    }
    throwIfAborted(context.signal);

    return {
      translated: lines.map((text) => {
        if (!hasTranslatableText(text)) {
          return text;
        }
        return (
          cache.get(
            cacheKey(
              context.url,
              context.sourceLanguage,
              context.targetLanguage,
              text,
            ),
          ) ?? text
        );
      }),
      performed: true,
    };
  };

  const translateLyrics = async (
    lyrics: LyricsTranslationInput,
    options: LyricsTranslationOptions,
  ): Promise<LyricsTranslationResult> => {
    const url = normalizeEndpoint(options.endpoint);
    const targetLanguage = toLibreTranslateLanguage(options.targetLanguage);
    if (!targetLanguage) {
      throw new LyricsTranslationError('Target language is required');
    }

    const requestedSource = String(options.sourceLanguage ?? 'auto').trim();
    const sourceLanguage =
      !requestedSource || requestedSource.toLowerCase() === 'auto'
        ? 'auto'
        : toLibreTranslateLanguage(requestedSource);
    if (!sourceLanguage) {
      throw new LyricsTranslationError('Source language is invalid');
    }

    const inputLines = Array.isArray(lyrics.lines) ? lyrics.lines : [];
    const inputPlainText = String(lyrics.plainText ?? '');
    const unchanged = (): LyricsTranslationResult => ({
      provider: 'libretranslate',
      sourceLanguage,
      targetLanguage,
      lines: inputLines.map((line) => ({ ...line })),
      plainText: inputPlainText,
      translated: false,
    });

    if (
      lyrics.instrumental ||
      (inputLines.length === 0 && !inputPlainText.trim()) ||
      (sourceLanguage !== 'auto' && sourceLanguage === targetLanguage)
    ) {
      return unchanged();
    }

    const rawBatchSize = Number(
      options.batchSize ?? DEFAULT_LIBRETRANSLATE_BATCH_SIZE,
    );
    const batchSize = Number.isNaN(rawBatchSize)
      ? DEFAULT_LIBRETRANSLATE_BATCH_SIZE
      : Math.max(1, Math.min(64, Math.floor(rawBatchSize)));
    const context = {
      http: deps.http,
      url,
      sourceLanguage,
      targetLanguage,
      apiKey: options.apiKey,
      signal: options.signal,
      batchSize,
    };

    if (inputLines.length > 0) {
      const { translated: translatedTexts, performed } = await translateLines(
        inputLines.map((line) => line.text),
        context,
      );
      const translatedLines: LyricsLine[] = inputLines.map((line, index) => ({
        ...line,
        text: translatedTexts[index] ?? line.text,
      }));
      return {
        provider: 'libretranslate',
        sourceLanguage,
        targetLanguage,
        lines: translatedLines,
        plainText: translatedLines.map((line) => line.text).join('\n'),
        translated: performed,
      };
    }

    const plainParts = inputPlainText.replace(/\r\n?/g, '\n').split('\n');
    const { translated: translatedParts, performed } = await translateLines(
      plainParts,
      context,
    );
    return {
      provider: 'libretranslate',
      sourceLanguage,
      targetLanguage,
      lines: [],
      plainText: translatedParts.join('\n'),
      translated: performed,
    };
  };

  return {
    translateLyrics,
    clearCache: (): void => {
      cache.clear();
    },
  };
};
