import { describe, expect, it } from 'vitest';

import {
  getUnknownPermissions,
  guardHost,
  hasCapability,
  isKnownPermission,
  networkAllows,
  parsePluginPermissions,
  PluginCapabilityError,
  requireUnrestrictedNetwork,
} from './pluginPermissions';

describe('plugin permissions', () => {
  it('treats a missing permission list as legacy full access', () => {
    const capabilities = parsePluginPermissions([]);

    expect(capabilities.legacy).toBe(true);
    expect(capabilities.network).toEqual({ kind: 'all' });
    expect(hasCapability(capabilities, 'history')).toBe(true);
  });

  it('keeps an explicit network grant unrestricted', () => {
    const capabilities = parsePluginPermissions(['network']);

    expect(capabilities.legacy).toBe(false);
    expect(capabilities.network).toEqual({ kind: 'all' });
    expect(hasCapability(capabilities, 'history')).toBe(false);
  });

  it('parses scoped network hosts and wildcards', () => {
    const capabilities = parsePluginPermissions([
      'network:api.example.com, *.music.example, https://cdn.example.com/path, https://api.port.example:8443/v1',
    ]);

    expect(capabilities.network).toEqual({
      kind: 'scoped',
      hosts: [
        'api.example.com',
        '*.music.example',
        'cdn.example.com',
        'api.port.example',
      ],
    });
    expect(
      networkAllows(
        capabilities.network,
        'https://api.port.example:8443/v1/search',
      ),
    ).toBe(true);
    expect(
      networkAllows(capabilities.network, 'https://api.example.com/x'),
    ).toBe(true);
    expect(
      networkAllows(capabilities.network, 'https://a.music.example/x'),
    ).toBe(true);
    expect(networkAllows(capabilities.network, 'https://music.example/x')).toBe(
      true,
    );
    expect(networkAllows(capabilities.network, 'https://evil.example/x')).toBe(
      false,
    );
  });

  it('denies all network when only a data capability is declared', () => {
    const capabilities = parsePluginPermissions(['history']);

    expect(capabilities.network).toEqual({ kind: 'none' });
    expect(networkAllows(capabilities.network, 'https://example.com')).toBe(
      false,
    );
  });

  it('allows loopback for scoped plugins', () => {
    const capabilities = parsePluginPermissions(['network:example.com']);

    expect(networkAllows(capabilities.network, 'http://127.0.0.1:4120/x')).toBe(
      true,
    );
    expect(networkAllows(capabilities.network, 'http://localhost:4120/x')).toBe(
      true,
    );
  });

  it('grants domains from prefixed permissions', () => {
    const capabilities = parsePluginPermissions([
      'library:read',
      'favorites',
      'network:example.com',
    ]);

    expect(hasCapability(capabilities, 'library')).toBe(true);
    expect(hasCapability(capabilities, 'favorites')).toBe(true);
    expect(hasCapability(capabilities, 'history')).toBe(false);
  });

  it('guards host methods behind a capability', () => {
    const capabilities = parsePluginPermissions(['network:example.com']);
    const host = guardHost(
      { read: () => 'value' },
      'demo',
      capabilities,
      'history',
    );

    expect(() => host.read()).toThrow(PluginCapabilityError);
  });

  it('lets legacy plugins use guarded hosts', () => {
    const capabilities = parsePluginPermissions([]);
    const host = guardHost(
      { read: () => 'value' },
      'demo',
      capabilities,
      'history',
    );

    expect(host.read()).toBe('value');
  });

  it('requires an explicit discord-presence declaration even for legacy plugins', () => {
    const legacy = parsePluginPermissions([]);
    expect(hasCapability(legacy, 'discord-presence')).toBe(false);

    const explicit = parsePluginPermissions(['discord-presence']);
    expect(hasCapability(explicit, 'discord-presence')).toBe(true);
    expect(isKnownPermission('discord-presence')).toBe(true);
    expect(isKnownPermission('playback')).toBe(true);
    expect(isKnownPermission('queue')).toBe(true);
  });

  it('requires unrestricted network for yt-dlp', () => {
    expect(() =>
      requireUnrestrictedNetwork(
        'demo',
        parsePluginPermissions(['network:a.com']),
      ),
    ).toThrow(PluginCapabilityError);
    expect(() =>
      requireUnrestrictedNetwork('demo', parsePluginPermissions(['network'])),
    ).not.toThrow();
  });

  it('rejects malformed urls', () => {
    const capabilities = parsePluginPermissions(['network:example.com']);
    expect(networkAllows(capabilities.network, 'not a url')).toBe(false);
  });

  it('keeps legacy full access for empty permission lists used by registry plugins', () => {
    const capabilities = parsePluginPermissions([]);

    expect(capabilities.legacy).toBe(true);
    expect(capabilities.network).toEqual({ kind: 'all' });
    expect(hasCapability(capabilities, 'history')).toBe(true);
  });

  it('opts into default-deny with the none sentinel', () => {
    const capabilities = parsePluginPermissions(['none']);

    expect(capabilities.legacy).toBe(false);
    expect(capabilities.network).toEqual({ kind: 'none' });
    expect(hasCapability(capabilities, 'history')).toBe(false);
    expect(hasCapability(capabilities, 'storage')).toBe(false);
    expect(networkAllows(capabilities.network, 'http://127.0.0.1:4120/x')).toBe(
      false,
    );
    expect(isKnownPermission('none')).toBe(true);
  });

  it('ignores unknown permissions instead of granting anything', () => {
    const capabilities = parsePluginPermissions(['net', 'admin', 'history']);

    expect(hasCapability(capabilities, 'history')).toBe(true);
    expect(hasCapability(capabilities, 'library')).toBe(false);
    expect(capabilities.grants.has('net')).toBe(false);
    expect(capabilities.grants.has('admin')).toBe(false);
  });

  it('recognises known permissions and lists unknown ones', () => {
    expect(isKnownPermission('network')).toBe(true);
    expect(isKnownPermission('network:*')).toBe(true);
    expect(isKnownPermission('network:api.example.com,*.cdn.example')).toBe(
      true,
    );
    expect(isKnownPermission('network:')).toBe(false);
    expect(isKnownPermission('history:read')).toBe(true);
    expect(isKnownPermission('shell')).toBe(true);
    expect(isKnownPermission('net')).toBe(false);
    expect(
      getUnknownPermissions(['network:example.com', 'fs', ' history', 'net']),
    ).toEqual(['fs', 'net']);
  });

  it('does not treat malformed network permissions as loopback grants', () => {
    const capabilities = parsePluginPermissions(['network:']);

    expect(capabilities.network).toEqual({ kind: 'none' });
    expect(networkAllows(capabilities.network, 'http://localhost:4120/x')).toBe(
      false,
    );
  });

  it('only accepts loopback octets in range', () => {
    const capabilities = parsePluginPermissions(['network:example.com']);

    expect(networkAllows(capabilities.network, 'http://127.0.0.1/x')).toBe(
      true,
    );
    expect(networkAllows(capabilities.network, 'http://127.999.0.1/x')).toBe(
      false,
    );
  });
});
