import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { applyArtworkUrlFilter } from '@nuclearplayer/ui';

import { setSetting } from '../stores/settingsStore';
import {
  filterArtworkSet,
  filterArtworkUrl,
  filterArtworkUrls,
  isArtworkUrlAllowed,
  pickArtwork,
} from './artwork';
import { STRICT_OFFLINE_SETTING_ID } from './privacyGuard';

const setStrictOffline = (value: boolean): Promise<void> =>
  setSetting(STRICT_OFFLINE_SETTING_ID, value);

describe('artwork strict-offline filtering', () => {
  beforeEach(async () => {
    await setStrictOffline(false);
  });

  afterEach(async () => {
    await setStrictOffline(false);
  });

  it('allows remote artwork while strict offline is off', () => {
    expect(isArtworkUrlAllowed('https://cdn.example.com/cover.jpg')).toBe(true);
    expect(filterArtworkUrl('https://cdn.example.com/cover.jpg')).toBe(
      'https://cdn.example.com/cover.jpg',
    );
  });

  it('filters remote artwork while keeping local and loopback artwork', async () => {
    await setStrictOffline(true);

    expect(isArtworkUrlAllowed('https://cdn.example.com/cover.jpg')).toBe(
      false,
    );
    expect(isArtworkUrlAllowed('//cdn.example.com/cover.jpg')).toBe(false);
    expect(isArtworkUrlAllowed('http://127.0.0.1:9100/local/cover.jpg')).toBe(
      true,
    );
    expect(isArtworkUrlAllowed('http://localhost:9100/local/cover.jpg')).toBe(
      true,
    );
    expect(isArtworkUrlAllowed('data:image/png;base64,abc')).toBe(true);
    expect(isArtworkUrlAllowed('blob:https://tauri.localhost/1')).toBe(true);
    expect(isArtworkUrlAllowed('asset://localhost/cover.jpg')).toBe(true);

    expect(filterArtworkUrl('https://cdn.example.com/cover.jpg')).toBe(
      undefined,
    );
    expect(filterArtworkUrl('https://cdn.example.com/cover.jpg', false)).toBe(
      'https://cdn.example.com/cover.jpg',
    );
    expect(
      filterArtworkUrls(
        [
          'https://cdn.example.com/one.jpg',
          'http://127.0.0.1:9100/local/two.jpg',
          'data:image/png;base64,abc',
        ],
        true,
      ),
    ).toEqual([
      'http://127.0.0.1:9100/local/two.jpg',
      'data:image/png;base64,abc',
    ]);
  });

  it('drops blocked artwork items before picking a fallback cover', async () => {
    const set = {
      items: [
        {
          url: 'https://cdn.example.com/remote.jpg',
          width: 512,
          height: 512,
          purpose: 'cover' as const,
        },
        {
          url: 'http://127.0.0.1:9100/local/cover.jpg',
          width: 64,
          height: 64,
          purpose: 'thumbnail' as const,
        },
      ],
    };

    expect(pickArtwork(set, 'cover', 512)?.url).toBe(
      'https://cdn.example.com/remote.jpg',
    );

    await setStrictOffline(true);

    expect(pickArtwork(set, 'cover', 512)?.url).toBe(
      'http://127.0.0.1:9100/local/cover.jpg',
    );
    expect(filterArtworkSet(set)?.items).toHaveLength(1);
    expect(
      filterArtworkSet({
        items: [{ url: 'https://cdn.example.com/remote.jpg' }],
      }),
    ).toBeUndefined();
  });

  it('installs the strict-offline filter for shared UI artwork images', async () => {
    expect(applyArtworkUrlFilter('https://cdn.example.com/cover.jpg')).toBe(
      'https://cdn.example.com/cover.jpg',
    );

    await setStrictOffline(true);

    expect(
      applyArtworkUrlFilter('https://cdn.example.com/cover.jpg'),
    ).toBeUndefined();
    expect(applyArtworkUrlFilter('asset://localhost/cover.jpg')).toBe(
      'asset://localhost/cover.jpg',
    );
  });

  it('returns undefined instead of an empty-url artwork fallback', () => {
    expect(
      pickArtwork(
        { items: [{ url: '' }, { url: 'https://cdn.example.com/a.jpg' }] },
        'thumbnail',
        64,
        true,
      ),
    ).toBeUndefined();
  });
});
