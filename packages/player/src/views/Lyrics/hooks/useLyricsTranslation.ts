import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { resolveLocale, useTranslation } from '@nuclearplayer/i18n';
import type { Lyrics } from '@nuclearplayer/model';
import type { AttributedLyrics } from '@nuclearplayer/plugin-sdk';

import { useCoreSetting } from '../../../hooks/useCoreSetting';
import {
  applyLyricsTranslation,
  classifyTranslationError,
  lyricsTranslationEngine,
  toLyricsTranslationInput,
  type TranslationErrorKind,
} from '../../../services/lyricsTranslation';
import { isRequestBlocked } from '../../../services/privacyGuard';

const ERROR_KEYS: Record<TranslationErrorKind, string> = {
  'missing-endpoint': 'translateNoEndpointDescription',
  'invalid-endpoint': 'translateErrors.invalidEndpoint',
  auth: 'translateErrors.auth',
  'rate-limit': 'translateErrors.rateLimit',
  'unsupported-language': 'translateErrors.unsupportedLanguage',
  server: 'translateErrors.server',
  network: 'translateErrors.network',
  empty: 'translateErrors.empty',
  unknown: 'translateErrors.unknown',
};

type TranslationState = {
  language: string;
  lyrics: Lyrics;
};

export const canTranslateLyrics = (
  result: AttributedLyrics | undefined,
): boolean => {
  if (!result || result.lyrics.type === 'instrumental') {
    return false;
  }
  return toLyricsTranslationInput(result.lyrics).lines.some(
    (line) => line.text.trim().length > 0,
  );
};

export const useLyricsTranslation = (
  selectedResult: AttributedLyrics | undefined,
) => {
  const { t, i18n } = useTranslation('lyrics');
  const [endpoint] = useCoreSetting<string>('lyrics.translate.endpoint');
  const [apiKey] = useCoreSetting<string>('lyrics.translate.apiKey');
  const targetLanguage = resolveLocale(i18n.language);
  const [isTranslating, setIsTranslating] = useState(false);
  const [translation, setTranslation] = useState<TranslationState | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsTranslating(false);
    setTranslation(null);
  }, [selectedResult, targetLanguage]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const toggleTranslation = useCallback(async () => {
    if (!canTranslateLyrics(selectedResult) || isTranslating) {
      return;
    }

    if (translation && translation.language === targetLanguage) {
      setTranslation(null);
      return;
    }

    const trimmedEndpoint = String(endpoint ?? '').trim();
    if (!trimmedEndpoint) {
      toast.error(t('translateNoEndpoint'), {
        description: t('translateNoEndpointDescription'),
      });
      return;
    }
    if (isRequestBlocked(trimmedEndpoint)) {
      toast.error(t('translateOffline'), {
        description: t('translateOfflineDescription'),
      });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setIsTranslating(true);
    try {
      const result = await lyricsTranslationEngine.translateLyrics(
        toLyricsTranslationInput(selectedResult!.lyrics),
        {
          endpoint: trimmedEndpoint,
          targetLanguage,
          sourceLanguage: 'auto',
          apiKey: String(apiKey ?? '').trim() || undefined,
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) {
        return;
      }
      if (!result.translated) {
        toast.info(t('translateNothing'));
        return;
      }
      setTranslation({
        language: targetLanguage,
        lyrics: applyLyricsTranslation(selectedResult!.lyrics, result),
      });
    } catch (error) {
      if (
        controller.signal.aborted ||
        (typeof error === 'object' &&
          error !== null &&
          'name' in error &&
          (error as { name?: unknown }).name === 'AbortError')
      ) {
        return;
      }
      const kind = classifyTranslationError(error);
      toast.error(t('translateError'), {
        description: t(ERROR_KEYS[kind]),
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsTranslating(false);
      }
    }
  }, [
    apiKey,
    endpoint,
    isTranslating,
    selectedResult,
    t,
    targetLanguage,
    translation,
  ]);

  const translatedLyrics = useMemo(() => {
    if (!selectedResult || !translation) {
      return undefined;
    }
    if (translation.language !== targetLanguage) {
      return undefined;
    }
    return translation.lyrics;
  }, [selectedResult, targetLanguage, translation]);

  return {
    canTranslate: canTranslateLyrics(selectedResult),
    isTranslating,
    isTranslated: translatedLyrics !== undefined,
    toggleTranslation,
    translatedLyrics,
  };
};
