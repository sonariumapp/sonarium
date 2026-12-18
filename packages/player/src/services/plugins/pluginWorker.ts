import type { HostToWorkerMessage } from './pluginRpc';
import {
  BOOTSTRAP_GLOBAL_KEY,
  buildPluginEsmSource,
  captureSafeWorkerGlobals,
  importModuleSource,
  lockdownWorkerGlobals,
} from './pluginWorkerModule';
import {
  createPluginWorkerEndpoint,
  type PluginWorkerEvaluate,
} from './pluginWorkerRuntime';

type WorkerScope = Record<string, unknown> & {
  postMessage(message: unknown): void;
  addEventListener(type: string, listener: (event: MessageEvent) => void): void;
};

const scope = globalThis as unknown as WorkerScope;

// Capture the native messaging channel and benign primitives before the
// worker global is locked down. The RPC handler keeps these in closures; the
// plugin can only reach them through the typed API shim.
const nativePostMessage = scope.postMessage.bind(scope);
const nativeAddEventListener = scope.addEventListener.bind(scope);
const safeGlobals = captureSafeWorkerGlobals(scope);
lockdownWorkerGlobals(scope);

const evaluate: PluginWorkerEvaluate = async ({ code, bootstrap }) => {
  (scope as Record<string, unknown>)[BOOTSTRAP_GLOBAL_KEY] = bootstrap;
  try {
    const namespace = await importModuleSource(buildPluginEsmSource(code));
    return namespace.default;
  } finally {
    delete (scope as Record<string, unknown>)[BOOTSTRAP_GLOBAL_KEY];
  }
};

const endpoint = createPluginWorkerEndpoint({
  send: (message) => nativePostMessage(message),
  safeGlobals,
  evaluate,
});

nativeAddEventListener('message', (event: MessageEvent) => {
  endpoint.receive(event.data as HostToWorkerMessage);
});
