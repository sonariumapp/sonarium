import type { ViewSandboxPlayback } from './viewSandboxRuntime';

/**
 * Builds the narrow API object exposed to view plugin code. Only Navigation
 * and Playback exist; everything else is a throwing proxy so settings, HTTP,
 * views and other host domains cannot even be probed.
 */
export const createViewSandboxApi = (
  postCall: (
    domain: string,
    method: string,
    args: unknown[],
  ) => Promise<unknown>,
  getPlayback: () => ViewSandboxPlayback,
  subscribePlayback: (
    listener: (state: ViewSandboxPlayback) => void,
  ) => () => void,
): Record<string, unknown> => {
  const createBlocked = (what: string): unknown => {
    const blocked = (): never => {
      const error = new Error(`view plugin cannot access ${what}`);
      error.name = 'ViewSandboxIsolationError';
      Object.assign(error, { code: 'plugin-isolation-blocked' });
      throw error;
    };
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

  const createDomain = (
    domain: string,
    methods: readonly string[],
    extra: Record<string, unknown> = {},
  ) => {
    const target: Record<string, unknown> = { ...extra };
    for (const method of methods) {
      target[method] = (...args: unknown[]) => postCall(domain, method, args);
    }
    return new Proxy(target, {
      get: (targetValue, prop: string | symbol) => {
        if (typeof prop === 'string' && prop in targetValue) {
          return targetValue[prop];
        }
        if (typeof prop === 'symbol') {
          return undefined;
        }
        return createBlocked(`api.${domain}.${prop}`);
      },
      set: (_target, prop: string | symbol) => {
        const error = new Error(
          `view plugin cannot access api.${domain}.${String(prop)}`,
        );
        error.name = 'ViewSandboxIsolationError';
        Object.assign(error, { code: 'plugin-isolation-blocked' });
        throw error;
      },
    });
  };

  const navigation = createDomain('Navigation', [
    'navigate',
    'back',
    'forward',
    'current',
  ]);
  const playback = createDomain(
    'Playback',
    [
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
    {
      subscribe: (listener: (state: ViewSandboxPlayback) => void) => {
        const unsubscribe = subscribePlayback(listener);
        try {
          listener(getPlayback());
        } catch {
          // The plugin listener failed; the subscription stays until unmount.
        }
        return unsubscribe;
      },
    },
  );

  const domains: Record<string, unknown> = {
    Navigation: navigation,
    Playback: playback,
  };
  return new Proxy(domains, {
    get: (target, prop: string | symbol) => {
      if (typeof prop === 'string' && prop in target) {
        return target[prop];
      }
      if (typeof prop === 'symbol') {
        return undefined;
      }
      return createBlocked(`api.${prop}`);
    },
    set: (_target, prop: string | symbol) => {
      const error = new Error(`view plugin cannot access api.${String(prop)}`);
      error.name = 'ViewSandboxIsolationError';
      Object.assign(error, { code: 'plugin-isolation-blocked' });
      throw error;
    },
  });
};
