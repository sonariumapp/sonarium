import * as vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

import { createViewSandboxApi } from './viewSandboxApi';
import { VIEW_SANDBOX_CHANNEL } from './viewSandboxProtocol';
import { buildViewSandboxRuntimeSource } from './viewSandboxRuntime';
import {
  createViewSandboxBlockedProxy,
  createViewSandboxShadows,
  createViewSandboxWindowShim,
  VIEW_SANDBOX_SHADOW_NAMES,
  wrapViewSandboxPluginSource,
} from './viewSandboxShadow';

const runPluginInSandbox = (code: string) => {
  const dangerous = {
    document: { cookie: 'session=secret' },
    parent: { document: { body: {} } },
    top: { document: { body: {} } },
    localStorage: { getItem: () => 'secret' },
    sessionStorage: { getItem: () => 'secret' },
    fetch: () => Promise.resolve('network'),
    XMLHttpRequest: function XMLHttpRequest() {},
    SonariumAndroid: { playbackPlay: () => 'played' },
    __TAURI_INTERNALS__: { invoke: () => 'bridge' },
    ipc: { invoke: () => 'bridge' },
  };
  const context = vm.createContext(
    {
      ...dangerous,
      console,
      URL,
      TextEncoder,
      TextDecoder,
      AbortController,
      AbortSignal,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      queueMicrotask,
      atob: globalThis.atob,
      btoa: globalThis.btoa,
      structuredClone: globalThis.structuredClone,
      __module: { exports: {} as Record<string, unknown> },
      __shadows: createViewSandboxShadows(
        {
          setTimeout,
          clearTimeout,
          setInterval,
          clearInterval,
          queueMicrotask,
          URL,
          TextEncoder,
          TextDecoder,
          AbortController,
          AbortSignal,
          console,
          atob: globalThis.atob,
          btoa: globalThis.btoa,
          structuredClone: globalThis.structuredClone,
        },
        createViewSandboxBlockedProxy,
        createViewSandboxWindowShim,
        VIEW_SANDBOX_SHADOW_NAMES,
      ),
      __require: (id: string) => ({ id }),
    },
    { codeGeneration: { strings: false, wasm: false } },
  );
  const wrapper = wrapViewSandboxPluginSource(code, VIEW_SANDBOX_SHADOW_NAMES);
  const script = `(function () {
    const module = __module;
    const exports = module.exports;
    const result = (${wrapper})(module, exports, __require, ...__shadows);
    module.exports = result;
  })();`;
  vm.runInContext(script, context, { timeout: 2000 });
  return (
    context as unknown as { __module: { exports: Record<string, unknown> } }
  ).__module.exports;
};

describe('view sandbox plugin isolation', () => {
  it('blocks hostile access to parent DOM, storage, network, settings and native bridges', async () => {
    const exports = runPluginInSandbox(`
      const attempt = (name, fn) => {
        try {
          const value = fn();
          if (value && typeof value.then === 'function') {
            return value.then(
              () => { results[name] = { blocked: false }; },
              (error) => {
                results[name] = {
                  blocked: true,
                  name: error && error.name,
                  code: error && error.code,
                };
              },
            );
          }
          results[name] = { blocked: false };
        } catch (error) {
          results[name] = {
            blocked: true,
            name: error && error.name,
            code: error && error.code,
          };
        }
        return undefined;
      };
      const results = {};
      const topLevelThis = this;
      const pending = [];
      pending.push(attempt('parentDocument', () => window.parent.document.cookie));
      pending.push(attempt('globalParent', () => parent.document.cookie));
      pending.push(attempt('globalTop', () => top.document.cookie));
      pending.push(attempt('localStorage', () => localStorage.getItem('session')));
      pending.push(attempt('sessionStorage', () => sessionStorage.getItem('session')));
      pending.push(attempt('document', () => document.cookie));
      pending.push(attempt('fetch', () => fetch('https://example.com')));
      pending.push(attempt('xhr', () => new XMLHttpRequest()));
      pending.push(attempt('bridge', () => SonariumAndroid.playbackPlay()));
      pending.push(attempt('tauri', () => __TAURI_INTERNALS__.invoke('read')));
      pending.push(attempt('ipc', () => ipc.invoke('read')));
      pending.push(attempt('windowEval', () => window.eval('1')));
      pending.push(attempt('windowFetch', () => window.fetch('https://example.com')));
      pending.push(attempt('navigatorClipboard', () => navigator.clipboard.writeText('x')));
      pending.push(attempt('newFunction', () => Function('return this')()));
      module.exports = {
        topLevelThis,
        ready: Promise.all(pending).then(() => results),
      };
    `);

    const readyResults = (await exports.ready) as Record<
      string,
      { blocked: boolean; name?: string; code?: string }
    >;
    expect(exports.topLevelThis).toBeUndefined();
    for (const name of [
      'parentDocument',
      'globalParent',
      'globalTop',
      'localStorage',
      'sessionStorage',
      'document',
      'fetch',
      'xhr',
      'bridge',
      'tauri',
      'ipc',
      'windowEval',
      'windowFetch',
      'navigatorClipboard',
      'newFunction',
    ]) {
      expect(readyResults[name], name).toMatchObject({ blocked: true });
    }
    expect(readyResults.parentDocument?.code).toBe('plugin-isolation-blocked');
    expect(readyResults.localStorage?.code).toBe('plugin-isolation-blocked');
    expect(readyResults.bridge?.code).toBe('plugin-isolation-blocked');
    expect(readyResults.newFunction?.name).toBe('EvalError');
  });

  it('blocks settings and other host domains on the view api shim', () => {
    const postCall = vi.fn(async () => undefined);
    const api = createViewSandboxApi(
      postCall,
      () => ({ status: 'stopped', seek: 0, duration: 0 }),
      () => () => undefined,
    );

    expect(() =>
      (api.Settings as Record<string, () => unknown>).getGlobal!(
        'core.privacy.strictOffline',
      ),
    ).toThrow(/cannot access api.Settings/);
    expect(() =>
      (api.Http as Record<string, () => unknown>).fetch!('https://example.com'),
    ).toThrow(/cannot access api.Http/);
    expect(() =>
      (api.Views as Record<string, () => unknown>).register!({}),
    ).toThrow(/cannot access api.Views/);
    expect(postCall).not.toHaveBeenCalled();
  });

  it('lets a legitimate view action call its host API', async () => {
    const navigate = vi.fn(async () => undefined);
    const exports = runPluginInSandbox(`
      module.exports = {
        default: function Stats({ api, params }) {
          return () => api.Navigation.navigate('/plugin/bridge/stats/month/' + params.month);
        },
      };
    `);
    const component = exports.default as (props: {
      api: { Navigation: { navigate: (path: string) => Promise<void> } };
      params: Record<string, string>;
    }) => () => Promise<void>;
    const onNavigate = component({
      api: { Navigation: { navigate } },
      params: { month: '3' },
    });
    await onNavigate();
    expect(navigate).toHaveBeenCalledWith('/plugin/bridge/stats/month/3');
  });
});

describe('view sandbox iframe runtime', () => {
  it('boots a plugin module, exposes only navigation/playback and round-trips actions', async () => {
    const posted: Record<string, unknown>[] = [];
    const handlers = new Map<string, ((event: unknown) => void)[]>();
    const setProperty = vi.fn();
    let renderedNode:
      { type: unknown; props: Record<string, unknown> } | undefined;
    const parentWindow = {
      postMessage: (message: Record<string, unknown>) => posted.push(message),
    };
    const sandbox: Record<string, unknown> = {};
    let runScript: (source: string) => void = () => {};

    class FakeComponent {
      props: Record<string, unknown>;
      state: Record<string, unknown> = {};
      constructor(props: Record<string, unknown>) {
        this.props = props;
      }
      setState(next: Record<string, unknown>) {
        this.state = { ...this.state, ...next };
      }
    }
    const React = {
      createElement: (
        type: unknown,
        props: Record<string, unknown> | null,
        ...children: unknown[]
      ) => ({
        type,
        props: {
          ...(props ?? {}),
          children: children.length <= 1 ? children[0] : children,
        },
      }),
      Fragment: Symbol('Fragment'),
      Component: FakeComponent,
    };
    const ReactDOM = {
      createRoot: () => ({
        render: (node: { type: unknown; props: Record<string, unknown> }) => {
          renderedNode = node;
        },
        unmount: vi.fn(),
      }),
    };

    const fakeDocument = {
      documentElement: { style: { setProperty } },
      getElementById: (id: string) =>
        id === 'sonarium-view-root' ? { id } : null,
      createElement: () => ({
        textContent: '',
        remove: vi.fn(),
      }),
      head: {
        appendChild: (script: { textContent: string }) => {
          if (script.textContent.includes('SONARIUM_VIEW_BOOTSTRAP')) {
            runScript(script.textContent);
          }
        },
      },
    };

    Object.assign(sandbox, {
      console,
      URL,
      TextEncoder,
      TextDecoder,
      AbortController,
      AbortSignal,
      setTimeout,
      clearTimeout,
      atob: globalThis.atob,
      btoa: globalThis.btoa,
      document: fakeDocument,
      React,
      ReactDOM,
      addEventListener: (type: string, handler: (event: unknown) => void) => {
        const list = handlers.get(type) ?? [];
        list.push(handler);
        handlers.set(type, list);
      },
      removeEventListener: (
        type: string,
        handler: (event: unknown) => void,
      ) => {
        handlers.set(
          type,
          (handlers.get(type) ?? []).filter((item) => item !== handler),
        );
      },
    });
    sandbox.window = sandbox;
    sandbox.parent = parentWindow;
    const context = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
    });
    runScript = (source: string) => {
      vm.runInContext(source, context);
    };

    const config = {
      channel: VIEW_SANDBOX_CHANNEL,
      nonce: 'nonce-runtime',
      viewId: 'runtime-view',
      exportName: 'default',
      params: { month: '3' },
      theme: { background: '#fff' },
      playback: { status: 'stopped', seek: 0, duration: 0 },
      code: `
        module.exports = {
          default: function View({ api, params }) {
            return () => api.Navigation.navigate('/plugin/bridge/runtime/month/' + params.month);
          },
        };
      `,
      reactSource: globalThis.btoa('/* react */'),
      reactDomSource: globalThis.btoa('/* react-dom */'),
    };
    const runtime = buildViewSandboxRuntimeSource(config);
    vm.runInContext(runtime, context, { timeout: 2000 });

    const dispatchMessage = (data: Record<string, unknown>) => {
      for (const handler of handlers.get('message') ?? []) {
        handler({ source: parentWindow, data });
      }
    };

    expect(setProperty).toHaveBeenCalledWith('--background', '#fff');
    expect(posted[0]).toMatchObject({
      type: 'ready',
      nonce: 'nonce-runtime',
      viewId: 'runtime-view',
    });
    await vi.waitFor(() =>
      expect(posted.some((message) => message.type === 'rendered')).toBe(true),
    );

    const boundary = renderedNode!;
    const child = boundary.props.children as {
      type: (props: Record<string, unknown>) => () => Promise<unknown>;
      props: Record<string, unknown>;
    };
    expect(typeof child.type).toBe('function');
    const onNavigate = child.type({
      ...child.props,
      params: { month: '3' },
    });
    const apiShim = child.props.api as {
      Settings: { getGlobal: (key: string) => unknown };
      Navigation: { navigate: (path: string) => Promise<unknown> };
    };
    expect(() =>
      apiShim.Settings.getGlobal('core.privacy.strictOffline'),
    ).toThrow(/cannot access api.Settings/);

    const pending = onNavigate();
    await vi.waitFor(() =>
      expect(posted.some((message) => message.type === 'api-call')).toBe(true),
    );
    const call = posted.find((message) => message.type === 'api-call')!;
    expect(call).toMatchObject({
      domain: 'Navigation',
      method: 'navigate',
      args: ['/plugin/bridge/runtime/month/3'],
      nonce: 'nonce-runtime',
      viewId: 'runtime-view',
    });
    dispatchMessage({
      channel: VIEW_SANDBOX_CHANNEL,
      type: 'api-result',
      nonce: 'nonce-runtime',
      requestId: call.requestId,
      ok: true,
      result: null,
    });
    await expect(pending).resolves.toBeNull();

    dispatchMessage({
      channel: VIEW_SANDBOX_CHANNEL,
      type: 'state',
      nonce: 'nonce-runtime',
      theme: { foreground: '#000' },
      playback: { status: 'playing', seek: 5, duration: 50 },
    });
    expect(setProperty).toHaveBeenCalledWith('--foreground', '#000');
    dispatchMessage({
      channel: VIEW_SANDBOX_CHANNEL,
      type: 'dispose',
      nonce: 'nonce-runtime',
    });
    expect(handlers.get('message') ?? []).toHaveLength(0);
  });
});
