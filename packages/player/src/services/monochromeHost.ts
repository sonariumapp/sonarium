import { invoke } from '@tauri-apps/api/core';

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
  // session, search, pick or probe can reach apiv2.monochrome.st.
  if (command !== 'set_challenge_theme') {
    try {
      guardOutgoingRequest(`https://apiv2.monochrome.st/${command}`, {
        kind: 'app-api',
      });
    } catch (error) {
      return Promise.reject(error);
    }
  }
  return invoke<T>(`plugin:sonarium-monochrome|${command}`, args);
};

// The native plugin can block on the Cloudflare challenge. Never leave the
// queue item loading forever if the challenge or the network wedges.
const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('Monochrome playback check timed out')),
      ms,
    );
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

  ensureSession: (): Promise<{ session: string; expires: number }> =>
    withTimeout(invokeMonochrome('ensure_session'), 60_000),

  search: (query: string, maxResults = 10): Promise<MonochromeSearchResult[]> =>
    withTimeout(invokeMonochrome('search', { query, maxResults }), 45_000),

  getStream: (
    trackId: string,
    exclude: string[] = [],
  ): Promise<MonochromeStreamInfo> =>
    withTimeout(invokeMonochrome('get_stream', { trackId, exclude }), 125_000),

  report: (trackId: string, source: string, ok: boolean): Promise<unknown> =>
    withTimeout(invokeMonochrome('report', { trackId, source, ok }), 15_000),
};
