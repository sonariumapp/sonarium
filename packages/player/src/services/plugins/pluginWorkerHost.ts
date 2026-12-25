import type {
  NuclearPluginAPI,
  ProviderDescriptor,
} from '@nuclearplayer/plugin-sdk';

import { releaseDiscordPresenceOwner } from '../discordPresenceHost';
import { Logger } from '../logger';
import {
  deserializePluginError,
  isAllowedPluginApiMethod,
  isAllowedSubscription,
  isPluginApiDomain,
  PLUGIN_HOOK_NAMES,
  serializePluginError,
  toPlainJson,
  toPlainJsonArgs,
  toPlainJsonObject,
  type HostToWorkerMessage,
  type PluginApiDomain,
  type PluginHookName,
  type PluginJsonValue,
  type WorkerPluginHooks,
  type WorkerToHostMessage,
} from './pluginRpc';

export type PluginWorkerHandle = {
  postMessage: (message: HostToWorkerMessage) => void;
  terminate: () => void;
  onMessage: (handler: (message: WorkerToHostMessage) => void) => void;
  onError: (handler: (error: Error) => void) => void;
};

const createDefaultWorker = (): PluginWorkerHandle => {
  if (typeof Worker === 'undefined') {
    throw new Error(
      'Plugin worker host unavailable: Web Workers are not supported in this runtime',
    );
  }
  const worker = new Worker(new URL('./pluginWorker.ts', import.meta.url), {
    type: 'module',
    name: 'sonarium-plugin-worker',
  });
  return {
    postMessage: (message) => worker.postMessage(message),
    terminate: () => worker.terminate(),
    onMessage: (handler) => {
      worker.onmessage = (event: MessageEvent) => {
        handler(event.data as WorkerToHostMessage);
      };
    },
    onError: (handler) => {
      worker.onerror = (event: ErrorEvent) => {
        handler(new Error(event.message || 'Plugin worker error'));
      };
    },
  };
};

const createHostError = (code: string, message: string): Error => {
  const error = new Error(message);
  error.name = 'PluginWorkerHostError';
  Object.assign(error, { code });
  return error;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const PROVIDER_METHOD_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RESERVED_PROVIDER_METHODS = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

const toProviderDescriptor = (value: unknown): unknown => {
  if (value === undefined) {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value.map(toProviderDescriptor);
  }
  if (!isRecord(value)) {
    return value;
  }
  const descriptor: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (typeof value[key] !== 'function') {
      descriptor[key] = value[key];
    }
  }
  return descriptor;
};

export type PluginWorkerHostOptions = {
  pluginId: string;
  code: string;
  api?: NuclearPluginAPI;
  createWorker?: () => PluginWorkerHandle;
};

export class PluginWorkerHost {
  private readonly pluginId: string;
  private readonly code: string;
  private readonly api?: NuclearPluginAPI;
  private readonly createWorker: () => PluginWorkerHandle;
  private worker?: PluginWorkerHandle;
  private nextRequestId = 1;
  private disposed = false;
  private readonly pending = new Map<
    number,
    {
      resolve: (value: PluginJsonValue | undefined) => void;
      reject: (error: Error) => void;
    }
  >();
  private readonly subscriptions = new Map<number, () => void>();
  private readonly registeredProviders = new Set<string>();

  constructor(options: PluginWorkerHostOptions) {
    this.pluginId = options.pluginId;
    this.code = options.code;
    this.api = options.api;
    this.createWorker = options.createWorker ?? createDefaultWorker;
  }

  async start(): Promise<PluginHookName[]> {
    if (this.worker) {
      throw new Error('Plugin worker already started');
    }
    if (this.disposed) {
      throw new Error('Plugin worker host disposed');
    }
    try {
      const worker = this.createWorker();
      this.worker = worker;
      worker.onMessage((message) => this.handleMessage(message));
      worker.onError((error) => this.handleWorkerError(error));
      const result = await this.request<WorkerPluginHooks>((id) => ({
        type: 'load',
        id,
        pluginId: this.pluginId,
        code: this.code,
      }));
      const hooks = result?.hooks;
      if (!Array.isArray(hooks)) {
        throw new Error('Plugin worker returned invalid hook metadata');
      }
      const validHooks = hooks.filter(
        (hook): hook is PluginHookName =>
          typeof hook === 'string' &&
          (PLUGIN_HOOK_NAMES as readonly string[]).includes(hook),
      );
      return validHooks;
    } catch (error) {
      await this.dispose();
      throw error;
    }
  }

  async invokeHook(hook: PluginHookName): Promise<void> {
    await this.request<undefined>((id) => ({
      type: 'invoke-hook',
      id,
      hook,
    }));
  }

  async invokeProvider(
    providerId: string,
    method: string,
    args: unknown[],
  ): Promise<unknown> {
    const rpcArgs = toPlainJsonArgs(args, `provider ${providerId}.${method}`);
    return this.request((id) => ({
      type: 'invoke-provider',
      id,
      providerId,
      method,
      args: rpcArgs,
    }));
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    const error = new Error('Plugin worker host disposed');
    for (const entry of this.pending.values()) {
      entry.reject(error);
    }
    this.pending.clear();

    for (const unsubscribe of this.subscriptions.values()) {
      try {
        unsubscribe();
      } catch {
        // Best-effort cleanup during teardown.
      }
    }
    this.subscriptions.clear();

    for (const providerId of this.registeredProviders) {
      try {
        this.api?.Providers.unregister(providerId);
      } catch {
        // Best-effort cleanup during teardown.
      }
    }
    this.registeredProviders.clear();
    releaseDiscordPresenceOwner(this.pluginId);

    const worker = this.worker;
    this.worker = undefined;
    try {
      worker?.terminate();
    } catch {
      // Ignore terminate failures during teardown.
    }
  }

  private request<T extends PluginJsonValue | undefined>(
    createMessage: (id: number) => HostToWorkerMessage,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.disposed) {
        reject(new Error('Plugin worker host disposed'));
        return;
      }
      const worker = this.worker;
      if (!worker) {
        reject(new Error('Plugin worker is not started'));
        return;
      }
      const id = this.nextRequestId++;
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      });
      try {
        worker.postMessage(createMessage(id));
      } catch (error) {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private handleWorkerError(error: Error): void {
    Logger.plugins.error(
      `Plugin ${this.pluginId} worker error: ${error.message}`,
    );
    for (const entry of this.pending.values()) {
      entry.reject(error);
    }
    this.pending.clear();
  }

  private handleMessage(message: unknown): void {
    if (this.disposed || !isRecord(message)) {
      return;
    }
    switch (message.type) {
      case 'worker-response': {
        const id = message.id;
        if (typeof id !== 'number') {
          return;
        }
        const entry = this.pending.get(id);
        if (!entry) {
          return;
        }
        this.pending.delete(id);
        if (message.ok === true) {
          entry.resolve(message.result as PluginJsonValue | undefined);
        } else {
          const serialized = message.error;
          if (
            isRecord(serialized) &&
            typeof serialized.message === 'string' &&
            typeof serialized.name === 'string'
          ) {
            entry.reject(
              deserializePluginError({
                name: serialized.name,
                message: serialized.message,
                code:
                  typeof serialized.code === 'string'
                    ? serialized.code
                    : undefined,
              }),
            );
          } else {
            entry.reject(new Error('Plugin worker returned an invalid error'));
          }
        }
        break;
      }
      case 'host-call':
        void this.handleHostCall(message);
        break;
      case 'subscribe':
        this.handleSubscribe(message);
        break;
      case 'unsubscribe': {
        const id = message.subscriptionId;
        if (typeof id !== 'number') {
          return;
        }
        const unsubscribe = this.subscriptions.get(id);
        if (unsubscribe) {
          this.subscriptions.delete(id);
          try {
            unsubscribe();
          } catch {
            // Ignore unsubscribe failures.
          }
        }
        break;
      }
      case 'provider-register':
        this.handleProviderRegister(message);
        break;
      default:
        break;
    }
  }

  private sendResponse(id: number, ok: true, result?: PluginJsonValue): void;
  private sendResponse(
    id: number,
    ok: false,
    error: ReturnType<typeof serializePluginError>,
  ): void;
  private sendResponse(
    id: number,
    ok: boolean,
    payload?: PluginJsonValue | ReturnType<typeof serializePluginError>,
  ): void {
    if (!this.worker) {
      return;
    }
    if (ok) {
      if (payload === undefined) {
        this.worker.postMessage({
          type: 'host-response',
          id,
          ok: true,
        });
      } else {
        this.worker.postMessage({
          type: 'host-response',
          id,
          ok: true,
          result: payload as PluginJsonValue,
        });
      }
    } else {
      this.worker.postMessage({
        type: 'host-response',
        id,
        ok: false,
        error: payload as ReturnType<typeof serializePluginError>,
      });
    }
  }

  private async callHttp(
    domainApi: unknown,
    args: unknown[],
  ): Promise<unknown> {
    if (!isRecord(domainApi) || typeof domainApi.fetch !== 'function') {
      throw createHostError(
        'plugin-rpc-denied',
        'Http.fetch is not available on the host API',
      );
    }
    const fn = domainApi.fetch as (...input: unknown[]) => Promise<unknown>;
    const response = await fn.apply(domainApi, args);
    if (
      !isRecord(response) ||
      typeof response.status !== 'number' ||
      typeof response.text !== 'function'
    ) {
      throw createHostError(
        'plugin-rpc-invalid-result',
        'Host Http.fetch did not return a Response',
      );
    }
    const headers: Record<string, string> = {};
    if (
      isRecord(response.headers) &&
      typeof response.headers.forEach === 'function'
    ) {
      (
        response.headers as {
          forEach: (callback: (value: string, key: string) => void) => void;
        }
      ).forEach((value, key) => {
        headers[key] = value;
      });
    }
    const text = await (response.text as () => Promise<string>).call(response);
    return {
      status: response.status,
      statusText:
        typeof response.statusText === 'string' ? response.statusText : '',
      headers,
      body: text,
    };
  }

  private async handleHostCall(
    message: Record<string, unknown>,
  ): Promise<void> {
    const id = message.id;
    if (typeof id !== 'number') {
      return;
    }
    try {
      if (!this.api) {
        throw createHostError(
          'plugin-host-api-unavailable',
          'Plugin host API is not available',
        );
      }
      const domain = message.domain;
      const method = message.method;
      if (typeof domain !== 'string' || typeof method !== 'string') {
        throw createHostError(
          'plugin-rpc-malformed',
          'Plugin RPC call is malformed',
        );
      }
      if (domain === 'Views') {
        throw createHostError(
          'plugin-view-host-unavailable',
          'Views are unavailable in the plugin worker host; view isolation is phase 3',
        );
      }
      if (
        domain === 'Settings' &&
        (method === 'registerWidget' || method === 'unregisterWidget')
      ) {
        throw createHostError(
          'plugin-widget-host-unavailable',
          'Settings widgets are unavailable in the plugin worker host until view isolation lands',
        );
      }
      if (
        !isPluginApiDomain(domain) ||
        !isAllowedPluginApiMethod(domain, method)
      ) {
        throw createHostError(
          'plugin-rpc-denied',
          `Plugin RPC method ${domain}.${method} is not allowed`,
        );
      }
      const rawArgs = Array.isArray(message.args) ? message.args : [];
      const args = rawArgs.map((arg, index) =>
        toPlainJson(arg, `plugin rpc argument ${index}`),
      );
      const domainApi = (this.api as unknown as Record<string, unknown>)[
        domain as PluginApiDomain
      ];
      if (!domainApi || typeof domainApi !== 'object') {
        throw createHostError(
          'plugin-rpc-denied',
          `Plugin API domain ${domain} is unavailable`,
        );
      }
      const fn = (domainApi as Record<string, unknown>)[method];
      if (typeof fn !== 'function') {
        throw createHostError(
          'plugin-rpc-denied',
          `Plugin API method ${domain}.${method} is unavailable`,
        );
      }

      let rawResult: unknown;
      if (domain === 'Http' && method === 'fetch') {
        rawResult = await this.callHttp(domainApi, args);
      } else {
        rawResult = await Reflect.apply(fn, domainApi, args);
        if (domain === 'Providers' && (method === 'list' || method === 'get')) {
          rawResult = toProviderDescriptor(rawResult);
        }
      }

      if (
        domain === 'Providers' &&
        method === 'unregister' &&
        typeof args[0] === 'string'
      ) {
        this.registeredProviders.delete(args[0]);
      }

      const result = toPlainJson(
        rawResult,
        `host API result ${domain}.${method}`,
      );
      this.sendResponse(id, true, result);
    } catch (error) {
      this.sendResponse(id, false, serializePluginError(error));
    }
  }

  private notifySubscription(
    subscriptionId: number,
    domain: string,
    method: string,
    value: unknown,
  ): void {
    if (this.disposed || !this.worker) {
      return;
    }
    try {
      const plain = toPlainJson(value, `subscription ${domain}.${method}`);
      const message: HostToWorkerMessage =
        plain === undefined
          ? { type: 'subscription-event', subscriptionId }
          : { type: 'subscription-event', subscriptionId, value: plain };
      this.worker.postMessage(message);
    } catch (error) {
      Logger.plugins.warn(
        `Plugin ${this.pluginId} subscription ${domain}.${method} dropped: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private handleSubscribe(message: Record<string, unknown>): void {
    const id = message.id;
    const domain = message.domain;
    const method = message.method;
    if (
      typeof id !== 'number' ||
      typeof domain !== 'string' ||
      typeof method !== 'string'
    ) {
      return;
    }
    try {
      if (!this.api) {
        throw createHostError(
          'plugin-host-api-unavailable',
          'Plugin host API is not available',
        );
      }
      if (!isAllowedSubscription(domain, method)) {
        throw createHostError(
          'plugin-rpc-denied',
          `Plugin subscription ${domain}.${method} is not allowed`,
        );
      }
      const rawArgs = Array.isArray(message.args) ? message.args : [];
      const args = rawArgs.map((arg, index) =>
        toPlainJson(arg, `plugin subscription argument ${index}`),
      );
      const notify = (value: unknown) =>
        this.notifySubscription(id, domain, method, value);
      const key = `${domain}.${method}`;
      let unsubscribe: () => void;
      switch (key) {
        case 'Events.on': {
          if (typeof args[0] !== 'string') {
            throw createHostError(
              'plugin-rpc-malformed',
              'Events.on requires an event name',
            );
          }
          unsubscribe = this.api.Events.on(
            args[0] as Parameters<typeof this.api.Events.on>[0],
            async (payload) => notify(payload),
          );
          break;
        }
        case 'Settings.subscribe': {
          if (typeof args[0] !== 'string') {
            throw createHostError(
              'plugin-rpc-malformed',
              'Settings.subscribe requires a setting id',
            );
          }
          unsubscribe = this.api.Settings.subscribe(args[0], (value) =>
            notify(value),
          );
          break;
        }
        case 'Playback.subscribe':
          unsubscribe = this.api.Playback.subscribe((state) => notify(state));
          break;
        case 'Favorites.subscribe':
          unsubscribe = this.api.Favorites.subscribe((data) => notify(data));
          break;
        case 'Queue.subscribe':
          unsubscribe = this.api.Queue.subscribe((queue) => notify(queue));
          break;
        case 'Queue.subscribeToCurrentItem':
          unsubscribe = this.api.Queue.subscribeToCurrentItem((item) =>
            notify(item),
          );
          break;
        case 'Playlists.subscribe':
          unsubscribe = this.api.Playlists.subscribe((index) => notify(index));
          break;
        case 'Providers.subscribe':
          unsubscribe = this.api.Providers.subscribe(() => notify(undefined));
          break;
        default:
          throw createHostError(
            'plugin-rpc-denied',
            `Plugin subscription ${domain}.${method} is not allowed`,
          );
      }
      this.subscriptions.set(id, unsubscribe);
    } catch (error) {
      Logger.plugins.warn(
        `Plugin ${this.pluginId} subscription ${domain}.${method} failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private handleProviderRegister(message: Record<string, unknown>): void {
    const id = message.id;
    if (typeof id !== 'number') {
      return;
    }
    try {
      if (!this.api) {
        throw createHostError(
          'plugin-host-api-unavailable',
          'Plugin host API is not available',
        );
      }
      const descriptor = toPlainJsonObject(
        message.descriptor,
        'provider descriptor',
      );
      if (
        typeof descriptor.id !== 'string' ||
        descriptor.id.length === 0 ||
        typeof descriptor.kind !== 'string' ||
        descriptor.kind.length === 0 ||
        typeof descriptor.name !== 'string' ||
        descriptor.name.length === 0
      ) {
        throw createHostError(
          'plugin-rpc-malformed',
          'Provider descriptor requires id, kind and name strings',
        );
      }
      if (!Array.isArray(message.methods)) {
        throw createHostError(
          'plugin-rpc-malformed',
          'Provider methods must be an array',
        );
      }
      const methods: string[] = [];
      for (const method of message.methods) {
        if (
          typeof method !== 'string' ||
          !PROVIDER_METHOD_PATTERN.test(method) ||
          RESERVED_PROVIDER_METHODS.has(method)
        ) {
          throw createHostError(
            'plugin-rpc-malformed',
            'Provider method name is invalid',
          );
        }
        methods.push(method);
      }

      const providerId = descriptor.id;
      const hostProvider: Record<string, unknown> = { ...descriptor };
      for (const method of methods) {
        hostProvider[method] = (...args: unknown[]) =>
          this.invokeProvider(providerId, method, args);
      }
      const returned = this.api.Providers.register(
        hostProvider as unknown as ProviderDescriptor,
      );
      this.registeredProviders.add(providerId);
      this.sendResponse(
        id,
        true,
        toPlainJson(
          typeof returned === 'string' ? returned : providerId,
          'provider register result',
        ),
      );
    } catch (error) {
      this.sendResponse(id, false, serializePluginError(error));
    }
  }
}
