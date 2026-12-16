import { getSetting } from '../stores/settingsStore';
import {
  describeRequestUrl,
  recordPrivacyEntry,
  type PrivacyRequestKind,
} from './privacyLog';

export const STRICT_OFFLINE_SETTING_ID = 'core.privacy.strictOffline';

/**
 * Strict offline enforcement for the JavaScript request boundaries we own:
 * the plugin `api.Http` host (Tauri `http_fetch`), the app's own `ApiClient`,
 * Monochrome's native bridge and the dontkillmyapp fetch.
 *
 * Native requests are enforced by the Rust/Kotlin gates, and WebView artwork
 * URLs are filtered by `services/artwork` before reaching an `<img>` or a
 * media-session/native artwork loader. CSP still allows remote images while
 * strict offline is off, so artwork must go through the artwork helper rather
 * than handing a provider URL straight to an image element.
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

const LOOPBACK_HOSTNAMES = new Set([
  'localhost',
  '0.0.0.0',
  '::',
  '[::]',
  '::1',
  '[::1]',
]);

export const isLoopbackHostname = (hostname: string): boolean => {
  const normalized = hostname.toLowerCase();
  if (LOOPBACK_HOSTNAMES.has(normalized)) {
    return true;
  }
  const bare = normalized.replace(/^\[|\]$/g, '');
  if (bare.startsWith('::ffff:')) {
    const mapped = bare.slice('::ffff:'.length);
    if (mapped.includes('.')) {
      return isLoopbackHostname(mapped);
    }
    // WHATWG URL normalizes ::ffff:127.0.0.1 to ::ffff:7f00:1.
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hex) {
      const high = Number.parseInt(hex[1], 16);
      return high >> 8 === 127;
    }
    return false;
  }
  const parts = normalized.split('.');
  if (parts.length !== 4 || parts[0] !== '127') {
    return false;
  }
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) {
      return false;
    }
    const value = Number(part);
    return value >= 0 && value <= 255;
  });
};

/**
 * Pure policy check shared by the request guard and the artwork/WebView URL
 * filter. It never records or throws, so render-time artwork filtering can use
 * it without side effects.
 */
export const isRequestBlocked = (
  input: string,
  strictOffline = isStrictOfflineEnabled(),
): boolean => {
  if (!strictOffline) {
    return false;
  }
  const location = describeRequestUrl(input);
  return location.isNetwork && !isLoopbackHostname(location.hostname);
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
  const blocked = isRequestBlocked(input);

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
