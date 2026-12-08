import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { ApiClient } from '../apis/ApiClient';
import { setSetting } from '../stores/settingsStore';
import {
  guardOutgoingRequest,
  isLoopbackHostname,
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
    expect(isLoopbackHostname('example.com')).toBe(false);
    expect(isLoopbackHostname('128.0.0.1')).toBe(false);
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
