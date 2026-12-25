import type {
  CustomViewDefinition,
  NuclearPluginAPI,
} from '@nuclearplayer/plugin-sdk';

export type PluginJsonPrimitive = string | number | boolean | null;

export type PluginJsonValue =
  PluginJsonPrimitive | PluginJsonValue[] | PluginJsonObject;

export type PluginJsonObject = { [key: string]: PluginJsonValue };

/** RPC arguments may carry an explicit `undefined` for optional parameters. */
export type PluginRpcArg = PluginJsonValue | undefined;
export type PluginRpcArgs = PluginRpcArg[];

export const PLUGIN_HOOK_NAMES = [
  'onLoad',
  'onEnable',
  'onDisable',
  'onUnload',
] as const;

export type PluginHookName = (typeof PLUGIN_HOOK_NAMES)[number];

export const PLUGIN_API_DOMAINS = [
  'Settings',
  'Providers',
  'Queue',
  'Streaming',
  'Metadata',
  'Http',
  'Ytdlp',
  'Favorites',
  'Logger',
  'Dashboard',
  'Discovery',
  'Playback',
  'Playlists',
  'Events',
  'Shell',
  'Lyrics',
  'Navigation',
  'Views',
  'History',
  'DiscordPresence',
] as const;

export type PluginApiDomain = (typeof PLUGIN_API_DOMAINS)[number];

export type PluginApiMethodMap = {
  Settings: 'register' | 'get' | 'set' | 'getGlobal' | 'setGlobal';
  Providers: 'unregister' | 'list' | 'get';
  Queue:
    | 'getQueue'
    | 'getCurrentItem'
    | 'addToQueue'
    | 'addNext'
    | 'addAt'
    | 'removeByIds'
    | 'removeByIndices'
    | 'clearQueue'
    | 'reorder'
    | 'updateItemState'
    | 'goToNext'
    | 'goToPrevious'
    | 'goToIndex'
    | 'goToId';
  Streaming: 'resolveCandidatesForTrack' | 'resolveStreamForCandidate';
  Metadata:
    | 'search'
    | 'fetchArtistBio'
    | 'fetchArtistSocialStats'
    | 'fetchArtistAlbums'
    | 'fetchArtistTopTracks'
    | 'fetchArtistPlaylists'
    | 'fetchArtistRelatedArtists'
    | 'fetchAlbumDetails';
  Http: 'fetch';
  Ytdlp: 'search' | 'getStream' | 'getPlaylist';
  Favorites:
    | 'getTracks'
    | 'getAlbums'
    | 'getArtists'
    | 'addTrack'
    | 'removeTrack'
    | 'isTrackFavorite'
    | 'addAlbum'
    | 'removeAlbum'
    | 'isAlbumFavorite'
    | 'addArtist'
    | 'removeArtist'
    | 'isArtistFavorite';
  Logger: 'log';
  Dashboard:
    | 'fetchTopTracks'
    | 'fetchTopArtists'
    | 'fetchTopAlbums'
    | 'fetchEditorialPlaylists'
    | 'fetchNewReleases';
  Discovery: 'getRecommendations';
  Playback:
    | 'getState'
    | 'play'
    | 'pause'
    | 'stop'
    | 'toggle'
    | 'seekTo'
    | 'getVolume'
    | 'setVolume'
    | 'isMuted'
    | 'setMuted'
    | 'isShuffleEnabled'
    | 'setShuffleEnabled'
    | 'getRepeatMode'
    | 'setRepeatMode';
  Playlists:
    | 'getIndex'
    | 'getPlaylist'
    | 'createPlaylist'
    | 'deletePlaylist'
    | 'addTracks'
    | 'removeTracks'
    | 'reorderTracks'
    | 'importPlaylist'
    | 'saveQueueAsPlaylist'
    | 'getIndexTree'
    | 'createFolder'
    | 'renameFolder'
    | 'deleteFolder'
    | 'movePlaylistToFolder';
  Events: never;
  Shell: 'openExternal';
  Lyrics: 'getLyricsForTrack';
  Navigation: 'navigate' | 'back' | 'forward' | 'current';
  Views: never;
  History:
    | 'getEntries'
    | 'getTopArtists'
    | 'getTopAlbums'
    | 'getTopTracks'
    | 'getSummary';
  DiscordPresence: 'getStatus' | 'setNowPlaying' | 'clear';
};

export type PluginApiMethod = PluginApiMethodMap[keyof PluginApiMethodMap];

export const PLUGIN_API_METHODS: {
  [D in PluginApiDomain]: readonly PluginApiMethodMap[D][];
} = {
  Settings: ['register', 'get', 'set', 'getGlobal', 'setGlobal'],
  Providers: ['unregister', 'list', 'get'],
  Queue: [
    'getQueue',
    'getCurrentItem',
    'addToQueue',
    'addNext',
    'addAt',
    'removeByIds',
    'removeByIndices',
    'clearQueue',
    'reorder',
    'updateItemState',
    'goToNext',
    'goToPrevious',
    'goToIndex',
    'goToId',
  ],
  Streaming: ['resolveCandidatesForTrack', 'resolveStreamForCandidate'],
  Metadata: [
    'search',
    'fetchArtistBio',
    'fetchArtistSocialStats',
    'fetchArtistAlbums',
    'fetchArtistTopTracks',
    'fetchArtistPlaylists',
    'fetchArtistRelatedArtists',
    'fetchAlbumDetails',
  ],
  Http: ['fetch'],
  Ytdlp: ['search', 'getStream', 'getPlaylist'],
  Favorites: [
    'getTracks',
    'getAlbums',
    'getArtists',
    'addTrack',
    'removeTrack',
    'isTrackFavorite',
    'addAlbum',
    'removeAlbum',
    'isAlbumFavorite',
    'addArtist',
    'removeArtist',
    'isArtistFavorite',
  ],
  Logger: ['log'],
  Dashboard: [
    'fetchTopTracks',
    'fetchTopArtists',
    'fetchTopAlbums',
    'fetchEditorialPlaylists',
    'fetchNewReleases',
  ],
  Discovery: ['getRecommendations'],
  Playback: [
    'getState',
    'play',
    'pause',
    'stop',
    'toggle',
    'seekTo',
    'getVolume',
    'setVolume',
    'isMuted',
    'setMuted',
    'isShuffleEnabled',
    'setShuffleEnabled',
    'getRepeatMode',
    'setRepeatMode',
  ],
  Playlists: [
    'getIndex',
    'getPlaylist',
    'createPlaylist',
    'deletePlaylist',
    'addTracks',
    'removeTracks',
    'reorderTracks',
    'importPlaylist',
    'saveQueueAsPlaylist',
    'getIndexTree',
    'createFolder',
    'renameFolder',
    'deleteFolder',
    'movePlaylistToFolder',
  ],
  Events: [],
  Shell: ['openExternal'],
  Lyrics: ['getLyricsForTrack'],
  Navigation: ['navigate', 'back', 'forward', 'current'],
  Views: [],
  History: [
    'getEntries',
    'getTopArtists',
    'getTopAlbums',
    'getTopTracks',
    'getSummary',
  ],
  DiscordPresence: ['getStatus', 'setNowPlaying', 'clear'],
};

export type PluginSubscriptionKey =
  | 'Events.on'
  | 'Settings.subscribe'
  | 'Playback.subscribe'
  | 'Favorites.subscribe'
  | 'Queue.subscribe'
  | 'Queue.subscribeToCurrentItem'
  | 'Playlists.subscribe'
  | 'Providers.subscribe';

export type PluginSubscriptionDomain =
  | 'Events'
  | 'Settings'
  | 'Playback'
  | 'Favorites'
  | 'Queue'
  | 'Playlists'
  | 'Providers';

export const isPluginApiDomain = (value: unknown): value is PluginApiDomain =>
  typeof value === 'string' &&
  (PLUGIN_API_DOMAINS as readonly string[]).includes(value);

export const isAllowedPluginApiMethod = (
  domain: string,
  method: string,
): boolean => {
  if (!isPluginApiDomain(domain)) {
    return false;
  }
  return (PLUGIN_API_METHODS[domain] as readonly string[]).includes(method);
};

export const isAllowedSubscription = (
  domain: string,
  method: string,
): boolean => {
  if (!isPluginApiDomain(domain) || method.length === 0) {
    return false;
  }
  const key = `${domain}.${method}`;
  return [
    'Events.on',
    'Settings.subscribe',
    'Playback.subscribe',
    'Favorites.subscribe',
    'Queue.subscribe',
    'Queue.subscribeToCurrentItem',
    'Playlists.subscribe',
    'Providers.subscribe',
  ].includes(key);
};

export type SerializedPluginError = {
  name: string;
  message: string;
  code?: string;
};

export const serializePluginError = (error: unknown): SerializedPluginError => {
  const name = error instanceof Error ? error.name : 'Error';
  const message = error instanceof Error ? error.message : String(error);
  const code =
    error &&
    typeof error === 'object' &&
    typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : undefined;
  return code === undefined ? { name, message } : { name, message, code };
};

export const deserializePluginError = (
  payload: SerializedPluginError,
): Error & { code?: string } => {
  const error = new Error(payload.message) as Error & { code?: string };
  error.name = payload.name;
  if (payload.code !== undefined) {
    error.code = payload.code;
  }
  return error;
};

export class PluginRpcSerializationError extends Error {
  readonly code = 'plugin-rpc-non-json';

  constructor(label: string, reason: string) {
    super(`${label} is not plain JSON: ${reason}`);
    this.name = 'PluginRpcSerializationError';
  }
}

const MAX_JSON_DEPTH = 64;
const MAX_JSON_NODES = 500_000;

type CloneState = {
  label: string;
  stack: WeakSet<object>;
  nodes: number;
};

const cloneJsonValue = (
  value: unknown,
  state: CloneState,
  depth: number,
): PluginJsonValue | undefined => {
  if (depth > MAX_JSON_DEPTH) {
    throw new PluginRpcSerializationError(
      state.label,
      'maximum depth exceeded',
    );
  }
  state.nodes += 1;
  if (state.nodes > MAX_JSON_NODES) {
    throw new PluginRpcSerializationError(state.label, 'too many values');
  }

  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new PluginRpcSerializationError(state.label, 'non-finite number');
    }
    return value;
  }
  if (
    typeof value === 'function' ||
    typeof value === 'symbol' ||
    typeof value === 'bigint'
  ) {
    throw new PluginRpcSerializationError(state.label, typeof value);
  }
  if (typeof value !== 'object') {
    throw new PluginRpcSerializationError(state.label, typeof value);
  }

  if (state.stack.has(value)) {
    throw new PluginRpcSerializationError(state.label, 'cycle');
  }
  state.stack.add(value);
  try {
    if (Array.isArray(value)) {
      const result: PluginJsonValue[] = [];
      for (const item of value) {
        const cloned = cloneJsonValue(item, state, depth + 1);
        result.push(cloned === undefined ? null : cloned);
      }
      return result;
    }

    const prototype = Object.getPrototypeOf(value);
    // Plain objects may come from another realm (worker/vm) whose
    // Object.prototype chains directly to null. Class instances have a
    // prototype whose own prototype is that realm's Object.prototype.
    if (prototype !== null && Object.getPrototypeOf(prototype) !== null) {
      throw new PluginRpcSerializationError(
        state.label,
        'class instance or non-plain object',
      );
    }

    const result: PluginJsonObject = {};
    for (const key of Object.keys(value)) {
      const cloned = cloneJsonValue(
        (value as Record<string, unknown>)[key],
        state,
        depth + 1,
      );
      if (cloned !== undefined) {
        Object.defineProperty(result, key, {
          value: cloned,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    }
    return result;
  } finally {
    state.stack.delete(value);
  }
};

/**
 * Deep-copy a value into plain JSON-compatible data for the worker boundary.
 * Rejects functions, symbols, class instances, non-finite numbers and cycles.
 * Object properties with `undefined` are omitted (like JSON.stringify), while
 * a top-level `undefined` and array holes become `null`/`undefined` as needed.
 */
export const toPlainJson = (
  value: unknown,
  label: string,
): PluginJsonValue | undefined => {
  const state: CloneState = {
    label,
    stack: new WeakSet<object>(),
    nodes: 0,
  };
  return cloneJsonValue(value, state, 0);
};

export const toPlainJsonArgs = (
  args: readonly unknown[],
  label: string,
): PluginRpcArgs => {
  const cloned = args.map((arg, index) =>
    toPlainJson(arg, `${label}[${index}]`),
  );
  // Preserve trailing omitted optional arguments as a shorter argument list.
  while (cloned.length > 0 && cloned[cloned.length - 1] === undefined) {
    cloned.pop();
  }
  return cloned;
};

export const toPlainJsonObject = (
  value: unknown,
  label: string,
): PluginJsonObject => {
  const cloned = toPlainJson(value, label);
  if (
    cloned === undefined ||
    cloned === null ||
    Array.isArray(cloned) ||
    typeof cloned !== 'object'
  ) {
    throw new PluginRpcSerializationError(label, 'expected an object');
  }
  return cloned;
};

export type PluginLoadRequest = {
  type: 'load';
  id: number;
  pluginId: string;
  code: string;
};

export type PluginInvokeHookRequest = {
  type: 'invoke-hook';
  id: number;
  hook: PluginHookName;
};

export type PluginInvokeProviderRequest = {
  type: 'invoke-provider';
  id: number;
  providerId: string;
  method: string;
  args: PluginRpcArgs;
};

export type PluginHostResponse =
  | {
      type: 'host-response';
      id: number;
      ok: true;
      result?: PluginJsonValue;
    }
  | {
      type: 'host-response';
      id: number;
      ok: false;
      error: SerializedPluginError;
    };

export type PluginSubscriptionEventMessage = {
  type: 'subscription-event';
  subscriptionId: number;
  value?: PluginJsonValue;
};

export type PluginDisposeMessage = { type: 'dispose' };

export type HostToWorkerMessage =
  | PluginLoadRequest
  | PluginInvokeHookRequest
  | PluginInvokeProviderRequest
  | PluginHostResponse
  | PluginSubscriptionEventMessage
  | PluginDisposeMessage;

export type PluginHostCallMessage = {
  type: 'host-call';
  id: number;
  domain: PluginApiDomain;
  method: PluginApiMethod;
  args: PluginRpcArgs;
};

export type PluginSubscribeMessage = {
  type: 'subscribe';
  id: number;
  domain: PluginSubscriptionDomain;
  method: string;
  args: PluginRpcArgs;
};

export type PluginUnsubscribeMessage = {
  type: 'unsubscribe';
  subscriptionId: number;
};

export type PluginProviderRegisterMessage = {
  type: 'provider-register';
  id: number;
  descriptor: PluginJsonObject;
  methods: string[];
};

export type PluginWorkerResponse =
  | {
      type: 'worker-response';
      id: number;
      ok: true;
      result?: PluginJsonValue;
    }
  | {
      type: 'worker-response';
      id: number;
      ok: false;
      error: SerializedPluginError;
    };

export type WorkerToHostMessage =
  | PluginWorkerResponse
  | PluginHostCallMessage
  | PluginSubscribeMessage
  | PluginUnsubscribeMessage
  | PluginProviderRegisterMessage;

export type WorkerPluginHooks = {
  hooks: PluginHookName[];
};

export type PluginApi = NuclearPluginAPI;

export type PluginViewDefinition = CustomViewDefinition;
