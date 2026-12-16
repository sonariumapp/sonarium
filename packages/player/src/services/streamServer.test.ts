import { describe, expect, it } from 'vitest';

import {
  appendStreamAuthToken,
  isLoopbackStreamServerUrl,
  withCurrentStreamServerAuth,
} from './streamServer';

describe('streamServer helpers', () => {
  it('adds the auth token to new or existing query strings', () => {
    expect(
      appendStreamAuthToken('http://127.0.0.1:9100/local/a.mp3', 'abc'),
    ).toBe('http://127.0.0.1:9100/local/a.mp3?token=abc');
    expect(
      appendStreamAuthToken('http://127.0.0.1:9100/local/a.mp3?x=1', 'a b'),
    ).toBe('http://127.0.0.1:9100/local/a.mp3?x=1&token=a%20b');
    expect(appendStreamAuthToken('http://127.0.0.1:9100/local/a.mp3', '')).toBe(
      'http://127.0.0.1:9100/local/a.mp3',
    );
  });

  it('recognizes only loopback stream-server routes', () => {
    expect(isLoopbackStreamServerUrl('http://127.0.0.1:9100/stream/abc')).toBe(
      true,
    );
    expect(isLoopbackStreamServerUrl('http://localhost:9101/local/a.mp3')).toBe(
      true,
    );
    expect(isLoopbackStreamServerUrl('http://127.0.0.1:9100/media/L3g=')).toBe(
      true,
    );
    expect(isLoopbackStreamServerUrl('https://127.0.0.1:9100/stream/abc')).toBe(
      false,
    );
    expect(isLoopbackStreamServerUrl('http://127.0.0.1:9100/other/abc')).toBe(
      false,
    );
    expect(isLoopbackStreamServerUrl('http://127.0.0.1.evil/stream/abc')).toBe(
      false,
    );
    expect(isLoopbackStreamServerUrl('not a url')).toBe(false);
  });

  it('rebases persisted loopback urls to the current port and token', () => {
    expect(
      withCurrentStreamServerAuth(
        'http://127.0.0.1:9100/local/track%20one.mp3?token=old',
        { port: 9200, token: 'new-token' },
      ),
    ).toBe('http://127.0.0.1:9200/local/track%20one.mp3?token=new-token');
    expect(
      withCurrentStreamServerAuth('https://cdn.example/a.mp3', {
        port: 9200,
        token: 'new-token',
      }),
    ).toBe('https://cdn.example/a.mp3');
  });
});
