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
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export type NetworkPolicy =
  { kind: 'all' } | { kind: 'scoped'; hosts: string[] } | { kind: 'none' };

export type PluginCapabilities = {
  /** No permissions declared: keep the old plugin contract, but log it. */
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

export const parsePluginPermissions = (
  permissions?: readonly string[],
): PluginCapabilities => {
  const declared = (permissions ?? [])
    .map((permission) => permission.trim())
    .filter((permission) => permission.length > 0);

  const legacy = declared.length === 0;
  const grants = new Set<string>();
  let unrestricted = legacy;
  let scoped: string[] | null = null;

  for (const permission of declared) {
    if (permission === 'network' || permission === 'network:*') {
      unrestricted = true;
      continue;
    }

    if (permission.startsWith('network:')) {
      const hosts = permission
        .slice('network:'.length)
        .split(',')
        .map(hostPattern)
        .filter((host) => host.length > 0);
      scoped ??= [];
      scoped.push(...hosts);
      continue;
    }

    // "history" and "history:read" both grant the history domain.
    grants.add(permission.split(':')[0] ?? permission);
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
): boolean => capabilities.legacy || capabilities.grants.has(capability);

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

const isLoopback = (host: string): boolean =>
  host === 'localhost' ||
  host === '::1' ||
  host === '[::1]' ||
  /^127(?:\.\d{1,3}){3}$/.test(host);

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
