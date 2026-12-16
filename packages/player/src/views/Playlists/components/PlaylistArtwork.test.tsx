import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { STRICT_OFFLINE_SETTING_ID } from '../../../services/privacyGuard';
import { setSetting } from '../../../stores/settingsStore';
import { PlaylistArtwork } from './PlaylistArtwork';

vi.mock('motion/react', async () => {
  const actual = await vi.importActual('motion/react');
  return {
    ...actual,
    useReducedMotion: () => true,
  };
});

describe('PlaylistArtwork', () => {
  it('(Snapshot) renders mosaic when 4+ thumbnails provided', () => {
    const { container } = render(
      <PlaylistArtwork
        name="Test Playlist"
        thumbnails={[
          'https://example.com/1.jpg',
          'https://example.com/2.jpg',
          'https://example.com/3.jpg',
          'https://example.com/4.jpg',
        ]}
      />,
    );
    expect(container).toMatchSnapshot();
  });

  it('(Snapshot) renders single image when fewer than 4 thumbnails', () => {
    const { container } = render(
      <PlaylistArtwork
        name="Test Playlist"
        thumbnails={['https://example.com/1.jpg']}
      />,
    );
    expect(container).toMatchSnapshot();
  });

  it('(Snapshot) renders placeholder when no thumbnails', () => {
    const { container } = render(
      <PlaylistArtwork name="Test Playlist" thumbnails={[]} />,
    );
    expect(container).toMatchSnapshot();
  });

  it('(Snapshot) renders placeholder when thumbnails undefined', () => {
    const { container } = render(<PlaylistArtwork name="Test Playlist" />);
    expect(container).toMatchSnapshot();
  });

  it('hides remote thumbnails when strict offline is on', async () => {
    await setSetting(STRICT_OFFLINE_SETTING_ID, true);
    try {
      const { container } = render(
        <PlaylistArtwork
          name="Test Playlist"
          thumbnails={['https://example.com/1.jpg']}
        />,
      );
      expect(container.querySelector('img')).toBeNull();
    } finally {
      await setSetting(STRICT_OFFLINE_SETTING_ID, false);
    }
  });
});

afterEach(async () => {
  await setSetting(STRICT_OFFLINE_SETTING_ID, false);
});
