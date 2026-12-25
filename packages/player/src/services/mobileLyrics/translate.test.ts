import { describe, expect, it, vi } from 'vitest';

import {
  createLyricsTranslationEngine,
  SONARIUM_TRANSLATION_LANGUAGES,
  toLibreTranslateLanguage,
} from './translate';
import type {
  LyricsHttp,
  LyricsHttpRequestInit,
  LyricsTranslationInput,
} from './types';

type Call = { url: string; init?: LyricsHttpRequestInit };

const createHttp = (
  handler: (
    url: string,
    init?: LyricsHttpRequestInit,
  ) => {
    status: number;
    body: string;
  },
) => {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string, init?: LyricsHttpRequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  });
  const http: LyricsHttp = { fetch };
  return { http, calls, fetch };
};

const jsonResponse = (value: unknown, status = 200) => ({
  status,
  body: JSON.stringify(value),
});

const lyrics = (): LyricsTranslationInput => ({
  lines: [
    { timeSec: 1, text: 'Hello' },
    { timeSec: 2.5, text: 'World' },
    { timeSec: 4, text: 'Hello' },
    { timeSec: 5, text: '♪' },
  ],
  plainText: 'Hello\nWorld\nHello\n♪',
  instrumental: false,
});

describe('lyrics language mapping', () => {
  it('maps every supported Sonarium locale to a LibreTranslate code', () => {
    expect(Object.keys(SONARIUM_TRANSLATION_LANGUAGES)).toHaveLength(11);
    expect(toLibreTranslateLanguage('he_IL')).toBe('he');
    expect(toLibreTranslateLanguage('he-IL')).toBe('he');
    expect(toLibreTranslateLanguage('en_US')).toBe('en');
    expect(toLibreTranslateLanguage('pt_BR')).toBe('pt');
    expect(toLibreTranslateLanguage('zh_CN')).toBe('zh');
    expect(toLibreTranslateLanguage('fr')).toBe('fr');
    expect(toLibreTranslateLanguage('')).toBe('');
  });
});

describe('LibreTranslate lyrics translation engine', () => {
  it('translates synced lines, preserves timestamps, and sends a batched request', async () => {
    const { http, calls } = createHttp((url, init) => {
      expect(url).toBe('https://translate.example.com/translate');
      expect(init?.method).toBe('POST');
      expect(init?.headers?.['Content-Type']).toBe('application/json');
      expect(init?.headers?.['User-Agent']).toBeTruthy();
      const body = JSON.parse(init?.body ?? '{}');
      expect(body).toEqual({
        q: ['Hello', 'World'],
        source: 'auto',
        target: 'he',
        format: 'text',
        api_key: 'test-key',
      });
      return jsonResponse({ translatedText: ['שלום', 'עולם'] });
    });
    const engine = createLyricsTranslationEngine({ http });

    const result = await engine.translateLyrics(lyrics(), {
      endpoint: 'https://translate.example.com/',
      targetLanguage: 'he_IL',
      apiKey: 'test-key',
    });

    expect(calls).toHaveLength(1);
    expect(result).toEqual({
      provider: 'libretranslate',
      sourceLanguage: 'auto',
      targetLanguage: 'he',
      lines: [
        { timeSec: 1, text: 'שלום' },
        { timeSec: 2.5, text: 'עולם' },
        { timeSec: 4, text: 'שלום' },
        { timeSec: 5, text: '♪' },
      ],
      plainText: 'שלום\nעולם\nשלום\n♪',
      translated: true,
    });
  });

  it('translates plain text line by line and keeps blank lines', async () => {
    const request = vi.fn(
      async (_url: string, init?: LyricsHttpRequestInit) => {
        const body = JSON.parse(init?.body ?? '{}');
        const map: Record<string, string> = {
          'First line': 'שורה ראשונה',
          'Second line': 'שורה שנייה',
        };
        return jsonResponse({ translatedText: map[String(body.q)] ?? '' });
      },
    );
    const engine = createLyricsTranslationEngine({ http: { fetch: request } });

    const result = await engine.translateLyrics(
      {
        lines: [],
        plainText: 'First line\n\nSecond line',
        instrumental: false,
      },
      {
        endpoint: 'https://translate.example.com/translate',
        targetLanguage: 'he_IL',
        sourceLanguage: 'en_US',
        batchSize: 1,
      },
    );

    expect(request).toHaveBeenCalledTimes(2);
    expect(result.lines).toEqual([]);
    expect(result.plainText).toBe('שורה ראשונה\n\nשורה שנייה');
    expect(result.translated).toBe(true);
    expect(result.sourceLanguage).toBe('en');
  });

  it('skips API calls for instrumental, empty, or already-translated lyrics', async () => {
    const { http, fetch } = createHttp(() => jsonResponse({}));
    const engine = createLyricsTranslationEngine({ http });
    const options = {
      endpoint: 'https://translate.example.com',
      targetLanguage: 'he_IL',
    };

    const instrumental = await engine.translateLyrics(
      { lines: [], plainText: '', instrumental: true },
      options,
    );
    const empty = await engine.translateLyrics(
      { lines: [], plainText: '   ', instrumental: false },
      options,
    );
    const sameLanguage = await engine.translateLyrics(
      {
        lines: [{ timeSec: 1, text: 'שלום' }],
        plainText: 'שלום',
        instrumental: false,
      },
      { ...options, sourceLanguage: 'he_IL' },
    );

    expect(fetch).not.toHaveBeenCalled();
    expect(instrumental.translated).toBe(false);
    expect(empty.translated).toBe(false);
    expect(sameLanguage.translated).toBe(false);
    expect(sameLanguage.lines[0]).toEqual({ timeSec: 1, text: 'שלום' });
  });

  it('caches translations and can clear the cache', async () => {
    const { http, fetch } = createHttp((_url, init) => {
      const body = JSON.parse(init?.body ?? '{}');
      expect(body.q).toEqual(['Hello', 'World']);
      return jsonResponse({ translatedText: ['שלום', 'עולם'] });
    });
    const engine = createLyricsTranslationEngine({ http });
    const options = {
      endpoint: 'https://translate.example.com',
      targetLanguage: 'he_IL',
    };

    await engine.translateLyrics(lyrics(), options);
    await engine.translateLyrics(lyrics(), options);
    expect(fetch).toHaveBeenCalledTimes(1);

    engine.clearCache();
    await engine.translateLyrics(lyrics(), options);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('splits large line sets into batches and passes abort signals', async () => {
    const { http, calls } = createHttp((_url, init) => {
      const body = JSON.parse(init?.body ?? '{}');
      if (Array.isArray(body.q)) {
        return jsonResponse({
          translatedText: body.q.map((line: string) => `T:${line}`),
        });
      }
      return jsonResponse({ translatedText: `T:${body.q}` });
    });
    const controller = new AbortController();
    const engine = createLyricsTranslationEngine({ http });

    const result = await engine.translateLyrics(
      {
        lines: [
          { timeSec: 1, text: 'One' },
          { timeSec: 2, text: 'Two' },
          { timeSec: 3, text: 'Three' },
        ],
        plainText: '',
        instrumental: false,
      },
      {
        endpoint: 'https://translate.example.com',
        targetLanguage: 'de_DE',
        batchSize: 2,
        signal: controller.signal,
      },
    );

    expect(calls).toHaveLength(2);
    expect(calls.every((call) => call.init?.signal === controller.signal)).toBe(
      true,
    );
    expect(result.lines.map((line) => line.text)).toEqual([
      'T:One',
      'T:Two',
      'T:Three',
    ]);
  });

  it('handles a plain string response for a single line', async () => {
    const { http } = createHttp((_url, init) => {
      const body = JSON.parse(init?.body ?? '{}');
      expect(body.q).toBe('Solo');
      return jsonResponse({ translatedText: 'בודד' });
    });
    const engine = createLyricsTranslationEngine({ http });

    const result = await engine.translateLyrics(
      {
        lines: [{ timeSec: 0, text: 'Solo' }],
        plainText: '',
        instrumental: false,
      },
      {
        endpoint: 'https://translate.example.com',
        targetLanguage: 'he_IL',
      },
    );

    expect(result.lines).toEqual([{ timeSec: 0, text: 'בודד' }]);
  });

  it('throws sanitized errors for HTTP, network, and invalid responses', async () => {
    const secret = 'secret-lyric-line-123';
    const apiKey = 'secret-api-key';
    const engineFor = (handler: Parameters<typeof createHttp>[0]) =>
      createLyricsTranslationEngine({ http: createHttp(handler).http });
    const input: LyricsTranslationInput = {
      lines: [{ timeSec: 1, text: secret }],
      plainText: secret,
      instrumental: false,
    };
    const options = {
      endpoint: 'https://translate.example.com',
      targetLanguage: 'he_IL',
      apiKey,
    };

    await expect(
      engineFor(() => ({
        status: 429,
        body: JSON.stringify({ error: secret }),
      })).translateLyrics(input, options),
    ).rejects.toMatchObject({
      name: 'LyricsTranslationError',
      status: 429,
      message: 'LibreTranslate returned HTTP 429',
    });

    const networkError = new Error(`failed ${secret}`);
    await expect(
      createLyricsTranslationEngine({
        http: {
          fetch: async () => {
            throw networkError;
          },
        },
      }).translateLyrics(input, options),
    ).rejects.toMatchObject({
      name: 'LyricsTranslationError',
      message: 'LibreTranslate request failed',
    });

    await expect(
      engineFor(() => ({ status: 200, body: 'not json' })).translateLyrics(
        input,
        options,
      ),
    ).rejects.toMatchObject({
      name: 'LyricsTranslationError',
      message: 'LibreTranslate returned invalid JSON',
    });

    await expect(
      engineFor(() => jsonResponse({})).translateLyrics(input, options),
    ).rejects.toMatchObject({
      name: 'LyricsTranslationError',
      message: 'LibreTranslate response did not include translatedText',
    });

    await expect(
      createLyricsTranslationEngine({
        http: { fetch: vi.fn() },
      }).translateLyrics(input, { ...options, endpoint: '' }),
    ).rejects.toMatchObject({
      name: 'LyricsTranslationError',
      message: 'LibreTranslate endpoint is required',
    });

    await expect(
      createLyricsTranslationEngine({
        http: { fetch: vi.fn() },
      }).translateLyrics(input, { ...options, targetLanguage: '' }),
    ).rejects.toMatchObject({
      name: 'LyricsTranslationError',
      message: 'Target language is required',
    });
  });

  it('falls back to per-line requests when a batch response is flattened', async () => {
    const { http, calls } = createHttp((_url, init) => {
      const body = JSON.parse(init?.body ?? '{}');
      if (Array.isArray(body.q)) {
        return jsonResponse({ translatedText: 'flattened\nresponse' });
      }
      return jsonResponse({ translatedText: `T:${body.q}` });
    });
    const engine = createLyricsTranslationEngine({ http });

    const result = await engine.translateLyrics(
      {
        lines: [
          { timeSec: 1, text: 'One' },
          { timeSec: 2, text: 'Two' },
          { timeSec: 3, text: 'Three' },
        ],
        plainText: '',
        instrumental: false,
      },
      {
        endpoint: 'https://translate.example.com',
        targetLanguage: 'he_IL',
      },
    );

    expect(calls).toHaveLength(4);
    expect(result.lines.map((line) => line.text)).toEqual([
      'T:One',
      'T:Two',
      'T:Three',
    ]);
  });

  it('preserves abort semantics instead of wrapping them as translation errors', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const { http, fetch } = createHttp(() => jsonResponse({}));
    const engine = createLyricsTranslationEngine({ http });

    await expect(
      engine.translateLyrics(lyrics(), {
        endpoint: 'https://translate.example.com',
        targetLanguage: 'he_IL',
        signal: preAborted.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();

    const during = new AbortController();
    const abortingHttp: LyricsHttp = {
      fetch: async () => {
        during.abort();
        return jsonResponse({ translatedText: ['שלום'] });
      },
    };
    const abortingEngine = createLyricsTranslationEngine({
      http: abortingHttp,
    });
    await expect(
      abortingEngine.translateLyrics(
        {
          lines: [{ timeSec: 1, text: 'Hello' }],
          plainText: 'Hello',
          instrumental: false,
        },
        {
          endpoint: 'https://translate.example.com',
          targetLanguage: 'he_IL',
          signal: during.signal,
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('does not attach raw causes to sanitized translation errors', async () => {
    const secret = 'secret-lyric-line-123';
    const networkError = new Error(`failed ${secret}`);
    const engine = createLyricsTranslationEngine({
      http: {
        fetch: async () => {
          throw networkError;
        },
      },
    });

    try {
      await engine.translateLyrics(
        {
          lines: [{ timeSec: 1, text: secret }],
          plainText: secret,
          instrumental: false,
        },
        {
          endpoint: 'https://translate.example.com',
          targetLanguage: 'he_IL',
          apiKey: 'secret-api-key',
        },
      );
      throw new Error('expected translation to fail');
    } catch (error) {
      expect(error).toMatchObject({
        name: 'LyricsTranslationError',
        message: 'LibreTranslate request failed',
      });
      expect(error).not.toHaveProperty('cause');
      expect(JSON.stringify(error)).not.toContain(secret);
      expect(JSON.stringify(error)).not.toContain('secret-api-key');
    }
  });

  it('rejects auto and validates LibreTranslate endpoints', async () => {
    const { http, fetch, calls } = createHttp((_url, init) => {
      const body = JSON.parse(init?.body ?? '{}');
      return jsonResponse({
        translatedText: Array.isArray(body.q) ? body.q : [body.q],
      });
    });
    const engine = createLyricsTranslationEngine({ http });
    const input: LyricsTranslationInput = {
      lines: [{ timeSec: 1, text: 'Hello' }],
      plainText: 'Hello',
      instrumental: false,
    };

    await expect(
      engine.translateLyrics(input, {
        endpoint: 'https://translate.example.com',
        targetLanguage: 'auto',
      }),
    ).rejects.toMatchObject({
      name: 'LyricsTranslationError',
      message: 'Target language is required',
    });

    for (const endpoint of [
      'not a url',
      'ftp://translate.example.com',
      'https://user:pass@translate.example.com',
      'https://translate.example.com/?token=secret',
      'https://translate.example.com/#hash',
    ]) {
      await expect(
        engine.translateLyrics(input, {
          endpoint,
          targetLanguage: 'he_IL',
        }),
      ).rejects.toMatchObject({
        name: 'LyricsTranslationError',
        message: 'LibreTranslate endpoint is invalid',
      });
    }

    await engine.translateLyrics(input, {
      endpoint: 'https://translate.example.com/base/',
      targetLanguage: 'he_IL',
    });
    await engine.translateLyrics(input, {
      endpoint: 'https://translate.example.com/Translate',
      targetLanguage: 'he_IL',
    });
    expect(calls.map((call) => call.url)).toEqual([
      'https://translate.example.com/base/translate',
      'https://translate.example.com/Translate',
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not cache empty translations and treats them as errors', async () => {
    const { http, fetch } = createHttp((_url, init) => {
      const body = JSON.parse(init?.body ?? '{}');
      const text = Array.isArray(body.q) ? body.q[0] : body.q;
      return jsonResponse({ translatedText: text === 'Hello' ? '' : 'שלום' });
    });
    const engine = createLyricsTranslationEngine({ http });
    const input: LyricsTranslationInput = {
      lines: [{ timeSec: 1, text: 'Hello' }],
      plainText: 'Hello',
      instrumental: false,
    };
    const options = {
      endpoint: 'https://translate.example.com',
      targetLanguage: 'he_IL',
    };

    await expect(engine.translateLyrics(input, options)).rejects.toMatchObject({
      name: 'LyricsTranslationError',
      message: 'LibreTranslate returned an empty translation',
    });

    const good = createHttp(() => jsonResponse({ translatedText: 'שלום' }));
    const goodEngine = createLyricsTranslationEngine({ http: good.http });
    const result = await goodEngine.translateLyrics(input, options);
    expect(result.lines[0]?.text).toBe('שלום');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('clamps batchSize zero to one line per request', async () => {
    const { http, calls } = createHttp((_url, init) => {
      const body = JSON.parse(init?.body ?? '{}');
      return jsonResponse({
        translatedText: Array.isArray(body.q) ? body.q : [body.q],
      });
    });
    const engine = createLyricsTranslationEngine({ http });

    const result = await engine.translateLyrics(
      {
        lines: [
          { timeSec: 1, text: 'One' },
          { timeSec: 2, text: 'Two' },
        ],
        plainText: 'One\nTwo',
        instrumental: false,
      },
      {
        endpoint: 'https://translate.example.com',
        targetLanguage: 'he_IL',
        batchSize: 0,
      },
    );

    expect(calls).toHaveLength(2);
    expect(calls.map((call) => JSON.parse(call.init?.body ?? '{}').q)).toEqual([
      'One',
      'Two',
    ]);
    expect(result.lines.map((line) => line.text)).toEqual(['One', 'Two']);
  });
});
