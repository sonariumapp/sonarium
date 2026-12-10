import { invoke } from '@tauri-apps/api/core';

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
): Promise<T> => invoke<T>(`plugin:sonarium-monochrome|${command}`, args);

/**
 * Calls the native `sonarium-monochrome` plugin. Session handling and the
 * Cloudflare challenge live on the Kotlin side; this only carries payloads.
 */
export const monochromeHost = {
  ensureSession: (): Promise<{ session: string; expires: number }> =>
    invokeMonochrome('ensure_session'),

  search: (query: string, maxResults = 10): Promise<MonochromeSearchResult[]> =>
    invokeMonochrome('search', { query, maxResults }),

  getStream: (
    trackId: string,
    exclude: string[] = [],
  ): Promise<MonochromeStreamInfo> =>
    invokeMonochrome('get_stream', { trackId, exclude }),

  report: (trackId: string, source: string, ok: boolean): Promise<unknown> =>
    invokeMonochrome('report', { trackId, source, ok }),
};
