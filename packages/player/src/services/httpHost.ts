import { invoke } from '@tauri-apps/api/core';

import type {
  HttpHost,
  HttpRequestInit,
  HttpResponseData,
} from '@nuclearplayer/plugin-sdk';

import { Logger } from './logger';

// The Monochrome plugin still points at the legacy host, which answers every
// API call with a 308 before the real response. Rewriting to the v2 path cuts
// a redirect and a TLS handshake off every metadata request.
const MONOCHROME_LEGACY_HOST = 'https://tracks.monochrome.st';
const MONOCHROME_API = 'https://apiv2.monochrome.st/default';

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

    return response;
  },
};
