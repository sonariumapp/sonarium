export const VIEW_SANDBOX_SHADOW_NAMES = [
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
  'WebTransport',
  'Worker',
  'SharedWorker',
  'importScripts',
  'postMessage',
  'addEventListener',
  'removeEventListener',
  'dispatchEvent',
  'BroadcastChannel',
  'MessageChannel',
  'MessagePort',
  'WebAssembly',
  'FileReader',
  'FileReaderSync',
  'Notification',
  'SonariumAndroid',
  'SonariumChallenge',
  'ipc',
  '__TAURI__',
  '__TAURI_INTERNALS__',
  'alert',
  'confirm',
  'prompt',
  'open',
  'print',
] as const;

export type ViewSandboxShadowName = (typeof VIEW_SANDBOX_SHADOW_NAMES)[number];

export const createViewSandboxBlockedProxy = (what: string): unknown => {
  const blockedAccess = (): never => {
    const error = new Error(`view plugin cannot access ${what}`);
    error.name = 'ViewSandboxIsolationError';
    Object.assign(error, { code: 'plugin-isolation-blocked' });
    throw error;
  };
  const target = function blockedViewAccessFn(): never {
    return blockedAccess();
  };
  return new Proxy(target, {
    get: () => blockedAccess(),
    set: () => blockedAccess(),
    has: () => blockedAccess(),
    ownKeys: () => blockedAccess(),
    getOwnPropertyDescriptor: () => blockedAccess(),
    defineProperty: () => blockedAccess(),
    deleteProperty: () => blockedAccess(),
    apply: () => blockedAccess(),
    construct: () => blockedAccess(),
  });
};

type ShadowScope = Record<string, unknown> & {
  setTimeout?: (
    handler: (...args: unknown[]) => void,
    timeout?: number,
    ...args: unknown[]
  ) => unknown;
  clearTimeout?: (id: unknown) => void;
  setInterval?: (
    handler: (...args: unknown[]) => void,
    timeout?: number,
    ...args: unknown[]
  ) => unknown;
  clearInterval?: (id: unknown) => void;
  queueMicrotask?: (callback: () => void) => void;
  requestAnimationFrame?: (callback: (time: number) => void) => unknown;
  cancelAnimationFrame?: (id: unknown) => void;
  URL?: unknown;
  URLSearchParams?: unknown;
  TextEncoder?: unknown;
  TextDecoder?: unknown;
  AbortController?: unknown;
  AbortSignal?: unknown;
  console?: unknown;
  atob?: (input: string) => string;
  btoa?: (input: string) => string;
  structuredClone?: (value: unknown) => unknown;
  crypto?: {
    getRandomValues?: (array: ArrayBufferView) => ArrayBufferView;
    randomUUID?: () => string;
  };
  performance?: { now?: () => number };
};

export const createViewSandboxWindowShim = (
  scope: ShadowScope,
): Record<string, unknown> => {
  const blockedWindowAccess = (what: string): never => {
    const error = new Error(`view plugin cannot access ${what}`);
    error.name = 'ViewSandboxIsolationError';
    Object.assign(error, { code: 'plugin-isolation-blocked' });
    throw error;
  };

  const createBlocked = (what: string): unknown => {
    const blocked = (): never => blockedWindowAccess(what);
    return new Proxy(
      function blockedViewFn(): never {
        return blocked();
      },
      {
        get: () => blocked(),
        set: () => blocked(),
        has: () => blocked(),
        ownKeys: () => blocked(),
        getOwnPropertyDescriptor: () => blocked(),
        defineProperty: () => blocked(),
        deleteProperty: () => blocked(),
        apply: () => blocked(),
        construct: () => blocked(),
      },
    );
  };

  const allowlist: Record<string, unknown> = {
    setTimeout: (
      handler: (...args: unknown[]) => void,
      timeout?: number,
      ...args: unknown[]
    ) =>
      scope.setTimeout
        ? scope.setTimeout(
            (...inner: unknown[]) => handler.apply(undefined as unknown, inner),
            timeout,
            ...args,
          )
        : undefined,
    clearTimeout: (id: unknown) => scope.clearTimeout?.(id),
    setInterval: (
      handler: (...args: unknown[]) => void,
      timeout?: number,
      ...args: unknown[]
    ) =>
      scope.setInterval
        ? scope.setInterval(
            (...inner: unknown[]) => handler.apply(undefined as unknown, inner),
            timeout,
            ...args,
          )
        : undefined,
    clearInterval: (id: unknown) => scope.clearInterval?.(id),
    queueMicrotask: (callback: () => void) =>
      scope.queueMicrotask?.(() => callback.call(undefined)),
    requestAnimationFrame: (callback: (time: number) => void) =>
      scope.requestAnimationFrame
        ? scope.requestAnimationFrame((time) => callback.call(undefined, time))
        : undefined,
    cancelAnimationFrame: (id: unknown) => scope.cancelAnimationFrame?.(id),
    URL: scope.URL,
    URLSearchParams: scope.URLSearchParams,
    TextEncoder: scope.TextEncoder,
    TextDecoder: scope.TextDecoder,
    AbortController: scope.AbortController,
    AbortSignal: scope.AbortSignal,
    console: scope.console,
    atob: (input: string) => scope.atob?.(input) ?? '',
    btoa: (input: string) => scope.btoa?.(input) ?? '',
    structuredClone: (value: unknown) =>
      scope.structuredClone ? scope.structuredClone(value) : value,
    crypto: {
      getRandomValues: (array: ArrayBufferView) =>
        scope.crypto?.getRandomValues
          ? scope.crypto.getRandomValues(array)
          : array,
      randomUUID: () =>
        scope.crypto?.randomUUID
          ? scope.crypto.randomUUID()
          : '00000000-0000-0000-0000-000000000000',
    },
    performance: {
      now: () => scope.performance?.now?.() ?? 0,
    },
  };

  const proxy = new Proxy(allowlist, {
    get: (_target, prop: string | symbol) => {
      if (typeof prop === 'symbol') {
        return undefined;
      }
      if (prop === 'window' || prop === 'self' || prop === 'globalThis') {
        return proxy;
      }
      if (prop in allowlist) {
        return allowlist[prop];
      }
      return createBlocked(`window.${prop}`);
    },
    set: (_target, prop: string | symbol) =>
      blockedWindowAccess(`window.${String(prop)}`),
    has: (_target, prop: string | symbol) =>
      typeof prop === 'string' && prop in allowlist,
    ownKeys: () => Reflect.ownKeys(allowlist),
    getOwnPropertyDescriptor: (_target, prop: string | symbol) => {
      if (typeof prop === 'string' && prop in allowlist) {
        return {
          configurable: true,
          enumerable: true,
          value: allowlist[prop],
        };
      }
      return undefined;
    },
    defineProperty: (_target, prop: string | symbol) =>
      blockedWindowAccess(`window.${String(prop)}`),
    deleteProperty: (_target, prop: string | symbol) =>
      blockedWindowAccess(`window.${String(prop)}`),
  });
  return proxy;
};

export const createViewSandboxShadows = (
  scope: ShadowScope,
  createBlocked: (what: string) => unknown,
  createWindowShim: (scope: ShadowScope) => Record<string, unknown>,
  shadowNames: readonly string[],
): unknown[] => {
  const windowShim = createWindowShim(scope);
  const navigatorShim = Object.freeze({
    userAgent: 'sonarium-plugin-view',
    language: 'en',
    languages: ['en'],
    onLine: true,
  });
  return shadowNames.map((name) => {
    if (name === 'window' || name === 'self' || name === 'globalThis') {
      return windowShim;
    }
    if (name === 'navigator') {
      return navigatorShim;
    }
    return createBlocked(`globalThis.${name}`);
  });
};

export const wrapViewSandboxPluginSource = (
  code: string,
  shadowNames: readonly string[],
): string =>
  `(function(module, exports, require, ${shadowNames.join(', ')}) {\n"use strict";\n${code}\n;return module.exports;\n})`;
