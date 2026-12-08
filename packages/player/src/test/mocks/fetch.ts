import isEqual from 'lodash-es/isEqual';
import remove from 'lodash-es/remove';
import { type Mock } from 'vitest';

type FetchResponse = {
  ok: boolean;
  status: number;
  statusText: string;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
};

type RouteHandler = {
  pattern: string | RegExp;
  response: FetchResponse;
};

const routes: RouteHandler[] = [];

const createResponse = (
  body: unknown,
  options: { ok?: boolean; status?: number; statusText?: string } = {},
): FetchResponse => ({
  ok: options.ok ?? true,
  status: options.status ?? 200,
  statusText: options.statusText ?? 'OK',
  json: async () => body,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

// Registry tests usually only register the registry document. The signature
// sidecar gets a default pinned-key record so those tests do not have to
// repeat it; a test can still register or fail the `.sig` route explicitly.
const SIGNATURE_PATTERN = 'plugins.json.sig';
const DEFAULT_SIGNATURE = {
  algorithm: 'ed25519',
  keyId: 'test-key',
  publicKey: '623c15afe670df834582954ee7e3f670b022fa6d22ccaa6dc0f7bc20490172a8',
  sha256: '0'.repeat(64),
  signature: '0'.repeat(128),
};

const matchesRoute = (route: RouteHandler, url: string): boolean => {
  if (typeof route.pattern === 'string') {
    return url.includes(route.pattern);
  }
  return route.pattern.test(url);
};

const findRoute = (url: string): RouteHandler | undefined => {
  if (url.includes(SIGNATURE_PATTERN)) {
    return routes.find(
      (route) =>
        (typeof route.pattern === 'string' &&
          route.pattern.includes(SIGNATURE_PATTERN)) ||
        (route.pattern instanceof RegExp &&
          route.pattern.test(SIGNATURE_PATTERN)),
    );
  }
  return routes.find((route) => matchesRoute(route, url));
};

const mockFetchImplementation = async (
  input: RequestInfo | URL,
): Promise<FetchResponse> => {
  const url = typeof input === 'string' ? input : input.toString();
  const route = findRoute(url);

  if (!route) {
    if (url.includes(SIGNATURE_PATTERN)) {
      return createResponse(DEFAULT_SIGNATURE);
    }
    throw new Error(`FetchMock: No route matched for URL: ${url}`);
  }

  return route.response;
};

export const FetchMock = {
  get: (pattern: string | RegExp, body: unknown) => {
    routes.push({
      pattern,
      response: createResponse(body),
    });
    return global.fetch as Mock;
  },

  set: (pattern: string | RegExp, body: unknown) => {
    remove(routes, (route) => isEqual(route.pattern, pattern));
    return FetchMock.get(pattern, body);
  },

  setError: (pattern: string | RegExp, status: number) => {
    remove(routes, (route) => isEqual(route.pattern, pattern));
    return FetchMock.getError(pattern, status);
  },

  getError: (
    pattern: string | RegExp,
    status: number,
    statusText = 'Error',
  ) => {
    routes.push({
      pattern,
      response: createResponse(null, { ok: false, status, statusText }),
    });
    return global.fetch as Mock;
  },

  reset: () => {
    routes.length = 0;
  },

  init: () => {
    routes.length = 0;
    vi.spyOn(global, 'fetch').mockImplementation(
      mockFetchImplementation as typeof fetch,
    );
  },
};

vi.spyOn(global, 'fetch').mockImplementation(
  mockFetchImplementation as typeof fetch,
);
