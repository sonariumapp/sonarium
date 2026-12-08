import type { HttpHost } from '@nuclearplayer/plugin-sdk';

import { guardOutgoingRequest } from './privacyGuard';

/**
 * Wrap a plugin HTTP host so every `api.Http.fetch` call is logged and passes
 * through the strict offline check.
 */
export const createPrivacyHttpHost = (
  pluginId: string,
  host: HttpHost,
): HttpHost => ({
  fetch: async (url, init) => {
    guardOutgoingRequest(url, { kind: 'plugin-http', pluginId });
    return host.fetch(url, init);
  },
});
