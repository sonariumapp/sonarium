import { invoke } from '@tauri-apps/api/core';

import { isOfflineBlockedUrl, OfflineError } from './connectivity';
import { guardOutgoingRequest } from './privacyGuard';

export type MonochromeSearchResult = {
  id: string;
  title: string;
  duration: number | null;
  thumbnail: string | null;
  channel: string | null;
};

export type MonochromeStreamInfo = {
  stream_url: string;
  duration: number | null;
  title: string | null;
  container: string | null;
  codec: string | null;
  album: string | null;
  artists: string[];
  album_artists: string[];
  upload_date: string | null;
  source?: string | null;
  rid?: string | null;
  bitrate?: number | null;
  bit_depth?: number | null;
  sample_rate?: number | null;
  lossless?: boolean | null;
};

const invokeMonochrome = <T>(
  command: string,
  args: Record<string, unknown> = {},
): Promise<T> => {
  // The Kotlin plugin owns its own OkHttp client, so the Rust stream-proxy
  // gate never sees these calls. Enforce strict offline here, before the
  // session, search, pick or report can reach the provider hosts.
  if (command !== 'set_challenge_theme') {
    const endpoint =
      command === 'ensure_session'
        ? 'https://api.jukebox.work/session'
        : `https://api.spectrima.org/api/${command}`;
    try {
      guardOutgoingRequest(endpoint, {
        kind: 'app-api',
      });
      if (isOfflineBlockedUrl(endpoint)) {
        throw new OfflineError();
      }
    } catch (error) {
      return Promise.reject(error);
    }
  }
  return invoke<T>(`plugin:sonarium-monochrome|${command}`, args);
};

// The native plugin can block on the Cloudflare challenge. Never leave the
// queue item loading forever if the challenge or the network wedges.
const withTimeout = <T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMessage)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) {
      clearTimeout(timer);
    }
  });
};

/**
 * Calls the native `sonarium-monochrome` plugin. Session handling and the
 * Cloudflare challenge live on the Kotlin side; this only carries payloads.
 */
export type MonochromeChallengeTheme = {
  background: string;
  foreground: string;
  muted: string;
  border: string;
  buttonBackground: string;
  buttonForeground: string;
};

export const monochromeHost = {
  setChallengeTheme: (theme: MonochromeChallengeTheme): Promise<unknown> =>
    invokeMonochrome('set_challenge_theme', { ...theme }),

  // The native challenge covers the load retries and user interaction while
  // Turnstile is visible. Keep these call timeouts above that budget so the
  // JS side never cancels a challenge the user is actively solving.
  ensureSession: (): Promise<{ session: string; expires: number }> =>
    withTimeout(
      invokeMonochrome('ensure_session'),
      180_000,
      'Monochrome playback check timed out',
    ),

  search: (query: string, maxResults = 10): Promise<MonochromeSearchResult[]> =>
    withTimeout(
      invokeMonochrome('search', { query, maxResults }),
      45_000,
      'Monochrome search timed out',
    ),

  getStream: (
    trackId: string,
    exclude: string[] = [],
  ): Promise<MonochromeStreamInfo> =>
    withTimeout(
      invokeMonochrome('get_stream', { trackId, exclude }),
      300_000,
      'Monochrome playback check timed out',
    ),

  report: (trackId: string, source: string, ok: boolean): Promise<unknown> =>
    withTimeout(
      invokeMonochrome('report', { trackId, source, ok }),
      15_000,
      'Monochrome playback report timed out',
    ),
};
