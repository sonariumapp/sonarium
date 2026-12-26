import { describe, expect, it } from 'vitest';

import { playlistImportSearchSchema } from './playlists/import.$providerId';
import { playlistsSearchSchema } from './playlists/index';

describe('playlist route search schemas', () => {
  it('normalizes duplicate and missing import urls instead of throwing', () => {
    expect(playlistImportSearchSchema.parse({})).toEqual({ url: '' });
    expect(
      playlistImportSearchSchema.parse({ url: ['first', 'second'] }),
    ).toEqual({ url: 'first' });
    expect(playlistImportSearchSchema.parse({ url: 42 })).toEqual({
      url: '42',
    });
  });

  it('normalizes duplicate and invalid folder params instead of throwing', () => {
    expect(playlistsSearchSchema.parse({})).toEqual({});
    expect(playlistsSearchSchema.parse({ folder: 'work' })).toEqual({
      folder: 'work',
    });
    expect(
      playlistsSearchSchema.parse({ folder: ['first', 'second'] }),
    ).toEqual({ folder: 'first' });
    expect(playlistsSearchSchema.parse({ folder: 42 })).toEqual({
      folder: '42',
    });
  });
});
