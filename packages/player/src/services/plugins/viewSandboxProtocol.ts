import type {
  NuclearPluginAPI,
  PlaybackState,
  RepeatMode,
} from '@nuclearplayer/plugin-sdk';

import {
  toPlainJson,
  toPlainJsonArgs,
  type PluginJsonValue,
} from './pluginRpc';

export const VIEW_SANDBOX_CHANNEL = 'sonarium:view-sandbox';

export const VIEW_SANDBOX_API_METHODS = {
  Navigation: ['navigate', 'back', 'forward', 'current'],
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
} as const;

export type ViewSandboxApiDomain = keyof typeof VIEW_SANDBOX_API_METHODS;

export type ViewSandboxTheme = Record<string, string>;

export const VIEW_SANDBOX_THEME_TOKENS = [
  'background',
  'foreground',
  'muted',
  'muted-foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'input',
  'input-foreground',
  'primary',
  'primary-foreground',
  'primary-text',
  'overlay',
  'border',
  'border-width',
  'ring',
  'accent-green',
  'accent-yellow',
  'accent-purple',
  'accent-blue',
  'accent-orange',
  'accent-cyan',
  'accent-red',
  'accent-green-foreground',
  'accent-yellow-foreground',
  'accent-purple-foreground',
  'accent-blue-foreground',
  'accent-orange-foreground',
  'accent-cyan-foreground',
  'accent-red-foreground',
  'shadow-color',
  'shadow-x',
  'shadow-y',
  'shadow-blur',
  'radius-sm',
  'radius-md',
  'radius-lg',
  'font-family',
  'font-family-heading',
  'font-family-mono',
  'font-weight-normal',
  'font-weight-bold',
  'font-weight-extra-bold',
] as const;

const MAX_ARG_DEPTH = 8;
const MAX_ARG_NODES = 200;
const MAX_ARG_STRING = 4096;
const MAX_ARG_BYTES = 32_768;
const MAX_ERROR_MESSAGE = 4096;
const MAX_PATH_LENGTH = 2048;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const checkJsonLimits = (
  value: unknown,
  depth: number,
  state: { nodes: number },
): void => {
  if (depth > MAX_ARG_DEPTH) {
    throw new Error('view sandbox argument exceeds maximum depth');
  }
  state.nodes += 1;
  if (state.nodes > MAX_ARG_NODES) {
    throw new Error('view sandbox argument has too many values');
  }
  if (typeof value === 'string') {
    if (value.length > MAX_ARG_STRING) {
      throw new Error('view sandbox argument string is too long');
    }
    return;
  }
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'number'
  ) {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      checkJsonLimits(item, depth + 1, state);
    }
    return;
  }
  if (isRecord(value)) {
    for (const key of Object.keys(value)) {
      if (key.length > 256) {
        throw new Error('view sandbox argument key is too long');
      }
      checkJsonLimits(value[key], depth + 1, state);
    }
  }
};

export const isAllowedViewSandboxCall = (
  domain: string,
  method: string,
): boolean => {
  if (!Object.prototype.hasOwnProperty.call(VIEW_SANDBOX_API_METHODS, domain)) {
    return false;
  }
  const methods = VIEW_SANDBOX_API_METHODS[
    domain as ViewSandboxApiDomain
  ] as readonly string[];
  return methods.includes(method);
};

export const isValidNavigationPath = (path: unknown): path is string => {
  if (typeof path !== 'string') {
    return false;
  }
  if (path.length === 0 || path.length > MAX_PATH_LENGTH) {
    return false;
  }
  if (!path.startsWith('/') || path.startsWith('//')) {
    return false;
  }
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || path[i] === '\\') {
      return false;
    }
  }
  return true;
};

const validateCallArgs = (
  domain: string,
  method: string,
  args: readonly unknown[],
): PluginJsonValue[] => {
  if (!isAllowedViewSandboxCall(domain, method)) {
    throw new Error(`View sandbox call ${domain}.${method} is not allowed`);
  }
  const cloned = toPlainJsonArgs(args, `view sandbox ${domain}.${method}`).map(
    (arg) => (arg === undefined ? null : arg),
  );
  const state = { nodes: 0 };
  for (const arg of cloned) {
    checkJsonLimits(arg, 0, state);
  }
  if (JSON.stringify(cloned).length > MAX_ARG_BYTES) {
    throw new Error('view sandbox arguments are too large');
  }

  switch (`${domain}.${method}`) {
    case 'Navigation.navigate':
      if (cloned.length !== 1 || !isValidNavigationPath(cloned[0])) {
        throw new Error('Navigation.navigate requires an app path');
      }
      break;
    case 'Playback.seekTo':
      if (
        cloned.length !== 1 ||
        !isFiniteNumber(cloned[0]) ||
        cloned[0] < 0 ||
        cloned[0] > 86_400
      ) {
        throw new Error('Playback.seekTo requires a non-negative number');
      }
      break;
    case 'Playback.setVolume':
      if (
        cloned.length !== 1 ||
        !isFiniteNumber(cloned[0]) ||
        cloned[0] < 0 ||
        cloned[0] > 1
      ) {
        throw new Error('Playback.setVolume requires a number between 0 and 1');
      }
      break;
    case 'Playback.setMuted':
    case 'Playback.setShuffleEnabled':
      if (cloned.length !== 1 || typeof cloned[0] !== 'boolean') {
        throw new Error(`${domain}.${method} requires a boolean`);
      }
      break;
    case 'Playback.setRepeatMode': {
      const mode = cloned[0];
      if (
        cloned.length !== 1 ||
        (mode !== 'off' && mode !== 'all' && mode !== 'one')
      ) {
        throw new Error('Playback.setRepeatMode requires off, all or one');
      }
      break;
    }
    default:
      if (cloned.length !== 0) {
        throw new Error(`${domain}.${method} takes no arguments`);
      }
  }
  return cloned;
};

export const executeViewSandboxCall = async (
  api: NuclearPluginAPI,
  domain: string,
  method: string,
  args: readonly unknown[],
): Promise<PluginJsonValue | undefined> => {
  const clonedArgs = validateCallArgs(domain, method, args);
  const domainApi = (api as unknown as Record<string, unknown>)[domain];
  if (!isRecord(domainApi) || typeof domainApi[method] !== 'function') {
    throw new Error(
      `View sandbox host method ${domain}.${method} is unavailable`,
    );
  }
  const hostMethod = domainApi[method] as (...args: unknown[]) => unknown;
  const result = await hostMethod.apply(domainApi, clonedArgs);
  return toPlainJson(result, `view sandbox ${domain}.${method} result`);
};

export type ViewFrameReadyMessage = {
  channel: typeof VIEW_SANDBOX_CHANNEL;
  type: 'ready';
  nonce: string;
  viewId: string;
};

export type ViewFrameRenderedMessage = {
  channel: typeof VIEW_SANDBOX_CHANNEL;
  type: 'rendered';
  nonce: string;
  viewId: string;
};

export type ViewFrameApiCallMessage = {
  channel: typeof VIEW_SANDBOX_CHANNEL;
  type: 'api-call';
  nonce: string;
  viewId: string;
  requestId: number;
  domain: string;
  method: string;
  args: unknown[];
};

export type ViewFrameErrorMessage = {
  channel: typeof VIEW_SANDBOX_CHANNEL;
  type: 'error';
  nonce: string;
  viewId: string;
  message: string;
  name?: string;
};

export type ViewFrameMessage =
  | ViewFrameReadyMessage
  | ViewFrameRenderedMessage
  | ViewFrameApiCallMessage
  | ViewFrameErrorMessage;

export type ViewHostStateMessage = {
  channel: typeof VIEW_SANDBOX_CHANNEL;
  type: 'state';
  nonce: string;
  theme?: ViewSandboxTheme;
  playback?: PlaybackState;
};

export type ViewHostApiResultMessage = {
  channel: typeof VIEW_SANDBOX_CHANNEL;
  type: 'api-result';
  nonce: string;
  requestId: number;
  ok: boolean;
  result?: PluginJsonValue;
  error?: { name: string; message: string; code?: string };
};

export type ViewHostDisposeMessage = {
  channel: typeof VIEW_SANDBOX_CHANNEL;
  type: 'dispose';
  nonce: string;
};

export type ViewHostMessage =
  ViewHostStateMessage | ViewHostApiResultMessage | ViewHostDisposeMessage;

const hasValidEnvelope = (
  data: unknown,
  nonce: string,
): data is Record<string, unknown> => {
  if (!isRecord(data)) {
    return false;
  }
  return data.channel === VIEW_SANDBOX_CHANNEL && data.nonce === nonce;
};

export const parseViewFrameMessage = (
  data: unknown,
  nonce: string,
  viewId: string,
): ViewFrameMessage | null => {
  if (!hasValidEnvelope(data, nonce)) {
    return null;
  }
  if (data.type === 'ready' || data.type === 'rendered') {
    if (data.viewId !== viewId) {
      return null;
    }
    return {
      channel: VIEW_SANDBOX_CHANNEL,
      type: data.type,
      nonce,
      viewId,
    };
  }
  if (data.type === 'api-call') {
    const requestId = data.requestId;
    if (
      data.viewId !== viewId ||
      typeof requestId !== 'number' ||
      !Number.isInteger(requestId) ||
      requestId <= 0 ||
      typeof data.domain !== 'string' ||
      typeof data.method !== 'string' ||
      !Array.isArray(data.args) ||
      !isAllowedViewSandboxCall(data.domain, data.method)
    ) {
      return null;
    }
    try {
      validateCallArgs(data.domain, data.method, data.args);
    } catch {
      return null;
    }
    return {
      channel: VIEW_SANDBOX_CHANNEL,
      type: 'api-call',
      nonce,
      viewId,
      requestId,
      domain: data.domain,
      method: data.method,
      args: data.args as unknown[],
    };
  }
  if (data.type === 'error') {
    if (
      data.viewId !== viewId ||
      typeof data.message !== 'string' ||
      data.message.length > MAX_ERROR_MESSAGE
    ) {
      return null;
    }
    return {
      channel: VIEW_SANDBOX_CHANNEL,
      type: 'error',
      nonce,
      viewId,
      message: data.message,
      name:
        typeof data.name === 'string' && data.name.length <= 128
          ? data.name
          : undefined,
    };
  }
  return null;
};

export const isValidViewPlaybackState = (
  value: unknown,
): value is PlaybackState => {
  if (!isRecord(value)) {
    return false;
  }
  const status = value.status;
  return (
    (status === 'playing' || status === 'paused' || status === 'stopped') &&
    isFiniteNumber(value.seek) &&
    isFiniteNumber(value.duration)
  );
};

export const isRepeatMode = (value: unknown): value is RepeatMode =>
  value === 'off' || value === 'all' || value === 'one';
