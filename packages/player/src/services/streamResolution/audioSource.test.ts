import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { StreamCandidate } from '@nuclearplayer/model';

import { setSetting } from '../../stores/settingsStore';
import { STRICT_OFFLINE_SETTING_ID, StrictOfflineError } from '../privacyGuard';
import { resetStreamServerInfoForTests } from '../streamServer';
import { AudioSourceFactory } from './audioSource';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string) => {
    if (command === 'stream_server_port') {
      return 9200;
    }
    if (command === 'stream_server_token') {
      return 'secret-token';
    }
    return null;
  }),
}));

const candidate = (url: string): StreamCandidate => ({
  id: 'cand-1',
  title: 'Track',
  failed: false,
  source: { provider: 'test', id: 'cand-1' },
  stream: {
    url,
    protocol: 'https',
    source: { provider: 'test', id: 'cand-1' },
  },
});

const b64url = (value: string): string =>
  btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

describe('AudioSourceFactory stream-server auth', () => {
  beforeEach(() => {
    resetStreamServerInfoForTests();
  });

  it('includes the per-launch token on proxied remote streams', async () => {
    const factory = new AudioSourceFactory();
    const source = await factory.fromCandidate(
      candidate('https://cdn.example/audio.mp3'),
    );

    expect(source.url).toBe(
      `http://127.0.0.1:9200/stream/${b64url('https://cdn.example/audio.mp3')}?token=secret-token`,
    );
  });

  it('rebases persisted loopback server urls instead of proxying them', async () => {
    const factory = new AudioSourceFactory();
    const source = await factory.fromCandidate(
      candidate('http://127.0.0.1:9100/media/L3N0b3JhZ2UvYS5mbGFj?token=stale'),
    );

    expect(source.url).toBe(
      'http://127.0.0.1:9200/media/L3N0b3JhZ2UvYS5mbGFj?token=secret-token',
    );
  });

  it('blocks remote hls streams in strict offline mode', async () => {
    await setSetting(STRICT_OFFLINE_SETTING_ID, true);
    try {
      const factory = new AudioSourceFactory();
      const hls: StreamCandidate = {
        ...candidate('https://cdn.example/live.m3u8'),
        stream: {
          ...candidate('https://cdn.example/live.m3u8').stream!,
          protocol: 'hls',
        },
      };

      await expect(factory.fromCandidate(hls)).rejects.toBeInstanceOf(
        StrictOfflineError,
      );
    } finally {
      await setSetting(STRICT_OFFLINE_SETTING_ID, false);
    }
  });

  it('blocks direct remote native streams in strict offline mode', async () => {
    await setSetting(STRICT_OFFLINE_SETTING_ID, true);
    try {
      const factory = new AudioSourceFactory();
      const direct: StreamCandidate = {
        ...candidate('https://apiv2.monochrome.st/stream/track:secret'),
        source: { provider: 'sonarium-monochrome', id: 'cand-1' },
      };

      await expect(factory.fromCandidate(direct)).rejects.toBeInstanceOf(
        StrictOfflineError,
      );
    } finally {
      await setSetting(STRICT_OFFLINE_SETTING_ID, false);
    }
  });

  it('still allows loopback stream-server urls in strict offline mode', async () => {
    await setSetting(STRICT_OFFLINE_SETTING_ID, true);
    try {
      const factory = new AudioSourceFactory();
      const source = await factory.fromCandidate(
        candidate(
          'http://127.0.0.1:9100/media/L3N0b3JhZ2UvYS5mbGFj?token=stale',
        ),
      );

      expect(source.url).toBe(
        'http://127.0.0.1:9200/media/L3N0b3JhZ2UvYS5mbGFj?token=secret-token',
      );
    } finally {
      await setSetting(STRICT_OFFLINE_SETTING_ID, false);
    }
  });
});
