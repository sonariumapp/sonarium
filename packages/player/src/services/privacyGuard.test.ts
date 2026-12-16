import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { ApiClient } from '../apis/ApiClient';
import { setSetting } from '../stores/settingsStore';
import {
  guardOutgoingRequest,
  isLoopbackHostname,
  isRequestBlocked,
  STRICT_OFFLINE_SETTING_ID,
  StrictOfflineError,
} from './privacyGuard';
import { clearPrivacyLog, getPrivacyLog } from './privacyLog';

const setStrictOffline = (value: boolean): Promise<void> =>
  setSetting(STRICT_OFFLINE_SETTING_ID, value);

const schema = z.object({ ok: z.boolean() });

class TestClient extends ApiClient {
  get(path: string) {
    return this.fetch(path, schema);
  }
}

describe('privacyGuard', () => {
  beforeEach(async () => {
    clearPrivacyLog();
    await setStrictOffline(false);
  });

  afterEach(async () => {
    clearPrivacyLog();
    await setStrictOffline(false);
    vi.unstubAllGlobals();
  });

  it('recognises loopback hosts', () => {
    expect(isLoopbackHostname('localhost')).toBe(true);
    expect(isLoopbackHostname('127.0.0.1')).toBe(true);
    expect(isLoopbackHostname('127.10.0.2')).toBe(true);
    expect(isLoopbackHostname('::1')).toBe(true);
    expect(isLoopbackHostname('[::1]')).toBe(true);
    expect(isLoopbackHostname('::')).toBe(true);
    expect(isLoopbackHostname('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackHostname('::ffff:7f00:1')).toBe(true);
    expect(isLoopbackHostname('[::ffff:7f00:1]')).toBe(true);
    expect(isLoopbackHostname('example.com')).toBe(false);
    expect(isLoopbackHostname('127.0.0.1.example.com')).toBe(false);
    expect(isLoopbackHostname('127.999.0.1')).toBe(false);
    expect(isLoopbackHostname('128.0.0.1')).toBe(false);
    expect(isLoopbackHostname('::ffff:192.168.1.1')).toBe(false);
  });

  it('blocks protocol-relative and WebSocket network URLs when strict offline is on', () => {
    expect(isRequestBlocked('//example.com/art.jpg', true)).toBe(true);
    expect(isRequestBlocked('ws://example.com/socket', true)).toBe(true);
    expect(isRequestBlocked('wss://example.com/socket', true)).toBe(true);
    expect(isRequestBlocked('//127.0.0.1:9100/local/x', true)).toBe(false);
    expect(isRequestBlocked('ws://localhost:6600', true)).toBe(false);
  });

  it('does not treat local and non-network URLs as blocked', () => {
    expect(isRequestBlocked('data:image/png;base64,abc', true)).toBe(false);
    expect(isRequestBlocked('blob:https://tauri.localhost/123', true)).toBe(
      false,
    );
    expect(isRequestBlocked('/sonarium-logo.svg', true)).toBe(false);
    expect(isRequestBlocked('asset://localhost/cover.jpg', true)).toBe(false);
    expect(isRequestBlocked('not a url', true)).toBe(false);
  });

  it('blocks non-loopback WebView URLs through guardOutgoingRequest and logs them', async () => {
    await setStrictOffline(true);

    expect(() =>
      guardOutgoingRequest('//cdn.example.com/cover.jpg?token=secret', {
        kind: 'webview',
      }),
    ).toThrow(StrictOfflineError);

    expect(getPrivacyLog()[0]).toMatchObject({
      host: 'cdn.example.com',
      path: '/cover.jpg',
      kind: 'webview',
      blocked: true,
    });
  });

  it('blocks non-loopback requests when strict offline is on', async () => {
    await setStrictOffline(true);

    expect(() =>
      guardOutgoingRequest('https://example.com/api/x?token=secret', {
        kind: 'plugin-http',
        pluginId: 'demo',
      }),
    ).toThrow(StrictOfflineError);

    const [entry] = getPrivacyLog();
    expect(entry).toMatchObject({
      host: 'example.com',
      path: '/api/x',
      pluginId: 'demo',
      kind: 'plugin-http',
      blocked: true,
    });
    expect(JSON.stringify(entry)).not.toContain('secret');
  });

  it('allows loopback requests when strict offline is on', async () => {
    await setStrictOffline(true);

    expect(() =>
      guardOutgoingRequest('http://127.0.0.1:6600/status', {
        kind: 'app-api',
      }),
    ).not.toThrow();

    expect(getPrivacyLog()[0]?.blocked).toBeUndefined();
  });

  it('allows non-loopback requests when strict offline is off', async () => {
    expect(() =>
      guardOutgoingRequest('https://example.com/api/x', { kind: 'app-api' }),
    ).not.toThrow();

    expect(getPrivacyLog()).toHaveLength(1);
    expect(getPrivacyLog()[0]?.blocked).toBeUndefined();
  });

  it('blocks ApiClient before it reaches fetch', async () => {
    await setStrictOffline(true);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const client = new TestClient([
      { name: 'example', url: (path) => `https://example.com${path}` },
    ]);

    await expect(client.get('/plugins.json')).rejects.toBeInstanceOf(
      StrictOfflineError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getPrivacyLog()[0]).toMatchObject({
      host: 'example.com',
      path: '/plugins.json',
      kind: 'app-api',
      blocked: true,
    });
  });
});
