import { resolveLocale } from '@nuclearplayer/i18n';
import type { LineAnnotation, Lyrics } from '@nuclearplayer/model';

import { httpHost } from './httpHost';
import {
  createLyricsTranslationEngine,
  LyricsTranslationError,
  type LyricsHttp,
  type LyricsLine,
  type LyricsTranslationInput,
  type LyricsTranslationResult,
} from './mobileLyrics';

const abortError = (): DOMException =>
  new DOMException('Aborted', 'AbortError');

/**
 * `httpHost` runs requests natively and has no cancellation channel, so abort
 * is enforced in JS: pre-aborted signals never dispatch, and in-flight
 * promises reject as soon as the signal aborts. Any response that resolves
 * after the abort is ignored.
 */
export const createHttpLyricsClient = (): LyricsHttp => ({
  fetch: async (url, init) => {
    const signal = init?.signal;
    if (signal?.aborted) {
      throw abortError();
    }
    const request = httpHost.fetch(url, {
      method: init?.method,
      headers: init?.headers,
      body: init?.body,
    });
    let response;
    try {
      response = await new Promise<Awaited<typeof request>>(
        (resolve, reject) => {
          if (!signal) {
            request.then(resolve, reject);
            return;
          }
          const onAbort = () => reject(abortError());
          signal.addEventListener('abort', onAbort, { once: true });
          request.then(
            (value) => {
              signal.removeEventListener('abort', onAbort);
              resolve(value);
            },
            (error) => {
              signal.removeEventListener('abort', onAbort);
              reject(error);
            },
          );
        },
      );
    } catch (error) {
      if (signal?.aborted) {
        throw abortError();
      }
      throw error;
    }
    if (signal?.aborted) {
      throw abortError();
    }
    return { status: response.status, body: response.body };
  },
});

export const lyricsTranslationEngine = createLyricsTranslationEngine({
  http: createHttpLyricsClient(),
});

export const clearLyricsTranslationCache = (): void => {
  lyricsTranslationEngine.clearCache();
};

const lineText = (line: { segments: Array<{ text?: string }> }): string =>
  line.segments.map((segment) => segment?.text ?? '').join('');

export const toLyricsTranslationInput = (
  lyrics: Lyrics,
): LyricsTranslationInput => {
  if (lyrics.type === 'instrumental') {
    return { lines: [], plainText: '', instrumental: true };
  }
  const lines: LyricsLine[] = lyrics.sections
    .flatMap((section) => section.lines)
    .map((line) => {
      const startMs =
        'startMs' in line && typeof line.startMs === 'number'
          ? line.startMs
          : 0;
      return {
        timeSec: startMs / 1000,
        text: lineText(line),
      };
    });
  return {
    lines,
    plainText: lines.map((line) => line.text).join('\n'),
    instrumental: false,
  };
};

type TranslatableLine = {
  segments: Array<{ text: string }>;
  annotations?: LineAnnotation[];
};

export const applyLyricsTranslation = (
  lyrics: Lyrics,
  translated: LyricsTranslationResult,
): Lyrics => {
  if (!translated.translated || lyrics.type === 'instrumental') {
    return lyrics;
  }

  const language = translated.targetLanguage;
  let lineIndex = 0;
  const annotationFor = (line: TranslatableLine): LineAnnotation[] | null => {
    const sourceText = lineText(line).trim();
    const translatedText = translated.lines[lineIndex]?.text?.trim() ?? '';
    lineIndex += 1;
    if (!sourceText || !translatedText || translatedText === sourceText) {
      return null;
    }
    const otherAnnotations = (line.annotations ?? []).filter(
      (annotation) =>
        !(
          annotation.type === 'translation' && annotation.language === language
        ),
    );
    return [
      ...otherAnnotations,
      { type: 'translation', language, text: translatedText },
    ];
  };
  const translateLines = <T extends TranslatableLine>(lines: T[]): T[] =>
    lines.map((line) => {
      const annotations = annotationFor(line);
      return annotations ? ({ ...line, annotations } as T) : line;
    });

  return {
    ...lyrics,
    sections: lyrics.sections.map((section) => ({
      ...section,
      lines: translateLines(section.lines),
    })),
  } as Lyrics;
};

export type TranslationErrorKind =
  | 'missing-endpoint'
  | 'invalid-endpoint'
  | 'auth'
  | 'rate-limit'
  | 'unsupported-language'
  | 'server'
  | 'network'
  | 'empty'
  | 'unknown';

export const classifyTranslationError = (
  error: unknown,
): TranslationErrorKind => {
  if (!(error instanceof LyricsTranslationError)) {
    return 'unknown';
  }
  if (error.message.includes('endpoint is required')) {
    return 'missing-endpoint';
  }
  if (error.message.includes('endpoint is invalid')) {
    return 'invalid-endpoint';
  }
  if (error.message.includes('empty translation')) {
    return 'empty';
  }
  if (error.status === 401 || error.status === 403) {
    return 'auth';
  }
  if (error.status === 429) {
    return 'rate-limit';
  }
  if (error.status === 400 || error.status === 422) {
    return 'unsupported-language';
  }
  if (typeof error.status === 'number' && error.status >= 500) {
    return 'server';
  }
  if (error.message.includes('request failed')) {
    return 'network';
  }
  return 'unknown';
};

export const resolveTranslationTarget = (language: unknown): string =>
  resolveLocale(language);
