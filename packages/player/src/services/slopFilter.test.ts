import { afterEach, describe, expect, it } from 'vitest';

import { setSetting } from '../stores/settingsStore';
import {
  CEVVAL_YOUTUBE_CHANNEL_IDS,
  CEVVAL_YOUTUBE_HANDLES,
  SLOP_LIST_SNAPSHOT,
  SOUL_OVER_AI_ARTISTS,
} from './slopData';
import {
  isHideSlopEnabled,
  isSlopAlbum,
  isSlopArtist,
  isSlopArtistName,
  isSlopText,
  isSlopTrack,
} from './slopFilter';

afterEach(async () => {
  await setSetting('core.appearance.hideSlop', true);
});

describe('slopFilter', () => {
  it('matches explicit AI music wording', () => {
    expect(isSlopText('Suno AI')).toBe(true);
    expect(isSlopText('SunoAI')).toBe(true);
    expect(isSlopText('AI cover of Bohemian Rhapsody')).toBe(true);
    expect(isSlopText('A.I. generated song')).toBe(true);
    expect(isSlopText('AI–generated track')).toBe(true);
    expect(isSlopText('made with Udio')).toBe(true);
    expect(isSlopText('Produced by AI')).toBe(true);
    expect(isSlopText('Artificial Intelligence Music')).toBe(true);
  });

  it('leaves names that merely contain letters alone', () => {
    expect(isSlopText('Tool')).toBe(false);
    expect(isSlopText('A Perfect Circle')).toBe(false);
    expect(isSlopText('Audio')).toBe(false);
    expect(isSlopText('Sunn O)))')).toBe(false);
    expect(isSlopText('AI')).toBe(false);
    expect(isSlopText('Aim')).toBe(false);
    expect(isSlopText('Suno')).toBe(false);
    expect(isSlopText('Artificial Intelligence')).toBe(false);
    expect(isSlopText('aimusic')).toBe(false);
  });

  it('checks tracks, albums and artists', () => {
    const source = { provider: 'test', id: '1' };
    expect(
      isSlopTrack({
        title: 'Song',
        artists: [{ name: 'Suno AI', source }],
        source,
      }),
    ).toBe(true);
    expect(
      isSlopAlbum({
        title: 'AI generated album',
        source,
      }),
    ).toBe(true);
    expect(isSlopArtist({ name: 'Udio AI', source })).toBe(true);
    expect(
      isSlopTrack({
        title: 'Schism',
        artists: [{ name: 'TOOL', source }],
        source,
      }),
    ).toBe(false);
  });

  it('uses the Soul Over AI directory and Cevval YouTube blocklist', () => {
    expect(SLOP_LIST_SNAPSHOT).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(SOUL_OVER_AI_ARTISTS.length).toBeGreaterThan(1000);
    expect(CEVVAL_YOUTUBE_HANDLES.length).toBeGreaterThan(500);
    expect(CEVVAL_YOUTUBE_CHANNEL_IDS.length).toBeGreaterThan(500);

    expect(isSlopArtistName('1950 SoulClub')).toBe(true);
    expect(isSlopArtistName('1950-soulclub')).toBe(true);
    expect(isSlopArtistName('10MM')).toBe(true);
    expect(isSlopArtistName('Anatolian Lab')).toBe(true);
    expect(isSlopArtistName('"The Professor" Nick Harrison')).toBe(true);
    expect(isSlopArtistName('Meshuggah')).toBe(false);
    expect(isSlopArtistName('TOOL')).toBe(false);

    const source = { provider: 'youtube', id: 'abc' };
    expect(
      isSlopTrack({
        title: 'Some Song',
        artists: [{ name: '1950 SoulClub', source }],
        source,
      }),
    ).toBe(true);
    expect(
      isSlopTrack({
        title: 'Some Song',
        artists: [
          {
            name: 'Real Artist',
            source: { provider: 'youtube', id: 'UCfEyz1qa5934AyDOxYGEmBA' },
          },
        ],
        source,
      }),
    ).toBe(true);
    expect(
      isSlopAlbum({
        title: 'An Album',
        artists: [{ name: '10mm', source }],
        source,
      }),
    ).toBe(true);

    // Short directory names must not match ordinary track titles.
    expect(
      isSlopTrack({
        title: 'So',
        artists: [{ name: 'TOOL', source }],
        source,
      }),
    ).toBe(false);
  });

  it('is on by default and can be turned off', async () => {
    expect(isHideSlopEnabled()).toBe(true);
    await setSetting('core.appearance.hideSlop', false);
    expect(isHideSlopEnabled()).toBe(false);
  });
});
