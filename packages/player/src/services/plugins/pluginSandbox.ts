import { Logger } from '../logger';

/**
 * Phase 1 plugin containment.
 *
 * Logic plugins are still evaluated in the webview realm (see
 * docs/plugin-isolation.md). This module stops the trivial escapes: the
 * plugin bundle gets shadowed `window`, `document`, `globalThis`, storage,
 * raw network primitives and `eval`/`Function`, so `window.SonariumAndroid`,
 * `document.cookie`, `localStorage` and `fetch` are not reachable by name.
 *
 * It is not a security boundary against a determined plugin: two realm
 * escapes that do not go through these names are still possible
 * (`({}).constructor.constructor('return globalThis')()` and similar). Those
 * need the worker/iframe host from phases 2-3. Do not describe this as
 * isolation.
 */

export class PluginSandboxError extends Error {
  readonly code = 'plugin-sandbox-blocked';

  constructor(pluginId: string, what: string) {
    super(`plugin ${pluginId} cannot access ${what}`);
    this.name = 'PluginSandboxError';
  }
}

const blocked = (pluginId: string, what: string): never => {
  Logger.plugins.warn(`sandbox blocked ${what} for ${pluginId}`);
  throw new PluginSandboxError(pluginId, what);
};

const throwingProxy = (pluginId: string, what: string): unknown =>
  new Proxy(
    {},
    {
      get: () => blocked(pluginId, what),
      set: () => blocked(pluginId, what),
      has: () => blocked(pluginId, what),
      ownKeys: () => blocked(pluginId, what),
      getOwnPropertyDescriptor: () => blocked(pluginId, what),
      defineProperty: () => blocked(pluginId, what),
      deleteProperty: () => blocked(pluginId, what),
      apply: () => blocked(pluginId, what),
      construct: () => blocked(pluginId, what),
    },
  );

const throwingFunction = (pluginId: string, what: string) =>
  function sandboxBlocked(): never {
    return blocked(pluginId, what);
  };

type WindowAllowlist = Record<string, unknown>;

const WINDOW_ALLOWLIST: WindowAllowlist = {
  setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
  clearTimeout: (...args: Parameters<typeof clearTimeout>) =>
    clearTimeout(...args),
  setInterval: (...args: Parameters<typeof setInterval>) =>
    setInterval(...args),
  clearInterval: (...args: Parameters<typeof clearInterval>) =>
    clearInterval(...args),
  queueMicrotask: (cb: () => void) => queueMicrotask(cb),
  requestAnimationFrame: (cb: FrameRequestCallback) =>
    requestAnimationFrame(cb),
  cancelAnimationFrame: (id: number) => cancelAnimationFrame(id),
  atob: (input: string) => atob(input),
  btoa: (input: string) => btoa(input),
  structuredClone: <T>(value: T): T => structuredClone(value),
  URL,
  URLSearchParams,
  TextEncoder,
  TextDecoder,
  AbortController,
  AbortSignal,
  console,
  crypto: {
    getRandomValues: <T extends ArrayBufferView | null>(array: T): T =>
      crypto.getRandomValues(array as ArrayBufferView) as T,
    randomUUID: () => crypto.randomUUID(),
  },
  performance: {
    now: () => performance.now(),
  },
};

const createWindowShim = (pluginId: string) => {
  const self = {} as WindowAllowlist;
  const proxy = new Proxy(self, {
    get: (_target, prop: string | symbol) => {
      if (typeof prop === 'symbol') {
        return undefined;
      }
      if (prop === 'window' || prop === 'self' || prop === 'globalThis') {
        return proxy;
      }
      if (prop in WINDOW_ALLOWLIST) {
        return WINDOW_ALLOWLIST[prop];
      }
      if (prop === 'location' || prop === 'document' || prop === 'navigator') {
        return blocked(pluginId, `window.${prop}`);
      }
      return blocked(pluginId, `window.${prop}`);
    },
    set: (_target, prop: string | symbol) =>
      blocked(pluginId, `window.${String(prop)}`),
    has: (_target, prop: string | symbol) =>
      typeof prop === 'string' && prop in WINDOW_ALLOWLIST,
    ownKeys: () => Reflect.ownKeys(WINDOW_ALLOWLIST),
    getOwnPropertyDescriptor: (_target, prop: string | symbol) => {
      if (typeof prop === 'string' && prop in WINDOW_ALLOWLIST) {
        return {
          configurable: true,
          enumerable: true,
          value: WINDOW_ALLOWLIST[prop],
        };
      }
      return undefined;
    },
    defineProperty: (_target, prop: string | symbol) =>
      blocked(pluginId, `window.${String(prop)}`),
    deleteProperty: (_target, prop: string | symbol) =>
      blocked(pluginId, `window.${String(prop)}`),
  });
  return proxy;
};

export type PluginSandbox = {
  /** Parameter names to prepend to the plugin function. */
  names: string[];
  /** Values matching [names]; they shadow the realm globals by name. */
  values: unknown[];
};

const SANDBOX_NAMES = [
  'window',
  'self',
  'globalThis',
  'top',
  'parent',
  'frames',
  'document',
  'navigator',
  'location',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'Worker',
  'SharedWorker',
  'importScripts',
  'postMessage',
  'addEventListener',
  'removeEventListener',
  'dispatchEvent',
  'Function',
  'WebAssembly',
  'alert',
  'confirm',
  'prompt',
  'open',
  'print',
] as const;

export const createPluginSandbox = (pluginId: string): PluginSandbox => {
  const windowShim = createWindowShim(pluginId);
  const navigatorShim = Object.freeze({
    userAgent: 'sonarium-plugin',
    language: 'en',
    languages: ['en'],
    onLine: true,
  });
  const values: Record<(typeof SANDBOX_NAMES)[number], unknown> = {
    window: windowShim,
    self: windowShim,
    globalThis: windowShim,
    top: windowShim,
    parent: windowShim,
    frames: windowShim,
    document: throwingProxy(pluginId, 'document'),
    navigator: navigatorShim,
    location: throwingProxy(pluginId, 'location'),
    localStorage: throwingProxy(pluginId, 'localStorage'),
    sessionStorage: throwingProxy(pluginId, 'sessionStorage'),
    indexedDB: throwingProxy(pluginId, 'indexedDB'),
    caches: throwingProxy(pluginId, 'caches'),
    fetch: throwingFunction(pluginId, 'fetch'),
    XMLHttpRequest: throwingFunction(pluginId, 'XMLHttpRequest'),
    WebSocket: throwingFunction(pluginId, 'WebSocket'),
    EventSource: throwingFunction(pluginId, 'EventSource'),
    Worker: throwingFunction(pluginId, 'Worker'),
    SharedWorker: throwingFunction(pluginId, 'SharedWorker'),
    importScripts: throwingFunction(pluginId, 'importScripts'),
    postMessage: throwingFunction(pluginId, 'postMessage'),
    addEventListener: throwingFunction(pluginId, 'addEventListener'),
    removeEventListener: throwingFunction(pluginId, 'removeEventListener'),
    dispatchEvent: throwingFunction(pluginId, 'dispatchEvent'),
    Function: throwingFunction(pluginId, 'Function'),
    WebAssembly: throwingProxy(pluginId, 'WebAssembly'),
    alert: throwingFunction(pluginId, 'alert'),
    confirm: throwingFunction(pluginId, 'confirm'),
    prompt: throwingFunction(pluginId, 'prompt'),
    open: throwingFunction(pluginId, 'window.open'),
    print: throwingFunction(pluginId, 'print'),
  };
  return {
    names: [...SANDBOX_NAMES],
    values: SANDBOX_NAMES.map((name) => values[name]),
  };
};
