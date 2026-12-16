import { afterEach, describe, expect, it } from 'vitest';

import { setSetting } from '../../stores/settingsStore';
import { PlaylistBuilder } from '../../test/builders/PlaylistBuilder';
import { STRICT_OFFLINE_SETTING_ID } from '../privacyGuard';
import { buildThumbnails } from './buildThumbnails';

const setStrictOffline = (value: boolean): Promise<void> =>
  setSetting(STRICT_OFFLINE_SETTING_ID, value);

afterEach(async () => {
  await setStrictOffline(false);
});

describe('buildThumbnails', () => {
  it('uses the custom playlist artwork first', () => {
    const playlist = new PlaylistBuilder()
      .withArtwork('https://example.com/custom.jpg')
      .withTrackArtworks([
        'https://example.com/track-one.jpg',
        'https://example.com/track-two.jpg',
      ])
      .build();

    expect(buildThumbnails(playlist)).toEqual([
      'https://example.com/custom.jpg',
    ]);
  });

  it('builds a mosaic from four unique track covers', () => {
    const playlist = new PlaylistBuilder()
      .withTrackArtworks([
        'https://example.com/one.jpg',
        'https://example.com/two.jpg',
        'https://example.com/three.jpg',
        'https://example.com/four.jpg',
        'https://example.com/one.jpg',
      ])
      .build();

    expect(buildThumbnails(playlist)).toEqual([
      'https://example.com/one.jpg',
      'https://example.com/two.jpg',
      'https://example.com/three.jpg',
      'https://example.com/four.jpg',
    ]);
  });

  it('shows a single cover when there are fewer than four unique covers', () => {
    const playlist = new PlaylistBuilder()
      .withTrackArtworks([
        'https://example.com/one.jpg',
        'https://example.com/two.jpg',
        'https://example.com/three.jpg',
      ])
      .build();

    expect(buildThumbnails(playlist)).toEqual(['https://example.com/one.jpg']);
  });
});

describe('buildThumbnails strict offline', () => {
  it('drops remote artwork while strict offline is on but keeps local artwork', async () => {
    const playlist = new PlaylistBuilder()
      .withArtwork('https://example.com/custom.jpg')
      .withTrackArtworks([
        'https://example.com/track-one.jpg',
        'http://127.0.0.1:9100/local/cover.jpg',
      ])
      .build();

    await setStrictOffline(true);

    expect(buildThumbnails(playlist)).toEqual([
      'http://127.0.0.1:9100/local/cover.jpg',
    ]);
    expect(buildThumbnails(playlist, false)).toEqual([
      'https://example.com/custom.jpg',
    ]);
  });
});
