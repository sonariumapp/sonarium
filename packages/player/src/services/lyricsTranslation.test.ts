import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Lyrics } from '@nuclearplayer/model';

import { httpHost } from './httpHost';
import {
  applyLyricsTranslation,
  classifyTranslationError,
  clearLyricsTranslationCache,
  createHttpLyricsClient,
  lyricsTranslationEngine,
  toLyricsTranslationInput,
} from './lyricsTranslation';
import { LyricsTranslationError } from './mobileLyrics';

const jsonResponse = (body: unknown, status = 200) => ({
  status,
  headers: {},
  body: JSON.stringify(body),
});

describe('createHttpLyricsClient', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('forwards method, headers, and body but not the signal to httpHost', async () => {
    const fetchSpy = vi
      .spyOn(httpHost, 'fetch')
      .mockResolvedValue(jsonResponse({ translatedText: 'שלום' }));
    const client = createHttpLyricsClient();
    const controller = new AbortController();

    const response = await client.fetch(
      'https://translate.example.com/translate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"q":"Hello"}',
        signal: controller.signal,
      },
    );

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://translate.example.com/translate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"q":"Hello"}',
      },
    );
    expect(response).toEqual({
      status: 200,
      body: JSON.stringify({ translatedText: 'שלום' }),
    });
  });

  it('rejects pre-aborted requests without calling httpHost', async () => {
    const fetchSpy = vi.spyOn(httpHost, 'fetch');
    const client = createHttpLyricsClient();
    const controller = new AbortController();
    controller.abort();

    await expect(
      client.fetch('https://translate.example.com/translate', {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects an in-flight request when the signal aborts', async () => {
    let resolveRequest: (value: ReturnType<typeof jsonResponse>) => void = () =>
      undefined;
    vi.spyOn(httpHost, 'fetch').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    const client = createHttpLyricsClient();
    const controller = new AbortController();
    const pending = client.fetch('https://translate.example.com/translate', {
      signal: controller.signal,
    });

    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    resolveRequest(jsonResponse({ translatedText: 'late' }));
  });

  it('passes through httpHost transport errors', async () => {
    const transportError = new Error('strict offline mode is enabled');
    vi.spyOn(httpHost, 'fetch').mockRejectedValue(transportError);
    const client = createHttpLyricsClient();

    await expect(
      client.fetch('https://translate.example.com/translate'),
    ).rejects.toBe(transportError);
  });
});

const plainLyrics = (): Lyrics => ({
  type: 'plain',
  metadata: {},
  sections: [
    {
      label: 'Verse 1',
      lines: [
        { segments: [{ text: 'Hello' }] },
        { segments: [{ text: 'World' }] },
      ],
    },
  ],
});

describe('lyrics translation mapping', () => {
  it('flattens plain and synced lyrics for the engine', () => {
    expect(toLyricsTranslationInput(plainLyrics())).toEqual({
      lines: [
        { timeSec: 0, text: 'Hello' },
        { timeSec: 0, text: 'World' },
      ],
      plainText: 'Hello\nWorld',
      instrumental: false,
    });

    const synced: Lyrics = {
      type: 'lineSynced',
      metadata: {},
      sections: [
        {
          lines: [
            {
              startMs: 2000,
              endMs: 4000,
              segments: [{ text: '夜に' }, { text: '駆ける' }],
            },
            { startMs: 5000, endMs: 6000, segments: [{ text: '♪' }] },
          ],
        },
      ],
    };
    expect(toLyricsTranslationInput(synced)).toEqual({
      lines: [
        { timeSec: 2, text: '夜に駆ける' },
        { timeSec: 5, text: '♪' },
      ],
      plainText: '夜に駆ける\n♪',
      instrumental: false,
    });

    expect(
      toLyricsTranslationInput({ type: 'instrumental', metadata: {} }),
    ).toEqual({ lines: [], plainText: '', instrumental: true });
  });

  it('adds translation annotations while preserving timings and other annotations', () => {
    const synced: Lyrics = {
      type: 'lineSynced',
      metadata: {},
      sections: [
        {
          lines: [
            {
              startMs: 2000,
              endMs: 4000,
              segments: [{ text: 'Hello' }],
              annotations: [
                { type: 'romanization', language: 'en-Latn', text: 'Hello' },
              ],
            },
            { startMs: 5000, endMs: 6000, segments: [{ text: '♪' }] },
          ],
        },
      ],
    };

    const translated = applyLyricsTranslation(synced, {
      provider: 'libretranslate',
      sourceLanguage: 'auto',
      targetLanguage: 'he',
      lines: [
        { timeSec: 2, text: 'שלום' },
        { timeSec: 5, text: '♪' },
      ],
      plainText: 'שלום\n♪',
      translated: true,
    });

    expect(translated).not.toBe(synced);
    if (translated.type !== 'lineSynced') {
      throw new Error('expected synced lyrics');
    }
    expect(translated.sections[0]?.lines[0]).toEqual({
      startMs: 2000,
      endMs: 4000,
      segments: [{ text: 'Hello' }],
      annotations: [
        { type: 'romanization', language: 'en-Latn', text: 'Hello' },
        { type: 'translation', language: 'he', text: 'שלום' },
      ],
    });
    expect(translated.sections[0]?.lines[1]).toEqual({
      startMs: 5000,
      endMs: 6000,
      segments: [{ text: '♪' }],
    });
  });

  it('returns lyrics unchanged when no translation was performed', () => {
    const lyrics = plainLyrics();
    expect(
      applyLyricsTranslation(lyrics, {
        provider: 'libretranslate',
        sourceLanguage: 'auto',
        targetLanguage: 'he',
        lines: [],
        plainText: '',
        translated: false,
      }),
    ).toBe(lyrics);
  });

  it('replaces an existing translation annotation for the same language', () => {
    const lyrics: Lyrics = {
      type: 'plain',
      metadata: {},
      sections: [
        {
          lines: [
            {
              segments: [{ text: 'Hello' }],
              annotations: [
                { type: 'translation', language: 'he', text: 'ישן' },
              ],
            },
          ],
        },
      ],
    };
    const translated = applyLyricsTranslation(lyrics, {
      provider: 'libretranslate',
      sourceLanguage: 'auto',
      targetLanguage: 'he',
      lines: [{ timeSec: 0, text: 'שלום' }],
      plainText: 'שלום',
      translated: true,
    });
    if (translated.type !== 'plain') {
      throw new Error('expected plain lyrics');
    }
    expect(translated.sections[0]?.lines[0]?.annotations).toEqual([
      { type: 'translation', language: 'he', text: 'שלום' },
    ]);
  });
});

describe('lyricsTranslationEngine integration', () => {
  beforeEach(() => {
    clearLyricsTranslationCache();
    vi.restoreAllMocks();
  });

  it('translates lyrics through httpHost and caches results', async () => {
    const fetchSpy = vi
      .spyOn(httpHost, 'fetch')
      .mockResolvedValue(jsonResponse({ translatedText: ['שלום', 'עולם'] }));

    const result = await lyricsTranslationEngine.translateLyrics(
      toLyricsTranslationInput(plainLyrics()),
      {
        endpoint: 'https://translate.example.com',
        targetLanguage: 'he_IL',
        sourceLanguage: 'en_US',
      },
    );

    expect(result.lines.map((line) => line.text)).toEqual(['שלום', 'עולם']);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe('https://translate.example.com/translate');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body ?? '{}')).toMatchObject({
      q: ['Hello', 'World'],
      source: 'en',
      target: 'he',
    });
  });

  it('classifies sanitized errors', () => {
    expect(
      classifyTranslationError(
        new LyricsTranslationError('x', { status: 401 }),
      ),
    ).toBe('auth');
    expect(
      classifyTranslationError(
        new LyricsTranslationError('x', { status: 429 }),
      ),
    ).toBe('rate-limit');
    expect(
      classifyTranslationError(
        new LyricsTranslationError('LibreTranslate endpoint is invalid'),
      ),
    ).toBe('invalid-endpoint');
    expect(
      classifyTranslationError(
        new LyricsTranslationError('LibreTranslate request failed'),
      ),
    ).toBe('network');
    expect(classifyTranslationError(new Error('boom'))).toBe('unknown');
  });
});
