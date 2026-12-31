import { describe, expect, it, vi } from 'vitest';

import { hydrateView, type RawViewDefinition } from '../bridge/hydrateView';
import {
  buildViewSandboxDocument,
  VIEW_SANDBOX_CSP,
} from './viewSandboxDocument';
import { isViewSandboxMessageEvent, ViewSandboxHost } from './viewSandboxHost';
import {
  executeViewSandboxCall,
  isAllowedViewSandboxCall,
  isValidNavigationPath,
  parseViewFrameMessage,
  VIEW_SANDBOX_CHANNEL,
  type ViewHostMessage,
} from './viewSandboxProtocol';

const rawView: RawViewDefinition = {
  id: 'stats',
  title: 'Stats',
  icon: 'ChartBar',
  source: `
    export default function Stats({ api }: { api: any }) {
      return api.Navigation.navigate('/dashboard');
    }
  `,
  routes: [{ path: '/', export: 'default' }],
};

const fakeEvent = (
  data: unknown,
  source: unknown,
  origin = 'null',
): MessageEvent => ({ data, source, origin }) as unknown as MessageEvent;

describe('view sandbox document', () => {
  it('builds an opaque-origin iframe document with a strict CSP', async () => {
    const view = await hydrateView(rawView);

    expect(view.sandbox?.code).toContain('Navigation.navigate');
    expect(view.routes).toEqual([{ path: '/', export: 'default' }]);
    expect(view.routes[0]?.component).toBeUndefined();

    const doc = buildViewSandboxDocument({
      nonce: 'nonce-1',
      viewId: view.id,
      exportName: 'default',
      params: { month: '3' },
      theme: { background: '#fff' },
      playback: { status: 'stopped', seek: 0, duration: 0 },
      code: view.sandbox!.code,
    });

    expect(doc).toContain('http-equiv="Content-Security-Policy"');
    expect(VIEW_SANDBOX_CSP).toContain("default-src 'none'");
    expect(VIEW_SANDBOX_CSP).toContain("connect-src 'none'");
    expect(VIEW_SANDBOX_CSP).toContain("frame-src 'none'");
    expect(VIEW_SANDBOX_CSP).not.toContain('unsafe-eval');
    expect(doc).toContain('id="sonarium-view-root"');
    expect(doc).not.toContain('</script><');
  });

  it('does not let a view source close its inline script tag', () => {
    const doc = buildViewSandboxDocument({
      nonce: 'nonce-1',
      viewId: 'x',
      exportName: 'default',
      params: {},
      theme: {},
      playback: { status: 'stopped', seek: 0, duration: 0 },
      code: 'const html = "</script><img src=x>";',
    });
    expect(doc).not.toContain('</script><img');
    expect(doc).toContain('\\u003c/script');
  });

  it('rejects malformed view definitions before compiling', async () => {
    await expect(hydrateView({ ...rawView, source: '' })).rejects.toThrow(
      /needs id, title, icon, source and routes/,
    );
    await expect(
      hydrateView({ ...rawView, routes: [{ path: 'dashboard' }] }),
    ).rejects.toThrow(/path starting with/);
  });
});

describe('view sandbox protocol', () => {
  const api = {
    Navigation: {
      navigate: vi.fn(async () => undefined),
      back: vi.fn(),
      forward: vi.fn(),
      current: vi.fn(() => ({
        href: '/dashboard',
        pathname: '/dashboard',
        search: {},
        hash: '',
      })),
    },
    Playback: {
      getState: vi.fn(async () => ({
        status: 'paused',
        seek: 12,
        duration: 100,
      })),
    },
    Settings: {
      getGlobal: vi.fn(async () => 'secret'),
    },
    Http: {
      fetch: vi.fn(),
    },
  };

  it('allows only navigation and playback calls with valid arguments', async () => {
    expect(isAllowedViewSandboxCall('Navigation', 'navigate')).toBe(true);
    expect(isAllowedViewSandboxCall('Playback', 'getState')).toBe(true);
    expect(isAllowedViewSandboxCall('Settings', 'getGlobal')).toBe(false);
    expect(isAllowedViewSandboxCall('Http', 'fetch')).toBe(false);
    expect(isAllowedViewSandboxCall('Views', 'register')).toBe(false);
    expect(isAllowedViewSandboxCall('Navigation', 'constructor')).toBe(false);

    expect(isValidNavigationPath('/plugin/bridge/x/month/3')).toBe(true);
    expect(isValidNavigationPath('https://example.com')).toBe(false);
    expect(isValidNavigationPath('//evil.example')).toBe(false);
    expect(isValidNavigationPath('/a\\b')).toBe(false);

    await executeViewSandboxCall(api as never, 'Navigation', 'navigate', [
      '/dashboard',
    ]);
    expect(api.Navigation.navigate).toHaveBeenCalledWith('/dashboard');
    await expect(
      executeViewSandboxCall(api as never, 'Navigation', 'navigate', [
        'https://evil.example',
      ]),
    ).rejects.toThrow(/app path/);
    await expect(
      executeViewSandboxCall(api as never, 'Settings', 'getGlobal', [
        'core.privacy.strictOffline',
      ]),
    ).rejects.toThrow(/not allowed/);
  });

  it('validates frame messages and rejects malformed or forged envelopes', () => {
    expect(
      parseViewFrameMessage(
        {
          channel: VIEW_SANDBOX_CHANNEL,
          type: 'api-call',
          nonce: 'n',
          viewId: 'v',
          requestId: 1,
          domain: 'Settings',
          method: 'getGlobal',
          args: ['core.privacy.strictOffline'],
        },
        'n',
        'v',
      ),
    ).toBeNull();
    expect(
      parseViewFrameMessage(
        {
          channel: VIEW_SANDBOX_CHANNEL,
          type: 'ready',
          nonce: 'wrong',
          viewId: 'v',
        },
        'n',
        'v',
      ),
    ).toBeNull();
    expect(
      parseViewFrameMessage(
        {
          channel: VIEW_SANDBOX_CHANNEL,
          type: 'api-call',
          nonce: 'n',
          viewId: 'v',
          requestId: 2,
          domain: 'Navigation',
          method: 'navigate',
          args: ['//evil.example'],
        },
        'n',
        'v',
      ),
    ).toBeNull();
    expect(
      parseViewFrameMessage(
        {
          channel: VIEW_SANDBOX_CHANNEL,
          type: 'api-call',
          nonce: 'n',
          viewId: 'v',
          requestId: 3,
          domain: 'Playback',
          method: 'getState',
          args: [],
        },
        'n',
        'v',
      ),
    ).toMatchObject({ type: 'api-call', requestId: 3 });
  });

  it('handles trusted calls, rejects forged events and cleans up on dispose', async () => {
    const frameWindow = {} as Window;
    const posted: ViewHostMessage[] = [];
    const onRendered = vi.fn();
    const onError = vi.fn();
    const host = new ViewSandboxHost({
      api: api as never,
      nonce: 'n',
      viewId: 'v',
      isTrustedEvent: (event) => isViewSandboxMessageEvent(event, frameWindow),
      post: (message) => posted.push(message),
      onRendered,
      onError,
    });

    host.handleMessage(
      fakeEvent(
        {
          channel: VIEW_SANDBOX_CHANNEL,
          type: 'rendered',
          nonce: 'n',
          viewId: 'v',
        },
        frameWindow,
        'https://evil.example',
      ),
    );
    host.handleMessage(
      fakeEvent(
        {
          channel: VIEW_SANDBOX_CHANNEL,
          type: 'rendered',
          nonce: 'n',
          viewId: 'v',
        },
        {},
      ),
    );
    expect(onRendered).not.toHaveBeenCalled();

    host.handleMessage(
      fakeEvent(
        {
          channel: VIEW_SANDBOX_CHANNEL,
          type: 'api-call',
          nonce: 'n',
          viewId: 'v',
          requestId: 1,
          domain: 'Navigation',
          method: 'navigate',
          args: ['/plugin/bridge/stats/month/3'],
        },
        frameWindow,
      ),
    );
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect(api.Navigation.navigate).toHaveBeenCalledWith(
      '/plugin/bridge/stats/month/3',
    );
    expect(posted[0]).toMatchObject({
      type: 'api-result',
      requestId: 1,
      ok: true,
    });

    host.handleMessage(
      fakeEvent(
        {
          channel: VIEW_SANDBOX_CHANNEL,
          type: 'error',
          nonce: 'n',
          viewId: 'v',
          message: 'boom',
          name: 'Error',
        },
        frameWindow,
      ),
    );
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'boom',
        code: 'view-sandbox-plugin-error',
      }),
    );

    host.dispose();
    host.handleMessage(
      fakeEvent(
        {
          channel: VIEW_SANDBOX_CHANNEL,
          type: 'rendered',
          nonce: 'n',
          viewId: 'v',
        },
        frameWindow,
      ),
    );
    expect(onRendered).not.toHaveBeenCalled();
  });
});
