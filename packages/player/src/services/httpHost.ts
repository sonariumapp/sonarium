import { invoke } from '@tauri-apps/api/core';

import type {
  HttpHost,
  HttpRequestInit,
  HttpResponseData,
} from '@nuclearplayer/plugin-sdk';

import { Logger } from './logger';
import { isRequestBlocked, StrictOfflineError } from './privacyGuard';
import { describeRequestUrl } from './privacyLog';

// The Monochrome plugin still points at the legacy host, which answers every
// API call with a 308 before the real response. Rewriting to the v2 path cuts
// a redirect and a TLS handshake off every metadata request.
const MONOCHROME_LEGACY_HOST = 'https://tracks.monochrome.st';
const MONOCHROME_API = 'https://apiv2.monochrome.st/default';
const PROVIDER_CACHE_TTL_MS = 5 * 60 * 1000;
const PROVIDER_CACHE_MAX_ENTRIES = 64;
const providerCache = new Map<
  string,
  { expiresAt: number; response: HttpResponseData }
>();

export const clearProviderCache = (): void => {
  providerCache.clear();
};

const rewriteLegacyProviderUrl = (url: string): string => {
  if (!url.startsWith(`${MONOCHROME_LEGACY_HOST}/`)) {
    return url;
  }
  const path = url.slice(MONOCHROME_LEGACY_HOST.length);
  // /track/<id> is the stream endpoint and is handled separately.
  if (path.startsWith('/track/')) {
    return url;
  }
  return `${MONOCHROME_API}${path}`;
};

export const httpHost: HttpHost = {
  fetch: async (
    url: string,
    init?: HttpRequestInit,
  ): Promise<HttpResponseData> => {
    const method = init?.method ?? 'GET';
    const requestUrl = rewriteLegacyProviderUrl(url);
    const cacheable =
      method === 'GET' && requestUrl.startsWith(`${MONOCHROME_API}/`);

    if (cacheable) {
      const cached = providerCache.get(requestUrl);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.response;
      }
      if (cached) {
        providerCache.delete(requestUrl);
      }
    }

    // Enforce strict offline in JS as well as the native flag, so a failed or
    // stale native sync cannot let app/internal requests (lyrics, metadata,
    // personalized feed) leave the device.
    if (isRequestBlocked(requestUrl)) {
      throw new StrictOfflineError(describeRequestUrl(requestUrl).host);
    }

    Logger.http.debug(`${method} ${requestUrl}`);

    const response = await invoke<HttpResponseData>('http_fetch', {
      request: {
        url: requestUrl,
        method,
        headers: init?.headers,
        body: init?.body,
      },
    });

    Logger.http.debug(`${method} ${requestUrl} -> ${response.status}`);

    if (cacheable && response.status >= 200 && response.status < 300) {
      if (providerCache.size >= PROVIDER_CACHE_MAX_ENTRIES) {
        const oldest = providerCache.keys().next().value;
        if (oldest !== undefined) {
          providerCache.delete(oldest);
        }
      }
      providerCache.set(requestUrl, {
        expiresAt: Date.now() + PROVIDER_CACHE_TTL_MS,
        response,
      });
    }

    return response;
  },
};
