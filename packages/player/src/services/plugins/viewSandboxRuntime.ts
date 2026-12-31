import { createViewSandboxApi } from './viewSandboxApi';
import {
  createViewSandboxBlockedProxy,
  createViewSandboxShadows,
  createViewSandboxWindowShim,
  VIEW_SANDBOX_SHADOW_NAMES,
  wrapViewSandboxPluginSource,
} from './viewSandboxShadow';

export type ViewSandboxPlayback = {
  status: 'playing' | 'paused' | 'stopped';
  seek: number;
  duration: number;
};

export type ViewSandboxConfig = {
  channel: string;
  nonce: string;
  viewId: string;
  exportName: string;
  params: Record<string, string>;
  theme: Record<string, string>;
  playback: ViewSandboxPlayback;
  code: string;
  reactSource: string;
  reactDomSource: string;
};

type ViewSandboxRuntimeHelpers = {
  createViewSandboxApi: typeof createViewSandboxApi;
  createViewSandboxShadows: (scope: Record<string, unknown>) => unknown[];
  wrapViewSandboxPluginSource: (code: string) => string;
};

type RuntimeReact = {
  createElement: (...args: unknown[]) => unknown;
  Fragment: unknown;
  Component: new (props: unknown) => {
    props: Record<string, unknown>;
    state: Record<string, unknown>;
    setState(next: Record<string, unknown>): void;
  };
};

type RuntimeReactDom = {
  createRoot: (element: Element) => {
    render(node: unknown): void;
    unmount(): void;
  };
};

type PendingCall = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: number;
};

export function viewSandboxMain(
  config: ViewSandboxConfig,
  helpers: ViewSandboxRuntimeHelpers,
): void {
  const createIsolationError = (what: string): Error => {
    const error = new Error(`view plugin cannot access ${what}`);
    error.name = 'ViewSandboxIsolationError';
    Object.assign(error, { code: 'plugin-isolation-blocked' });
    return error;
  };

  const createUiModule = (React: RuntimeReact): Record<string, unknown> => {
    const element =
      (tag: string, className: string) => (props: Record<string, unknown>) => {
        const { children, className: extraClass, ...rest } = props;
        return React.createElement(
          tag,
          {
            ...rest,
            className: extraClass
              ? `${className} ${String(extraClass)}`
              : className,
          },
          children,
        );
      };

    const Button = (props: Record<string, unknown>) =>
      React.createElement('button', {
        ...props,
        type: props.type ?? 'button',
        className: props.className
          ? `sonarium-view-button ${String(props.className)}`
          : 'sonarium-view-button',
        children: props.children,
      });
    const Card = element('div', 'sonarium-view-card');
    const Input = element('input', 'sonarium-view-input');
    const Badge = element('span', 'sonarium-view-badge');

    return {
      __esModule: true,
      Button,
      Card,
      Input,
      Badge,
    };
  };

  const scope = globalThis as unknown as Record<string, unknown>;
  const frameWindow = window;
  const parentWindow = frameWindow.parent;
  const nativeAddEventListener = frameWindow.addEventListener.bind(frameWindow);
  const nativeRemoveEventListener =
    frameWindow.removeEventListener.bind(frameWindow);
  const nativeSetTimeout = frameWindow.setTimeout.bind(frameWindow);
  const nativeClearTimeout = frameWindow.clearTimeout.bind(frameWindow);
  const postParent = (message: unknown) => {
    parentWindow.postMessage(message, '*');
  };

  const decodeBase64 = (encoded: string): string => {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  };

  const runInlineScript = (source: string) => {
    const script = document.createElement('script');
    script.textContent = source;
    document.head.appendChild(script);
    script.remove();
  };

  let disposed = false;
  let playback: ViewSandboxPlayback = { ...config.playback };
  const playbackListeners = new Set<(state: ViewSandboxPlayback) => void>();
  const pending = new Map<number, PendingCall>();
  let nextRequestId = 1;
  let root: ReturnType<RuntimeReactDom['createRoot']> | undefined;

  const applyTheme = (nextTheme: Record<string, string>) => {
    const style = document.documentElement.style;
    for (const key of Object.keys(nextTheme)) {
      if (/^[a-z0-9-]+$/.test(key)) {
        style.setProperty(`--${key}`, String(nextTheme[key]));
      }
    }
  };
  applyTheme(config.theme);

  const reportError = (error: unknown) => {
    if (disposed) {
      return;
    }
    const candidate = error as { name?: unknown; message?: unknown } | null;
    const name =
      candidate && typeof candidate.name === 'string'
        ? candidate.name
        : 'Error';
    const rawMessage =
      candidate && typeof candidate.message === 'string'
        ? candidate.message
        : String(error);
    postParent({
      channel: config.channel,
      type: 'error',
      nonce: config.nonce,
      viewId: config.viewId,
      name: name.slice(0, 128),
      message: (rawMessage || 'View plugin error').slice(0, 4096),
    });
  };

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    nativeRemoveEventListener('message', onMessage);
    for (const entry of pending.values()) {
      nativeClearTimeout(entry.timer);
      entry.reject(new Error('View sandbox disposed'));
    }
    pending.clear();
    playbackListeners.clear();
    try {
      root?.unmount();
    } catch {
      // The iframe is being torn down; React cleanup failures are ignored.
    }
  };

  const postCall = (
    domain: string,
    method: string,
    args: unknown[],
  ): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (disposed) {
        reject(new Error('View sandbox disposed'));
        return;
      }
      const requestId = nextRequestId;
      nextRequestId += 1;
      const timer = nativeSetTimeout(() => {
        const entry = pending.get(requestId);
        if (entry) {
          pending.delete(requestId);
          entry.reject(new Error('View sandbox API call timed out'));
        }
      }, 10_000);
      pending.set(requestId, { resolve, reject, timer });
      postParent({
        channel: config.channel,
        type: 'api-call',
        nonce: config.nonce,
        viewId: config.viewId,
        requestId,
        domain,
        method,
        args,
      });
    });

  const api = helpers.createViewSandboxApi(
    postCall,
    () => playback,
    (listener) => {
      playbackListeners.add(listener);
      return () => {
        playbackListeners.delete(listener);
      };
    },
  );

  const onMessage = (event: MessageEvent) => {
    if (disposed || event.source !== parentWindow) {
      return;
    }
    const data = event.data as Record<string, unknown> | null;
    if (
      !data ||
      typeof data !== 'object' ||
      data.channel !== config.channel ||
      data.nonce !== config.nonce
    ) {
      return;
    }
    if (data.type === 'state') {
      if (data.theme && typeof data.theme === 'object') {
        applyTheme(data.theme as Record<string, string>);
      }
      const nextPlayback = data.playback as
        { status?: unknown; seek?: unknown; duration?: unknown } | undefined;
      if (
        nextPlayback &&
        typeof nextPlayback === 'object' &&
        (nextPlayback.status === 'playing' ||
          nextPlayback.status === 'paused' ||
          nextPlayback.status === 'stopped') &&
        typeof nextPlayback.seek === 'number' &&
        Number.isFinite(nextPlayback.seek) &&
        typeof nextPlayback.duration === 'number' &&
        Number.isFinite(nextPlayback.duration)
      ) {
        playback = {
          status: nextPlayback.status,
          seek: nextPlayback.seek,
          duration: nextPlayback.duration,
        };
        for (const listener of Array.from(playbackListeners)) {
          try {
            listener(playback);
          } catch (error) {
            reportError(error);
          }
        }
      }
      return;
    }
    if (data.type === 'api-result') {
      const requestId = data.requestId;
      if (typeof requestId !== 'number') {
        return;
      }
      const entry = pending.get(requestId);
      if (!entry) {
        return;
      }
      pending.delete(requestId);
      nativeClearTimeout(entry.timer);
      if (data.ok) {
        entry.resolve(data.result);
      } else {
        const errorData = data.error as
          { name?: unknown; message?: unknown; code?: unknown } | undefined;
        const error = new Error(
          errorData && typeof errorData.message === 'string'
            ? errorData.message
            : 'View sandbox call failed',
        );
        error.name =
          errorData && typeof errorData.name === 'string'
            ? errorData.name
            : 'ViewSandboxError';
        if (errorData && typeof errorData.code === 'string') {
          Object.assign(error, { code: errorData.code });
        }
        entry.reject(error);
      }
      return;
    }
    if (data.type === 'dispose') {
      dispose();
    }
  };
  nativeAddEventListener('message', onMessage);
  nativeAddEventListener('pagehide', dispose);

  try {
    runInlineScript(decodeBase64(config.reactSource));
    runInlineScript(decodeBase64(config.reactDomSource));
  } catch (error) {
    reportError(error);
    dispose();
    return;
  }

  const React = scope.React as RuntimeReact | undefined;
  const ReactDOM = scope.ReactDOM as RuntimeReactDom | undefined;
  const rootElement = document.getElementById('sonarium-view-root');
  if (!React || !ReactDOM || !rootElement) {
    reportError(new Error('View sandbox runtime failed to initialize'));
    dispose();
    return;
  }

  const createJsxRuntime = () => {
    const jsx = (
      type: unknown,
      props: Record<string, unknown> | null,
      key?: unknown,
    ) => {
      const { children, ...rest } = props ?? {};
      if (key !== undefined) {
        rest.key = key;
      }
      if (children === undefined) {
        return React.createElement(type, rest);
      }
      return React.createElement(
        type,
        rest,
        ...(Array.isArray(children) ? children : [children]),
      );
    };
    return {
      __esModule: true,
      Fragment: React.Fragment,
      jsx,
      jsxs: jsx,
      jsxDEV: jsx,
    };
  };

  const pluginSdkModule = {
    __esModule: true,
    NuclearAPI: class NuclearAPI {},
    NuclearPluginAPI: class NuclearPluginAPI {},
    MissingCapabilityError: class MissingCapabilityError extends Error {},
    useSetting: () => {
      throw createIsolationError('useSetting');
    },
  };

  const modules: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': createJsxRuntime(),
    'react/jsx-dev-runtime': createJsxRuntime(),
    '@nuclearplayer/plugin-sdk': pluginSdkModule,
    '@nuclearplayer/ui': createUiModule(React),
  };

  const requireModule = (id: string): unknown => {
    if (!Object.prototype.hasOwnProperty.call(modules, id)) {
      throw new Error(`Module ${id} not found`);
    }
    return modules[id];
  };

  const nonceKey = config.nonce.replace(/[^a-zA-Z0-9]/g, '');
  const bootstrapKey = `__SONARIUM_VIEW_BOOTSTRAP_${nonceKey}__`;
  const exportsKey = `__SONARIUM_VIEW_EXPORTS_${nonceKey}__`;
  const shadows = helpers.createViewSandboxShadows(scope);
  const wrapperSource = helpers.wrapViewSandboxPluginSource(config.code);
  const pluginScript = `(function () {
  const __bootstrap = globalThis[${JSON.stringify(bootstrapKey)}];
  try { delete globalThis[${JSON.stringify(bootstrapKey)}]; } catch (error) {}
  const __module = { exports: {} };
  const __exports = __module.exports;
  const __result = (${wrapperSource})(
    __module,
    __exports,
    __bootstrap.require,
    ...__bootstrap.shadows
  );
  globalThis[${JSON.stringify(exportsKey)}] = __result;
})();`;

  scope[bootstrapKey] = { require: requireModule, shadows };
  postParent({
    channel: config.channel,
    type: 'ready',
    nonce: config.nonce,
    viewId: config.viewId,
  });
  try {
    runInlineScript(pluginScript);
  } catch (error) {
    delete scope[bootstrapKey];
    reportError(error);
    dispose();
    return;
  }
  delete scope[bootstrapKey];
  const pluginExports = scope[exportsKey];
  delete scope[exportsKey];

  const resolveComponent = (exportName: string): unknown => {
    if (
      pluginExports !== null &&
      (typeof pluginExports === 'object' || typeof pluginExports === 'function')
    ) {
      const record = pluginExports as Record<string, unknown>;
      if (typeof record[exportName] === 'function') {
        return record[exportName];
      }
      if (typeof pluginExports === 'function' && exportName === 'default') {
        return pluginExports;
      }
      const defaultExport = record.default;
      if (defaultExport && typeof defaultExport === 'object') {
        const entry = (defaultExport as Record<string, unknown>)[exportName];
        if (typeof entry === 'function') {
          return entry;
        }
      }
      if (typeof defaultExport === 'function' && exportName === 'default') {
        return defaultExport;
      }
    }
    return undefined;
  };

  const Component = resolveComponent(config.exportName);
  if (typeof Component !== 'function') {
    reportError(new Error(`View export "${config.exportName}" was not found`));
    dispose();
    return;
  }

  class ViewErrorBoundary extends React.Component {
    state: Record<string, unknown> = { failed: false };

    static getDerivedStateFromError() {
      return { failed: true };
    }

    componentDidCatch(error: unknown) {
      reportError(error);
    }

    render(): unknown {
      if (this.state.failed) {
        return null;
      }
      return this.props.children;
    }
  }

  try {
    root = ReactDOM.createRoot(rootElement);
    root.render(
      React.createElement(
        ViewErrorBoundary,
        null,
        React.createElement(Component, {
          params: config.params,
          api,
        }),
      ),
    );
  } catch (error) {
    reportError(error);
    return;
  }

  nativeSetTimeout(() => {
    if (!disposed) {
      postParent({
        channel: config.channel,
        type: 'rendered',
        nonce: config.nonce,
        viewId: config.viewId,
      });
    }
  }, 0);
}

const escapeScriptJson = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

export const buildViewSandboxRuntimeSource = (
  config: ViewSandboxConfig,
): string => `(function () {
"use strict";
const VIEW_SANDBOX_SHADOW_NAMES = ${JSON.stringify(VIEW_SANDBOX_SHADOW_NAMES)};
const createViewSandboxBlockedProxy = ${createViewSandboxBlockedProxy.toString()};
const createViewSandboxWindowShim = ${createViewSandboxWindowShim.toString()};
const createViewSandboxShadows = ${createViewSandboxShadows.toString()};
const wrapViewSandboxPluginSource = ${wrapViewSandboxPluginSource.toString()};
const createViewSandboxApi = ${createViewSandboxApi.toString()};
const helpers = {
  createViewSandboxApi: (postCall, getPlayback, subscribePlayback) =>
    createViewSandboxApi(postCall, getPlayback, subscribePlayback),
  createViewSandboxShadows: (scope) =>
    createViewSandboxShadows(
      scope,
      createViewSandboxBlockedProxy,
      createViewSandboxWindowShim,
      VIEW_SANDBOX_SHADOW_NAMES,
    ),
  wrapViewSandboxPluginSource: (code) =>
    wrapViewSandboxPluginSource(code, VIEW_SANDBOX_SHADOW_NAMES),
};
(${viewSandboxMain.toString()})(${escapeScriptJson(config)}, helpers);
})();`;
