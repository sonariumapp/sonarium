import * as vm from 'node:vm';

import type {
  HostToWorkerMessage,
  WorkerToHostMessage,
} from '../../services/plugins/pluginRpc';
import {
  BOOTSTRAP_GLOBAL_KEY,
  buildPluginScriptSource,
  captureSafeWorkerGlobals,
} from '../../services/plugins/pluginWorkerModule';
import {
  createPluginWorkerEndpoint,
  type PluginWorkerEvaluate,
} from '../../services/plugins/pluginWorkerRuntime';

const safeGlobals = captureSafeWorkerGlobals(
  globalThis as unknown as Record<string, unknown>,
);

const createVmGlobals = (): Record<string, unknown> => ({
  URL: safeGlobals.URL,
  URLSearchParams: safeGlobals.URLSearchParams,
  TextEncoder: safeGlobals.TextEncoder,
  TextDecoder: safeGlobals.TextDecoder,
  AbortController: safeGlobals.AbortController,
  AbortSignal: safeGlobals.AbortSignal,
  Headers: safeGlobals.Headers,
  Request: safeGlobals.Request,
  Response: safeGlobals.Response,
  Blob: safeGlobals.Blob,
  crypto: safeGlobals.crypto,
  performance: safeGlobals.performance,
  console: safeGlobals.console,
  atob: safeGlobals.atob,
  btoa: safeGlobals.btoa,
  structuredClone: safeGlobals.structuredClone,
  setTimeout: (
    handler: (...args: unknown[]) => void,
    timeout?: number,
    ...args: unknown[]
  ) => safeGlobals.setTimeout(handler, timeout, ...args),
  clearTimeout: (id: unknown) => safeGlobals.clearTimeout(id),
  setInterval: (
    handler: (...args: unknown[]) => void,
    timeout?: number,
    ...args: unknown[]
  ) => safeGlobals.setInterval(handler, timeout, ...args),
  clearInterval: (id: unknown) => safeGlobals.clearInterval(id),
  queueMicrotask: (callback: () => void) =>
    safeGlobals.queueMicrotask(callback),
});

const evaluateInVm: PluginWorkerEvaluate = async ({ code, bootstrap }) => {
  const context = vm.createContext(createVmGlobals(), {
    codeGeneration: { strings: false, wasm: false },
  });
  context[BOOTSTRAP_GLOBAL_KEY] = bootstrap;
  const result = vm.runInContext(buildPluginScriptSource(code), context, {
    timeout: 5000,
  });
  return result as Record<string, unknown>;
};

/**
 * Test stand-in for the browser module Worker. It runs the real worker
 * runtime endpoint in a separate node:vm realm with string code generation
 * disabled (the JS-level equivalent of CSP without unsafe-eval) so tests
 * exercise the same RPC shim and boundary checks without a browser.
 */
class FakePluginWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  private endpoint;
  private terminated = false;

  constructor() {
    this.endpoint = createPluginWorkerEndpoint({
      send: (message: WorkerToHostMessage) => {
        queueMicrotask(() => {
          if (!this.terminated) {
            this.onmessage?.({ data: message });
          }
        });
      },
      safeGlobals,
      evaluate: evaluateInVm,
    });
  }

  postMessage(message: HostToWorkerMessage): void {
    queueMicrotask(() => {
      if (this.terminated) {
        return;
      }
      try {
        this.endpoint.receive(message);
      } catch (error) {
        this.onerror?.({
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });
  }

  terminate(): void {
    this.terminated = true;
    this.endpoint.dispose();
  }
}

export const installFakePluginWorker = (): void => {
  (
    globalThis as unknown as {
      Worker: typeof FakePluginWorker;
    }
  ).Worker = FakePluginWorker;
};
