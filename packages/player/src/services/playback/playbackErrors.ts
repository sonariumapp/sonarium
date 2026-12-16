import type { TFunction } from '@nuclearplayer/i18n';

const STREAMING_PREFIX = 'streaming:';

/**
 * Playback errors arrive in two shapes:
 * - namespaced keys from stream resolution (`streaming:errors.*`)
 * - human-readable messages already localized by SoundProvider / the hifi
 *   layer, or raw error text from the audio engine.
 *
 * Only key-shaped errors are translated. Passing an arbitrary error message to
 * i18next treats it as a key (and can mangle text containing `:` or `.`), so
 * raw messages are returned unchanged.
 */
export const formatPlaybackError = (
  error: string | undefined,
  t: TFunction,
): string | undefined => {
  if (!error) {
    return undefined;
  }
  const trimmed = error.trim();
  if (!trimmed) {
    return undefined;
  }
  if (!trimmed.startsWith(STREAMING_PREFIX)) {
    return trimmed;
  }
  const key = trimmed.slice(STREAMING_PREFIX.length);
  if (!key) {
    return trimmed;
  }
  const translate = t as unknown as (
    lookupKey: string,
    options?: { defaultValue?: string },
  ) => unknown;
  const translated = translate(key, { defaultValue: '' });
  if (
    typeof translated === 'string' &&
    translated.trim() &&
    translated !== key
  ) {
    return translated;
  }
  return trimmed;
};
