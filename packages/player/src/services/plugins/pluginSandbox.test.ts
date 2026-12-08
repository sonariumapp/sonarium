import { describe, expect, it } from 'vitest';

import { evaluateModule } from './PluginLoader';
import { createPluginSandbox, PluginSandboxError } from './pluginSandbox';

const load = (code: string) =>
  evaluateModule(code, createPluginSandbox('hostile-plugin')) as Record<
    string,
    () => unknown
  >;

describe('plugin sandbox', () => {
  it('keeps the sdk surface and benign web primitives working', async () => {
    const plugin = load(`
      module.exports = {
        math: () => JSON.stringify({ ok: true }),
        url: () => new URL('https://example.com/a?b=1').hostname,
        encode: () => new TextEncoder().encode('hi').length,
        timer: () => typeof window.setTimeout,
        nested: () => (async () => window.atob('aGk='))(),
      };
    `);

    expect(plugin.math()).toBe('{"ok":true}');
    expect(plugin.url()).toBe('example.com');
    expect(plugin.encode()).toBe(2);
    expect(plugin.timer()).toBe('function');
    await expect(plugin.nested()).resolves.toBe('hi');
  });

  it('blocks the app bridge through window and globalThis', () => {
    const plugin = load(`
      module.exports = {
        viaWindow: () => window.SonariumAndroid.playbackPlay(),
        viaGlobal: () => globalThis.__TAURI_INTERNALS__.invoke('x'),
        viaSelf: () => self.__TAURI__,
      };
    `);

    expect(() => plugin.viaWindow()).toThrow(PluginSandboxError);
    expect(() => plugin.viaGlobal()).toThrow(PluginSandboxError);
    expect(() => plugin.viaSelf()).toThrow(PluginSandboxError);
  });

  it('blocks document, storage, cookies and navigation', () => {
    const plugin = load(`
      module.exports = {
        cookie: () => document.cookie,
        local: () => localStorage.getItem('token'),
        session: () => sessionStorage.getItem('token'),
        idle: () => indexedDB.open('x'),
        nav: () => window.location.href,
        open: () => window.open('https://example.com'),
      };
    `);

    for (const key of Object.keys(plugin)) {
      expect(() => plugin[key]()).toThrow(PluginSandboxError);
    }
  });

  it('blocks raw network primitives so requests go through api.Http', () => {
    const plugin = load(`
      module.exports = {
        direct: () => fetch('https://example.com'),
        xhr: () => new XMLHttpRequest(),
        socket: () => new WebSocket('wss://example.com'),
        events: () => new EventSource('https://example.com'),
        worker: () => new Worker('https://example.com/x.js'),
        listen: () => window.addEventListener('message', () => {}),
      };
    `);

    for (const key of Object.keys(plugin)) {
      expect(() => plugin[key]()).toThrow(PluginSandboxError);
    }
  });

  it('blocks dynamic code evaluation', () => {
    const plugin = load(`
      module.exports = {
        construct: () => Function('return globalThis')(),
      };
    `);

    expect(() => plugin.construct()).toThrow(PluginSandboxError);
  });

  it('throws at evaluation time when the module body escapes', () => {
    expect(() =>
      evaluateModule(
        `module.exports = window.SonariumAndroid;`,
        createPluginSandbox('hostile-plugin'),
      ),
    ).toThrow(PluginSandboxError);
  });

  it('leaves the sandbox out for legacy page-context callers', () => {
    const plugin = evaluateModule(
      `module.exports = { hasWindow: () => typeof window !== 'undefined' };`,
    ) as Record<string, () => boolean>;

    expect(plugin.hasWindow()).toBe(true);
  });
});
