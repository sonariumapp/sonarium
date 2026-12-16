import { afterEach, describe, expect, it } from 'vitest';

import { applyArtworkUrlFilter, setArtworkUrlFilter } from './artworkFilter';

describe('artworkFilter', () => {
  afterEach(() => {
    setArtworkUrlFilter(undefined);
  });

  it('is an identity filter until the app installs one', () => {
    expect(applyArtworkUrlFilter('https://example.com/a.jpg')).toBe(
      'https://example.com/a.jpg',
    );
    expect(applyArtworkUrlFilter(undefined)).toBeUndefined();
  });

  it('drops URLs rejected by the installed filter and can be reset', () => {
    setArtworkUrlFilter((url) =>
      url?.startsWith('https://blocked.test') ? undefined : url,
    );

    expect(applyArtworkUrlFilter('https://blocked.test/a.jpg')).toBeUndefined();
    expect(applyArtworkUrlFilter('https://allowed.test/a.jpg')).toBe(
      'https://allowed.test/a.jpg',
    );

    setArtworkUrlFilter(undefined);
    expect(applyArtworkUrlFilter('https://blocked.test/a.jpg')).toBe(
      'https://blocked.test/a.jpg',
    );
  });
});
