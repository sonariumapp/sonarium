import { Logger } from '../logger';

export const CAPABILITIES = [
  'library',
  'history',
  'favorites',
  'playlists',
  'downloads',
  'storage',
  'credentials',
  'shell',
  'playback',
  'queue',
  'discord-presence',
] as const;

/**
 * Capabilities that must be explicitly declared in the manifest even for
 * legacy plugins with an empty permission list. Discord presence is invasive
 * and host-mediated, so it never rides the legacy full-access default.
 */
const EXPLICIT_CAPABILITIES = new Set<Capability>(['discord-presence']);

export type Capability = (typeof CAPABILITIES)[number];

export type NetworkPolicy =
  { kind: 'all' } | { kind: 'scoped'; hosts: string[] } | { kind: 'none' };

export type PluginCapabilities = {
  /**
   * Missing or empty permissions keep the legacy full-access contract for
   * existing registry plugins, whose manifests serialize `"permissions": []`.
   * Use `["none"]` to opt into default-deny without granting anything.
   */
  legacy: boolean;
  network: NetworkPolicy;
  grants: Set<string>;
};

export class PluginCapabilityError extends Error {
  readonly code = 'plugin-capability-denied';

  constructor(pluginId: string, capability: string) {
    super(`plugin ${pluginId} did not declare the ${capability} capability`);
    this.name = 'PluginCapabilityError';
  }
}

const hostPattern = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '');

const parseNetworkHosts = (permission: string): string[] =>
  permission
    .slice('network:'.length)
    .split(',')
    .map(hostPattern)
    .filter((host) => host.length > 0);

const isCapabilityDomain = (value: string): value is Capability =>
  (CAPABILITIES as readonly string[]).includes(value);

export const isKnownPermission = (permission: string): boolean => {
  const trimmed = permission.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (trimmed === 'none') {
    return true;
  }
  if (
    trimmed === 'network' ||
    trimmed === 'network:*' ||
    trimmed.startsWith('network:')
  ) {
    if (trimmed.startsWith('network:')) {
      return parseNetworkHosts(trimmed).length > 0;
    }
    return true;
  }
  const domain = trimmed.split(':')[0] ?? trimmed;
  return isCapabilityDomain(domain);
};

export const getUnknownPermissions = (
  permissions?: readonly string[],
): string[] =>
  (permissions ?? [])
    .map((permission) => permission.trim())
    .filter((permission) => permission.length > 0)
    .filter((permission) => !isKnownPermission(permission));

export const parsePluginPermissions = (
  permissions?: readonly string[],
): PluginCapabilities => {
  const declared = (permissions ?? [])
    .map((permission) => permission.trim())
    .filter((permission) => permission.length > 0);

  // Existing marketplace plugins (YouTube, SoundCloud, ...) declare
  // `permissions: []`; keep their legacy access. `["none"]` is non-empty, so
  // it opts into a default-deny capability set with no grants.
  const legacy = declared.length === 0;
  const grants = new Set<string>();
  let unrestricted = legacy;
  let scoped: string[] | null = null;

  for (const permission of declared) {
    if (permission === 'none') {
      continue;
    }
    if (permission === 'network' || permission === 'network:*') {
      unrestricted = true;
      continue;
    }

    if (permission.startsWith('network:')) {
      const hosts = parseNetworkHosts(permission);
      if (hosts.length > 0) {
        scoped ??= [];
        scoped.push(...hosts);
      }
      continue;
    }

    const domain = permission.split(':')[0] ?? permission;
    // "history" and "history:read" both grant the history domain. Unknown
    // permissions stay in the manifest warnings and never grant a domain.
    if (isCapabilityDomain(domain)) {
      grants.add(domain);
    }
  }

  const network: NetworkPolicy = unrestricted
    ? { kind: 'all' }
    : scoped
      ? { kind: 'scoped', hosts: Array.from(new Set(scoped)) }
      : { kind: 'none' };

  return { legacy, network, grants };
};

export const hasCapability = (
  capabilities: PluginCapabilities,
  capability: Capability,
): boolean =>
  EXPLICIT_CAPABILITIES.has(capability)
    ? capabilities.grants.has(capability)
    : capabilities.legacy || capabilities.grants.has(capability);

export const requireUnrestrictedNetwork = (
  pluginId: string,
  capabilities: PluginCapabilities,
): void => {
  if (capabilities.network.kind !== 'all') {
    Logger.plugins.warn(`unrestricted network denied for ${pluginId}`);
    throw new PluginCapabilityError(pluginId, 'network');
  }
};

export const requireCapability = (
  pluginId: string,
  capabilities: PluginCapabilities,
  capability: Capability,
): void => {
  if (!hasCapability(capabilities, capability)) {
    Logger.plugins.warn(`capability ${capability} denied for ${pluginId}`);
    throw new PluginCapabilityError(pluginId, capability);
  }
};

const isLoopback = (host: string): boolean => {
  if (host === 'localhost' || host === '::1' || host === '[::1]') {
    return true;
  }
  const match = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  return (
    match !== null && match.slice(1).every((octet) => Number(octet) <= 255)
  );
};

const hostMatches = (host: string, pattern: string): boolean => {
  if (pattern === host) {
    return true;
  }
  if (pattern.startsWith('*.')) {
    const suffix = pattern.slice(1);
    return host.endsWith(suffix) || host === suffix.slice(1);
  }
  return false;
};

export const networkAllows = (network: NetworkPolicy, url: string): boolean => {
  if (network.kind === 'all') {
    return true;
  }
  if (network.kind === 'none') {
    return false;
  }

  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }

  if (isLoopback(host)) {
    return true;
  }

  return network.hosts.some((pattern) => hostMatches(host, pattern));
};

/**
 * Wrap a host object so every method call needs a declared capability.
 * Property access and non-function values pass through.
 */
export const guardHost = <T extends object>(
  host: T,
  pluginId: string,
  capabilities: PluginCapabilities,
  capability: Capability,
): T =>
  new Proxy(host, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') {
        return value;
      }
      return (...args: unknown[]) => {
        requireCapability(pluginId, capabilities, capability);
        return Reflect.apply(value, target, args);
      };
    },
  });
