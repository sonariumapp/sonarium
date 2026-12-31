import {
  deserializePluginError,
  PLUGIN_HOOK_NAMES,
  serializePluginError,
  toPlainJson,
  toPlainJsonArgs,
  toPlainJsonObject,
  type HostToWorkerMessage,
  type PluginApiDomain,
  type PluginApiMethod,
  type PluginHookName,
  type PluginJsonObject,
  type PluginJsonValue,
  type PluginLoadRequest,
  type PluginRpcArgs,
  type PluginSubscribeMessage,
  type PluginSubscriptionDomain,
  type WorkerToHostMessage,
} from './pluginRpc';
import {
  createPluginShadowValues,
  type SafeWorkerGlobals,
} from './pluginWorkerModule';

export type PluginModuleBootstrap = {
  require: (id: string) => unknown;
  values: unknown[];
};

export type PluginWorkerEvaluateInput = {
  code: string;
  bootstrap: PluginModuleBootstrap;
};

export type PluginWorkerEvaluate = (
  input: PluginWorkerEvaluateInput,
) => Promise<unknown>;

export type PluginWorkerEndpointOptions = {
  send: (message: WorkerToHostMessage) => void;
  safeGlobals: SafeWorkerGlobals;
  evaluate: PluginWorkerEvaluate;
};

export type PluginWorkerEndpoint = {
  receive: (message: HostToWorkerMessage) => void;
  dispose: () => void;
};

type ProviderRecord = {
  provider: Record<string, unknown>;
  methods: Record<string, (...args: unknown[]) => unknown>;
};

const createUnavailableError = (code: string, message: string): Error => {
  const error = new Error(message);
  error.name = 'PluginWorkerError';
  Object.assign(error, { code });
  return error;
};

const createUiStub = (): unknown => {
  const stub: Record<string, unknown> = {
    __esModule: true,
  };
  const proxy = new Proxy(stub, {
    get: (target, property: string | symbol) => {
      if (property === '__esModule') {
        return true;
      }
      if (typeof property === 'symbol') {
        return undefined;
      }
      if (property in target) {
        return target[property];
      }
      if (property === 'default') {
        return proxy;
      }
      return () => null;
    },
  });
  return proxy;
};

export const createPluginWorkerEndpoint = (
  options: PluginWorkerEndpointOptions,
): PluginWorkerEndpoint => {
  let disposed = false;
  let loaded = false;
  let instance: Record<string, unknown> | null = null;
  let nextId = 1;

  const pending = new Map<
    number,
    {
      resolve: (value: PluginJsonValue | undefined) => void;
      reject: (error: Error) => void;
    }
  >();
  const subscriptions = new Map<number, (value: unknown) => unknown>();
  const providers = new Map<string, ProviderRecord>();

  class NuclearAPI {}
  class MissingCapabilityError extends Error {
    constructor(capability: string, providerName: string) {
      super(
        `Missing capability: Provider "${providerName}" declared capability "${capability}" but does not implement it`,
      );
      this.name = 'MissingCapabilityError';
    }
  }
  class NuclearPluginAPI extends NuclearAPI {}

  const reactStub: Record<string, unknown> = {
    __esModule: true,
    createElement: () => null,
    Fragment: 'Fragment',
    forwardRef: <T>(render: T) => render,
    memo: <T>(component: T) => component,
    useState: (initial: unknown) => [
      typeof initial === 'function' ? (initial as () => unknown)() : initial,
      () => undefined,
    ],
    useEffect: () => undefined,
    useLayoutEffect: () => undefined,
    useMemo: (factory: () => unknown) => factory(),
    useCallback: (callback: unknown) => callback,
    useRef: (value: unknown) => ({ current: value }),
    useContext: () => undefined,
    createContext: (value: unknown) => ({
      _currentValue: value,
      Provider: () => null,
    }),
  };
  const reactModule: Record<string, unknown> = {
    ...reactStub,
    default: reactStub,
  };
  const jsxRuntimeModule: Record<string, unknown> = {
    __esModule: true,
    Fragment: 'Fragment',
    jsx: () => null,
    jsxs: () => null,
    jsxDEV: () => null,
  };
  const uiModule = createUiStub();
  const pluginSdkModule: Record<string, unknown> = {
    NuclearAPI,
    NuclearPluginAPI,
    MissingCapabilityError,
    useSetting: () => {
      throw createUnavailableError(
        'plugin-view-host-unavailable',
        'useSetting is only available to view plugins',
      );
    },
  };

  const createRequire =
    () =>
    (id: string): unknown => {
      switch (id) {
        case '@nuclearplayer/plugin-sdk':
          return pluginSdkModule;
        case '@nuclearplayer/ui':
          return uiModule;
        case 'react':
          return reactModule;
        case 'react/jsx-runtime':
          return jsxRuntimeModule;
        default:
          throw new Error(`Module ${id} not found`);
      }
    };

  const send = (message: WorkerToHostMessage) => {
    if (!disposed) {
      options.send(message);
    }
  };

  const requestHost = (
    createMessage: (id: number) => WorkerToHostMessage,
  ): Promise<PluginJsonValue | undefined> =>
    new Promise((resolve, reject) => {
      if (disposed) {
        reject(new Error('Plugin worker disposed'));
        return;
      }
      const id = nextId++;
      pending.set(id, { resolve, reject });
      try {
        send(createMessage(id));
      } catch (error) {
        pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });

  const callHost = (
    domain: PluginApiDomain,
    method: PluginApiMethod,
    args: unknown[],
  ): Promise<PluginJsonValue | undefined> => {
    let rpcArgs: PluginRpcArgs;
    try {
      rpcArgs = toPlainJsonArgs(args, `${domain}.${method}`);
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
    return requestHost((id) => ({
      type: 'host-call',
      id,
      domain,
      method,
      args: rpcArgs,
    }));
  };

  const subscribeHost = (
    domain: PluginSubscriptionDomain,
    method: string,
    args: unknown[],
    listener: (value: unknown) => unknown,
  ): (() => void) => {
    let rpcArgs: PluginRpcArgs;
    try {
      rpcArgs = toPlainJsonArgs(args, `${domain}.${method}`);
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
    const subscriptionId = nextId++;
    subscriptions.set(subscriptionId, listener);
    const message: PluginSubscribeMessage = {
      type: 'subscribe',
      id: subscriptionId,
      domain,
      method,
      args: rpcArgs,
    };
    send(message);
    return () => {
      if (subscriptions.delete(subscriptionId)) {
        send({ type: 'unsubscribe', subscriptionId });
      }
    };
  };

  const extractProvider = (
    provider: unknown,
  ): {
    id: string;
    descriptor: PluginJsonObject;
    methods: Record<string, (...args: unknown[]) => unknown>;
  } => {
    if (!provider || typeof provider !== 'object') {
      throw new Error('Provider must be an object');
    }
    const record = provider as Record<string, unknown>;
    if (typeof record.id !== 'string' || record.id.length === 0) {
      throw new Error('Provider must have a non-empty string id');
    }
    const metadata: Record<string, unknown> = {};
    const methods: Record<string, (...args: unknown[]) => unknown> = {};
    for (const key of Object.keys(record)) {
      const value = record[key];
      if (typeof value === 'function') {
        methods[key] = value as (...args: unknown[]) => unknown;
      } else if (value !== undefined) {
        metadata[key] = value;
      }
    }
    const descriptor = toPlainJsonObject(
      metadata,
      `provider ${record.id} descriptor`,
    );
    return { id: record.id, descriptor, methods };
  };

  const headersToRecord = (
    headers: unknown,
  ): Record<string, string> | undefined => {
    if (headers === undefined || headers === null) {
      return undefined;
    }
    if (
      typeof options.safeGlobals.Headers === 'function' &&
      headers instanceof options.safeGlobals.Headers
    ) {
      const result: Record<string, string> = {};
      headers.forEach((value, key) => {
        result[key] = value;
      });
      return result;
    }
    if (Array.isArray(headers)) {
      return Object.fromEntries(headers as [string, string][]);
    }
    if (typeof headers === 'object') {
      return headers as Record<string, string>;
    }
    return undefined;
  };

  const normalizeFetchInput = (input: unknown): string => {
    if (typeof input === 'string') {
      return input;
    }
    if (input instanceof options.safeGlobals.URL) {
      return input.toString();
    }
    if (
      input &&
      typeof input === 'object' &&
      typeof (input as { url?: unknown }).url === 'string'
    ) {
      return (input as { url: string }).url;
    }
    return String(input);
  };

  const unsupported = (code: string, message: string): never => {
    throw createUnavailableError(code, message);
  };

  const call = (
    domain: PluginApiDomain,
    method: PluginApiMethod,
    args: unknown[] = [],
  ) => callHost(domain, method, args);

  const apiShim = {
    Settings: {
      register: (defs: unknown) => call('Settings', 'register', [defs]),
      get: (id: unknown) => call('Settings', 'get', [id]),
      set: (id: unknown, value: unknown) =>
        call('Settings', 'set', [id, value]),
      getGlobal: (id: unknown) => call('Settings', 'getGlobal', [id]),
      setGlobal: (id: unknown, value: unknown) =>
        call('Settings', 'setGlobal', [id, value]),
      subscribe: (id: unknown, listener: (value: unknown) => unknown) =>
        subscribeHost('Settings', 'subscribe', [id], listener),
      registerWidget: () =>
        unsupported(
          'plugin-widget-host-unavailable',
          'Settings widgets are unavailable in the plugin worker host until view isolation lands',
        ),
      unregisterWidget: () =>
        unsupported(
          'plugin-widget-host-unavailable',
          'Settings widgets are unavailable in the plugin worker host until view isolation lands',
        ),
    },
    Providers: {
      register: (provider: unknown): string => {
        const extracted = extractProvider(provider);
        providers.set(extracted.id, {
          provider: provider as Record<string, unknown>,
          methods: extracted.methods,
        });
        void requestHost((id) => ({
          type: 'provider-register',
          id,
          descriptor: extracted.descriptor,
          methods: Object.keys(extracted.methods),
        })).catch((error: unknown) => {
          options.safeGlobals.console.error(
            `Failed to register provider ${extracted.id}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        });
        return extracted.id;
      },
      unregister: (id: unknown): boolean => {
        const removed = providers.delete(String(id));
        void call('Providers', 'unregister', [id]).catch(() => undefined);
        return removed;
      },
      list: (kind?: unknown) =>
        call('Providers', 'list', kind === undefined ? [] : [kind]),
      get: (id: unknown, kind: unknown) => call('Providers', 'get', [id, kind]),
      subscribe: (listener: () => unknown) =>
        subscribeHost('Providers', 'subscribe', [], () => listener()),
    },
    Queue: {
      getQueue: () => call('Queue', 'getQueue'),
      getCurrentItem: () => call('Queue', 'getCurrentItem'),
      addToQueue: (tracks: unknown) => call('Queue', 'addToQueue', [tracks]),
      addNext: (tracks: unknown) => call('Queue', 'addNext', [tracks]),
      addAt: (tracks: unknown, index: unknown) =>
        call('Queue', 'addAt', [tracks, index]),
      removeByIds: (ids: unknown) => call('Queue', 'removeByIds', [ids]),
      removeByIndices: (indices: unknown) =>
        call('Queue', 'removeByIndices', [indices]),
      clearQueue: () => call('Queue', 'clearQueue'),
      reorder: (fromIndex: unknown, toIndex: unknown) =>
        call('Queue', 'reorder', [fromIndex, toIndex]),
      updateItemState: (id: unknown, updates: unknown) =>
        call('Queue', 'updateItemState', [id, updates]),
      goToNext: () => call('Queue', 'goToNext'),
      goToPrevious: () => call('Queue', 'goToPrevious'),
      goToIndex: (index: unknown) => call('Queue', 'goToIndex', [index]),
      goToId: (id: unknown) => call('Queue', 'goToId', [id]),
      subscribe: (listener: (queue: unknown) => unknown) =>
        subscribeHost('Queue', 'subscribe', [], listener),
      subscribeToCurrentItem: (listener: (item: unknown) => unknown) =>
        subscribeHost('Queue', 'subscribeToCurrentItem', [], listener),
    },
    Streaming: {
      resolveCandidatesForTrack: (track: unknown) =>
        call('Streaming', 'resolveCandidatesForTrack', [track]),
      resolveStreamForCandidate: (candidate: unknown) =>
        call('Streaming', 'resolveStreamForCandidate', [candidate]),
    },
    Metadata: {
      search: (params: unknown, providerId?: unknown) =>
        call(
          'Metadata',
          'search',
          providerId === undefined ? [params] : [params, providerId],
        ),
      fetchArtistBio: (artistId: unknown, providerId?: unknown) =>
        call(
          'Metadata',
          'fetchArtistBio',
          providerId === undefined ? [artistId] : [artistId, providerId],
        ),
      fetchArtistSocialStats: (artistId: unknown, providerId?: unknown) =>
        call(
          'Metadata',
          'fetchArtistSocialStats',
          providerId === undefined ? [artistId] : [artistId, providerId],
        ),
      fetchArtistAlbums: (artistId: unknown, providerId?: unknown) =>
        call(
          'Metadata',
          'fetchArtistAlbums',
          providerId === undefined ? [artistId] : [artistId, providerId],
        ),
      fetchArtistTopTracks: (artistId: unknown, providerId?: unknown) =>
        call(
          'Metadata',
          'fetchArtistTopTracks',
          providerId === undefined ? [artistId] : [artistId, providerId],
        ),
      fetchArtistPlaylists: (artistId: unknown, providerId?: unknown) =>
        call(
          'Metadata',
          'fetchArtistPlaylists',
          providerId === undefined ? [artistId] : [artistId, providerId],
        ),
      fetchArtistRelatedArtists: (artistId: unknown, providerId?: unknown) =>
        call(
          'Metadata',
          'fetchArtistRelatedArtists',
          providerId === undefined ? [artistId] : [artistId, providerId],
        ),
      fetchAlbumDetails: (albumId: unknown, providerId?: unknown) =>
        call(
          'Metadata',
          'fetchAlbumDetails',
          providerId === undefined ? [albumId] : [albumId, providerId],
        ),
    },
    Http: {
      fetch: async (input: unknown, init?: Record<string, unknown>) => {
        const url = normalizeFetchInput(input);
        const requestInit =
          init && typeof init === 'object'
            ? {
                method:
                  typeof init.method === 'string' ? init.method : undefined,
                headers: headersToRecord(init.headers),
                body: typeof init.body === 'string' ? init.body : undefined,
              }
            : undefined;
        const response = (await call(
          'Http',
          'fetch',
          requestInit === undefined ? [url] : [url, requestInit],
        )) as
          | {
              status: number;
              statusText?: string;
              headers: Record<string, string>;
              body: string;
            }
          | undefined;
        if (!response) {
          throw new Error('Host Http.fetch returned no response');
        }
        const body = response.body;
        const nullBodyStatus =
          response.status === 204 ||
          response.status === 205 ||
          response.status === 304;
        const responseInstance = new options.safeGlobals.Response(
          nullBodyStatus ? null : body,
          {
            status: response.status,
            statusText: response.statusText ?? '',
            headers: response.headers,
          },
        );
        // Community plugins built against the legacy host response read
        // `response.body` as a string, while newer ones use `.text()`/.json()`.
        return new Proxy(responseInstance, {
          get(target, property) {
            if (property === 'body') {
              return body;
            }
            const value = Reflect.get(target, property, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
      },
    },
    Ytdlp: {
      get available() {
        return true;
      },
      search: (query: unknown, maxResults?: unknown) =>
        call(
          'Ytdlp',
          'search',
          maxResults === undefined ? [query] : [query, maxResults],
        ),
      getStream: (url: unknown) => call('Ytdlp', 'getStream', [url]),
      getPlaylist: (url: unknown) => call('Ytdlp', 'getPlaylist', [url]),
    },
    Favorites: {
      getTracks: () => call('Favorites', 'getTracks'),
      getAlbums: () => call('Favorites', 'getAlbums'),
      getArtists: () => call('Favorites', 'getArtists'),
      addTrack: (track: unknown) => call('Favorites', 'addTrack', [track]),
      removeTrack: (source: unknown) =>
        call('Favorites', 'removeTrack', [source]),
      isTrackFavorite: (source: unknown) =>
        call('Favorites', 'isTrackFavorite', [source]),
      addAlbum: (ref: unknown) => call('Favorites', 'addAlbum', [ref]),
      removeAlbum: (source: unknown) =>
        call('Favorites', 'removeAlbum', [source]),
      isAlbumFavorite: (source: unknown) =>
        call('Favorites', 'isAlbumFavorite', [source]),
      addArtist: (ref: unknown) => call('Favorites', 'addArtist', [ref]),
      removeArtist: (source: unknown) =>
        call('Favorites', 'removeArtist', [source]),
      isArtistFavorite: (source: unknown) =>
        call('Favorites', 'isArtistFavorite', [source]),
      subscribe: (listener: (data: unknown) => unknown) =>
        subscribeHost('Favorites', 'subscribe', [], listener),
    },
    Logger: {
      trace: (message: unknown) => {
        void call('Logger', 'log', ['trace', message]).catch(() => undefined);
      },
      debug: (message: unknown) => {
        void call('Logger', 'log', ['debug', message]).catch(() => undefined);
      },
      info: (message: unknown) => {
        void call('Logger', 'log', ['info', message]).catch(() => undefined);
      },
      warn: (message: unknown) => {
        void call('Logger', 'log', ['warn', message]).catch(() => undefined);
      },
      error: (message: unknown) => {
        void call('Logger', 'log', ['error', message]).catch(() => undefined);
      },
      log: (level: unknown, message: unknown) => {
        void call('Logger', 'log', [level, message]).catch(() => undefined);
      },
    },
    Dashboard: {
      fetchTopTracks: (providerId?: unknown) =>
        call(
          'Dashboard',
          'fetchTopTracks',
          providerId === undefined ? [] : [providerId],
        ),
      fetchTopArtists: (providerId?: unknown) =>
        call(
          'Dashboard',
          'fetchTopArtists',
          providerId === undefined ? [] : [providerId],
        ),
      fetchTopAlbums: (providerId?: unknown) =>
        call(
          'Dashboard',
          'fetchTopAlbums',
          providerId === undefined ? [] : [providerId],
        ),
      fetchEditorialPlaylists: (providerId?: unknown) =>
        call(
          'Dashboard',
          'fetchEditorialPlaylists',
          providerId === undefined ? [] : [providerId],
        ),
      fetchNewReleases: (providerId?: unknown) =>
        call(
          'Dashboard',
          'fetchNewReleases',
          providerId === undefined ? [] : [providerId],
        ),
    },
    Discovery: {
      getRecommendations: (
        context: unknown,
        optionsArg: unknown,
        providerId?: unknown,
      ) =>
        call(
          'Discovery',
          'getRecommendations',
          providerId === undefined
            ? [context, optionsArg]
            : [context, optionsArg, providerId],
        ),
    },
    Playback: {
      getState: () => call('Playback', 'getState'),
      play: () => call('Playback', 'play'),
      pause: () => call('Playback', 'pause'),
      stop: () => call('Playback', 'stop'),
      toggle: () => call('Playback', 'toggle'),
      seekTo: (seconds: unknown) => call('Playback', 'seekTo', [seconds]),
      subscribe: (listener: (state: unknown) => unknown) =>
        subscribeHost('Playback', 'subscribe', [], listener),
      getVolume: () => call('Playback', 'getVolume'),
      setVolume: (volume: unknown) => call('Playback', 'setVolume', [volume]),
      isMuted: () => call('Playback', 'isMuted'),
      setMuted: (muted: unknown) => call('Playback', 'setMuted', [muted]),
      isShuffleEnabled: () => call('Playback', 'isShuffleEnabled'),
      setShuffleEnabled: (enabled: unknown) =>
        call('Playback', 'setShuffleEnabled', [enabled]),
      getRepeatMode: () => call('Playback', 'getRepeatMode'),
      setRepeatMode: (mode: unknown) =>
        call('Playback', 'setRepeatMode', [mode]),
    },
    Playlists: {
      getIndex: () => call('Playlists', 'getIndex'),
      getPlaylist: (id: unknown) => call('Playlists', 'getPlaylist', [id]),
      createPlaylist: (name: unknown) =>
        call('Playlists', 'createPlaylist', [name]),
      deletePlaylist: (id: unknown) =>
        call('Playlists', 'deletePlaylist', [id]),
      addTracks: (playlistId: unknown, tracks: unknown) =>
        call('Playlists', 'addTracks', [playlistId, tracks]),
      removeTracks: (playlistId: unknown, itemIds: unknown) =>
        call('Playlists', 'removeTracks', [playlistId, itemIds]),
      reorderTracks: (playlistId: unknown, from: unknown, to: unknown) =>
        call('Playlists', 'reorderTracks', [playlistId, from, to]),
      importPlaylist: (playlist: unknown) =>
        call('Playlists', 'importPlaylist', [playlist]),
      saveQueueAsPlaylist: (name: unknown, folderId?: unknown) =>
        call(
          'Playlists',
          'saveQueueAsPlaylist',
          folderId === undefined ? [name] : [name, folderId],
        ),
      getIndexTree: () => call('Playlists', 'getIndexTree'),
      createFolder: (name: unknown) =>
        call('Playlists', 'createFolder', [name]),
      renameFolder: (id: unknown, name: unknown) =>
        call('Playlists', 'renameFolder', [id, name]),
      deleteFolder: (id: unknown) => call('Playlists', 'deleteFolder', [id]),
      movePlaylistToFolder: (playlistId: unknown, folderId?: unknown) =>
        call(
          'Playlists',
          'movePlaylistToFolder',
          folderId === undefined ? [playlistId] : [playlistId, folderId],
        ),
      subscribe: (listener: (index: unknown) => unknown) =>
        subscribeHost('Playlists', 'subscribe', [], listener),
    },
    Events: {
      on: (event: unknown, listener: (payload: unknown) => unknown) =>
        subscribeHost('Events', 'on', [event], listener),
    },
    Shell: {
      openExternal: (url: unknown) => call('Shell', 'openExternal', [url]),
    },
    Lyrics: {
      getLyricsForTrack: (track: unknown, providerId?: unknown) =>
        call(
          'Lyrics',
          'getLyricsForTrack',
          providerId === undefined ? [track] : [track, providerId],
        ),
    },
    Navigation: {
      navigate: (path: unknown) => call('Navigation', 'navigate', [path]),
      back: () => {
        void call('Navigation', 'back').catch(() => undefined);
      },
      forward: () => {
        void call('Navigation', 'forward').catch(() => undefined);
      },
      current: () => call('Navigation', 'current'),
    },
    Views: {
      register: () =>
        unsupported(
          'plugin-view-host-unavailable',
          'Views are unavailable in the plugin worker host; view isolation is phase 3',
        ),
      unregister: () =>
        unsupported(
          'plugin-view-host-unavailable',
          'Views are unavailable in the plugin worker host; view isolation is phase 3',
        ),
    },
    History: {
      getEntries: (page: unknown) => call('History', 'getEntries', [page]),
      getTopArtists: (range: unknown, limit: unknown) =>
        call('History', 'getTopArtists', [range, limit]),
      getTopAlbums: (range: unknown, limit: unknown) =>
        call('History', 'getTopAlbums', [range, limit]),
      getTopTracks: (range: unknown, limit: unknown) =>
        call('History', 'getTopTracks', [range, limit]),
      getSummary: (period: unknown, limit?: unknown) =>
        call(
          'History',
          'getSummary',
          limit === undefined ? [period] : [period, limit],
        ),
    },
    DiscordPresence: {
      getStatus: () => call('DiscordPresence', 'getStatus'),
      setNowPlaying: (snapshot: unknown) =>
        call('DiscordPresence', 'setNowPlaying', [snapshot]),
      clear: () => call('DiscordPresence', 'clear'),
    },
  } as unknown as NuclearPluginAPI;

  Object.setPrototypeOf(apiShim, NuclearPluginAPI.prototype);

  const respondOk = (id: number, result?: PluginJsonValue) => {
    if (result === undefined) {
      send({ type: 'worker-response', id, ok: true });
    } else {
      send({ type: 'worker-response', id, ok: true, result });
    }
  };

  const respondError = (id: number, error: unknown) => {
    send({
      type: 'worker-response',
      id,
      ok: false,
      error: serializePluginError(error),
    });
  };

  const handleLoad = async (message: PluginLoadRequest) => {
    try {
      if (loaded) {
        throw new Error('Plugin worker already loaded');
      }
      const bootstrap: PluginModuleBootstrap = {
        require: createRequire(),
        values: createPluginShadowValues(options.safeGlobals),
      };
      const moduleExports = await options.evaluate({
        code: message.code,
        bootstrap,
      });
      if (disposed) {
        return;
      }
      const record =
        moduleExports && typeof moduleExports === 'object'
          ? (moduleExports as Record<string, unknown>)
          : null;
      const plugin = record?.default || moduleExports;
      if (!plugin || typeof plugin !== 'object') {
        throw new Error('Plugin must export a default object.');
      }
      instance = plugin as Record<string, unknown>;
      const hooks = PLUGIN_HOOK_NAMES.filter(
        (hook) => typeof instance?.[hook] === 'function',
      );
      loaded = true;
      respondOk(message.id, { hooks: [...hooks] });
    } catch (error) {
      instance = null;
      loaded = false;
      respondError(message.id, error);
    }
  };

  const handleInvokeHook = async (id: number, hook: PluginHookName) => {
    try {
      if (!loaded || !instance) {
        throw new Error('Plugin is not loaded');
      }
      const fn = instance[hook];
      if (typeof fn !== 'function') {
        throw new Error(`Plugin hook ${hook} is not defined`);
      }
      await Reflect.apply(fn, instance, [apiShim]);
      if (disposed) {
        return;
      }
      respondOk(id);
    } catch (error) {
      respondError(id, error);
    }
  };

  const handleInvokeProvider = async (
    id: number,
    providerId: string,
    method: string,
    args: PluginRpcArgs,
  ) => {
    try {
      const provider = providers.get(providerId);
      if (!provider) {
        throw new Error(`Provider ${providerId} is not registered`);
      }
      if (
        method === '__proto__' ||
        method === 'constructor' ||
        method === 'prototype' ||
        !Object.prototype.hasOwnProperty.call(provider.methods, method)
      ) {
        throw new Error(`Provider ${providerId} has no method ${method}`);
      }
      const fn = provider.methods[method];
      if (typeof fn !== 'function') {
        throw new Error(`Provider ${providerId} has no method ${method}`);
      }
      const raw = await Reflect.apply(fn, provider.provider, args as unknown[]);
      if (disposed) {
        return;
      }
      const result = toPlainJson(raw, `provider ${providerId}.${method}`);
      respondOk(id, result);
    } catch (error) {
      respondError(id, error);
    }
  };

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const entry of pending.values()) {
      entry.reject(new Error('Plugin worker disposed'));
    }
    pending.clear();
    subscriptions.clear();
    providers.clear();
    instance = null;
    loaded = false;
  };

  const receive = (message: HostToWorkerMessage) => {
    if (disposed) {
      return;
    }
    switch (message.type) {
      case 'load':
        void handleLoad(message);
        break;
      case 'invoke-hook':
        void handleInvokeHook(message.id, message.hook);
        break;
      case 'invoke-provider':
        void handleInvokeProvider(
          message.id,
          message.providerId,
          message.method,
          message.args,
        );
        break;
      case 'host-response': {
        const entry = pending.get(message.id);
        if (!entry) {
          return;
        }
        pending.delete(message.id);
        if (message.ok) {
          entry.resolve(message.result);
        } else {
          entry.reject(deserializePluginError(message.error));
        }
        break;
      }
      case 'subscription-event': {
        const listener = subscriptions.get(message.subscriptionId);
        if (!listener) {
          return;
        }
        try {
          const result = listener(message.value);
          if (
            result !== null &&
            (typeof result === 'object' || typeof result === 'function') &&
            typeof (result as PromiseLike<unknown>).then === 'function'
          ) {
            void Promise.resolve(result).catch((error: unknown) => {
              options.safeGlobals.console.error(
                `Plugin subscription failed: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
            });
          }
        } catch (error) {
          options.safeGlobals.console.error(
            `Plugin subscription failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
        break;
      }
      case 'dispose':
        dispose();
        break;
      default:
        break;
    }
  };

  return { receive, dispose };
};
