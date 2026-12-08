import { getSetting } from '../stores/settingsStore';
import {
  describeRequestUrl,
  recordPrivacyEntry,
  type PrivacyRequestKind,
} from './privacyLog';

export const STRICT_OFFLINE_SETTING_ID = 'core.privacy.strictOffline';

/**
 * Strict offline enforcement point.
 *
 * This task only covers the JavaScript boundaries we own: the plugin
 * `api.Http` host (Tauri `http_fetch`) and the app's own `ApiClient`. Those are
 * the paths a plugin or app module uses for JSON and metadata requests.
 *
 * It is not a network-layer gate. Native/Rust networking (Tauri IPC itself),
 * the `<audio>`/WebView media pipeline, stream URLs handed back by providers,
 * and any fetch call that bypasses `api.Http` or `ApiClient` still go straight
 * to the platform. A real strict-offline mode needs a gate in the Rust HTTP
 * client plus a CSP/`connect-src` restriction so every request path is
 * covered instead of a handful of JS helpers.
 */
export class StrictOfflineError extends Error {
  readonly code = 'strict-offline-blocked';

  constructor(host: string) {
    super(`strict offline mode is enabled: blocked request to ${host}`);
    this.name = 'StrictOfflineError';
  }
}

export const isStrictOfflineError = (
  error: unknown,
): error is StrictOfflineError => error instanceof StrictOfflineError;

export const isStrictOfflineEnabled = (): boolean =>
  getSetting(STRICT_OFFLINE_SETTING_ID) === true;

const LOOPBACK_HOSTNAMES = new Set(['localhost', '0.0.0.0', '::1', '[::1]']);

export const isLoopbackHostname = (hostname: string): boolean => {
  const normalized = hostname.toLowerCase();
  if (LOOPBACK_HOSTNAMES.has(normalized)) {
    return true;
  }
  return /^127(?:\.\d{1,3}){3}$/.test(normalized);
};

type RequestContext = {
  kind: PrivacyRequestKind;
  pluginId?: string;
};

/**
 * Record every outgoing request and, when strict offline is on, reject
 * non-loopback network destinations before they are attempted.
 */
export const guardOutgoingRequest = (
  input: string,
  context: RequestContext,
): void => {
  const location = describeRequestUrl(input);
  const blocked =
    isStrictOfflineEnabled() &&
    location.isNetwork &&
    !isLoopbackHostname(location.hostname);

  recordPrivacyEntry({
    host: location.host,
    path: location.path,
    kind: context.kind,
    pluginId: context.pluginId,
    blocked: blocked || undefined,
  });

  if (blocked) {
    throw new StrictOfflineError(location.host);
  }
};
