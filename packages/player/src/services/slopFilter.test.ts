import { afterEach, describe, expect, it } from 'vitest';

import { setSetting } from '../stores/settingsStore';
import {
  isHideSlopEnabled,
  isSlopAlbum,
  isSlopArtist,
  isSlopText,
  isSlopTrack,
} from './slopFilter';

afterEach(async () => {
  await setSetting('appearance.hideSlop', true);
});

describe('slopFilter', () => {
  it('matches explicit AI music wording', () => {
    expect(isSlopText('Suno AI')).toBe(true);
    expect(isSlopText('AI cover of Bohemian Rhapsody')).toBe(true);
    expect(isSlopText('A.I. generated song')).toBe(true);
    expect(isSlopText('made with Udio')).toBe(true);
    expect(isSlopText('Artificial Intelligence Music')).toBe(true);
  });

  it('leaves names that merely contain letters alone', () => {
    expect(isSlopText('Tool')).toBe(false);
    expect(isSlopText('A Perfect Circle')).toBe(false);
    expect(isSlopText('Audio')).toBe(false);
    expect(isSlopText('Sunn O)))')).toBe(false);
    expect(isSlopText('AI')).toBe(false);
    expect(isSlopText('Aim')).toBe(false);
  });

  it('checks tracks, albums and artists', () => {
    const source = { provider: 'test', id: '1' };
    expect(
      isSlopTrack({
        title: 'Song',
        artists: [{ name: 'Suno', source }],
        source,
      }),
    ).toBe(true);
    expect(
      isSlopAlbum({
        title: 'AI generated album',
        source,
      }),
    ).toBe(true);
    expect(isSlopArtist({ name: 'Udio', source })).toBe(true);
    expect(
      isSlopTrack({
        title: 'Schism',
        artists: [{ name: 'TOOL', source }],
        source,
      }),
    ).toBe(false);
  });

  it('is on by default and can be turned off', async () => {
    expect(isHideSlopEnabled()).toBe(true);
    await setSetting('appearance.hideSlop', false);
    expect(isHideSlopEnabled()).toBe(false);
  });
});
