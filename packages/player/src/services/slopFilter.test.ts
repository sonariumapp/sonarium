import { afterEach, describe, expect, it } from 'vitest';

import { setSetting } from '../stores/settingsStore';
import {
  CEVVAL_YOUTUBE_CHANNEL_IDS,
  CEVVAL_YOUTUBE_HANDLES,
  SLOP_LIST_SNAPSHOT,
  SOUL_OVER_AI_ARTISTS,
} from './slopData';
import {
  explainSlopAlbum,
  explainSlopArtist,
  explainSlopArtistName,
  explainSlopArtistText,
  explainSlopText,
  explainSlopTrack,
  isHideSlopEnabled,
  isSlopAlbum,
  isSlopArtist,
  isSlopArtistName,
  isSlopArtistText,
  isSlopRelease,
  isSlopText,
  isSlopTrack,
  SLOP_SOURCES,
  withoutSlop,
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

  it('explains which source and field matched', () => {
    expect(explainSlopText('Suno AI', 'title')).toEqual({
      source: 'ai-wording',
      field: 'title',
      value: 'Suno AI',
    });
    expect(explainSlopArtistName('1950 SoulClub')).toEqual({
      source: 'soul-over-ai',
      field: 'artist',
      value: '1950 SoulClub',
    });
    expect(explainSlopArtistName('The Professor Nick Harrison')).toEqual({
      source: 'soul-over-ai',
      field: 'artist',
      value: 'The Professor Nick Harrison',
    });
    const cevvalHandle = CEVVAL_YOUTUBE_HANDLES[0];
    expect(explainSlopArtistName(cevvalHandle)?.source).toBe('cevval-youtube');
    expect(explainSlopArtistName('Meshuggah')).toBeNull();
    expect(explainSlopText('Tool')).toBeNull();

    const source = { provider: 'deezer', id: '1' };
    const track = {
      title: 'Ordinary Title',
      artists: [
        {
          name: 'Ordinary Name',
          source: {
            provider: 'youtube',
            id: CEVVAL_YOUTUBE_CHANNEL_IDS[0],
          },
        },
      ],
      source,
    };
    expect(explainSlopTrack(track)).toEqual([
      {
        source: 'cevval-youtube',
        field: 'youtube-channel',
        value: CEVVAL_YOUTUBE_CHANNEL_IDS[0],
      },
    ]);
    expect(isSlopTrack(track)).toBe(true);

    expect(
      explainSlopAlbum({
        title: 'AI Generated Album',
        artists: [{ name: 'Ordinary Name', source }],
        source,
      }),
    ).toEqual([
      {
        source: 'ai-wording',
        field: 'title',
        value: 'AI Generated Album',
      },
    ]);
    expect(
      explainSlopArtist({
        name: 'Ordinary Name',
        source,
      }),
    ).toEqual([]);
    expect(isSlopArtist({ name: 'Ordinary Name', source })).toBe(false);
  });

  it('matches comma-separated artist strings and release cards consistently', () => {
    expect(isSlopArtistText('Meshuggah, Tool')).toBe(false);
    expect(isSlopArtistText('Meshuggah, 1950 SoulClub')).toBe(true);
    expect(explainSlopArtistText('Meshuggah, 1950 SoulClub')).toEqual({
      source: 'soul-over-ai',
      field: 'artist',
      value: '1950 SoulClub',
    });
    expect(isSlopRelease('Ordinary Album', 'Meshuggah, 1950 SoulClub')).toBe(
      true,
    );
    expect(isSlopRelease('Suno AI', 'Meshuggah')).toBe(true);
    expect(isSlopRelease('Ordinary Album', 'Meshuggah')).toBe(false);
  });

  it('filters only when enabled and exposes list source metadata', () => {
    const items = ['safe', 'suno ai', 'also safe'];
    const matcher = (value: string) => isSlopText(value);
    expect(withoutSlop(items, true, matcher)).toEqual(['safe', 'also safe']);
    expect(withoutSlop(items, false, matcher)).toEqual(items);
    expect(items).toEqual(['safe', 'suno ai', 'also safe']);

    expect(SLOP_SOURCES.map((source) => source.id)).toEqual([
      'ai-wording',
      'soul-over-ai',
      'cevval-youtube',
    ]);
    for (const source of SLOP_SOURCES) {
      expect(source.snapshot).toBe(SLOP_LIST_SNAPSHOT);
      expect(source.count).toBeGreaterThan(0);
      expect(source.license.length).toBeGreaterThan(0);
    }
  });
});
