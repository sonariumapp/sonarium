import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clearPrivacyLog,
  describeRequestUrl,
  getPrivacyLog,
  PRIVACY_LOG_MAX_ENTRIES,
  recordPrivacyEntry,
  subscribePrivacyLog,
  summarizePrivacyLog,
} from './privacyLog';

describe('privacyLog', () => {
  afterEach(() => {
    clearPrivacyLog();
  });

  it('keeps a bounded ring buffer and drops the oldest entries', () => {
    for (let i = 0; i < PRIVACY_LOG_MAX_ENTRIES + 5; i++) {
      recordPrivacyEntry({
        host: `host-${i}`,
        path: '/x',
        kind: 'app-api',
        atIso: new Date(0).toISOString(),
      });
    }

    const log = getPrivacyLog();
    expect(log).toHaveLength(PRIVACY_LOG_MAX_ENTRIES);
    expect(log[0]?.host).toBe('host-5');
    expect(log.at(-1)?.host).toBe(`host-${PRIVACY_LOG_MAX_ENTRIES + 4}`);
  });

  it('strips query strings and fragments from the recorded path', () => {
    const location = describeRequestUrl(
      'https://example.com/api/plugins?token=supersecret&ref=main#frag',
    );

    expect(location).toMatchObject({
      host: 'example.com',
      path: '/api/plugins',
      isNetwork: true,
    });

    recordPrivacyEntry({
      host: location.host,
      path: location.path,
      kind: 'app-api',
    });

    const serialized = JSON.stringify(getPrivacyLog());
    expect(serialized).not.toContain('supersecret');
    expect(serialized).not.toContain('ref=main');
    expect(serialized).not.toContain('frag');
  });

  it('treats relative and malformed urls as non-network local paths', () => {
    expect(describeRequestUrl('/api/v1/pair?code=1234')).toMatchObject({
      host: 'local',
      path: '/api/v1/pair',
      isNetwork: false,
    });
  });

  it('treats protocol-relative and websocket urls as network requests', () => {
    expect(
      describeRequestUrl('//cdn.example.com/art.jpg?token=secret'),
    ).toMatchObject({
      host: 'cdn.example.com',
      hostname: 'cdn.example.com',
      path: '/art.jpg',
      isNetwork: true,
    });
    expect(describeRequestUrl('wss://example.com/socket')).toMatchObject({
      host: 'example.com',
      path: '/socket',
      isNetwork: true,
    });
  });

  it('summarizes hosts with counts and blocked totals', () => {
    recordPrivacyEntry({ host: 'a.test', path: '/1', kind: 'app-api' });
    recordPrivacyEntry({ host: 'b.test', path: '/2', kind: 'app-api' });
    recordPrivacyEntry({ host: 'a.test', path: '/3', kind: 'plugin-http' });
    recordPrivacyEntry({
      host: 'a.test',
      path: '/4',
      kind: 'plugin-http',
      blocked: true,
    });

    expect(summarizePrivacyLog()).toEqual([
      { host: 'a.test', count: 3, blocked: 1 },
      { host: 'b.test', count: 1, blocked: 0 },
    ]);
  });

  it('notifies subscribers and clears the log', () => {
    const listener = vi.fn();
    const unsubscribe = subscribePrivacyLog(listener);

    recordPrivacyEntry({ host: 'a.test', path: '/', kind: 'app-api' });
    expect(listener).toHaveBeenCalledTimes(1);

    clearPrivacyLog();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(getPrivacyLog()).toEqual([]);

    unsubscribe();
    recordPrivacyEntry({ host: 'b.test', path: '/', kind: 'app-api' });
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
