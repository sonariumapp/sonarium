import type { HttpHost } from '@nuclearplayer/plugin-sdk';

import {
  networkAllows,
  parsePluginPermissions,
  PluginCapabilityError,
  type ParsePluginPermissionOptions,
} from './plugins/pluginPermissions';
import { guardOutgoingRequest } from './privacyGuard';

/**
 * Wrap a plugin HTTP host so every `api.Http.fetch` call is logged, passes the
 * strict offline check and stays inside the plugin's declared network scope.
 */
export const createPrivacyHttpHost = (
  pluginId: string,
  host: HttpHost,
  permissions?: readonly string[],
  options?: ParsePluginPermissionOptions,
): HttpHost => {
  const capabilities = parsePluginPermissions(permissions, options);

  return {
    fetch: async (url, init) => {
      if (!networkAllows(capabilities.network, String(url))) {
        throw new PluginCapabilityError(pluginId, 'network');
      }
      guardOutgoingRequest(url, { kind: 'plugin-http', pluginId });
      return host.fetch(url, init);
    },
  };
};
