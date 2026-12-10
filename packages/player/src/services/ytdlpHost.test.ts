import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  YtdlpPlaylistInfo,
  YtdlpSearchResult,
  YtdlpStreamInfo,
} from '@nuclearplayer/plugin-sdk';

import { ytdlpHost } from './ytdlpHost';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  isAndroidRuntime: vi.fn(() => false),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mocks.invoke,
}));

vi.mock('../utils/runtime', () => ({
  isAndroidRuntime: mocks.isAndroidRuntime,
}));

const searchResults: YtdlpSearchResult[] = [
  {
    id: 'dQw4w9WgXcQ',
    title: 'Never Gonna Give You Up',
    duration: 213,
    thumbnail: null,
    channel: null,
  },
];

const streamInfo: YtdlpStreamInfo = {
  stream_url: 'https://example.com/audio.webm',
  duration: 213,
  title: 'Never Gonna Give You Up',
  container: 'webm',
  codec: 'opus',
  album: null,
  artists: [],
  album_artists: [],
  upload_date: null,
};

const playlistInfo: YtdlpPlaylistInfo = {
  id: 'PL123',
  title: 'Playlist',
  entries: [],
};

describe('ytdlpHost', () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.isAndroidRuntime.mockReset();
    mocks.isAndroidRuntime.mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('desktop', () => {
    it('goes straight to the Rust commands', async () => {
      mocks.invoke.mockResolvedValue(searchResults);

      await expect(ytdlpHost.search('query', 5)).resolves.toEqual(
        searchResults,
      );

      expect(mocks.invoke).toHaveBeenCalledTimes(1);
      expect(mocks.invoke).toHaveBeenCalledWith('ytdlp_search', {
        query: 'query',
        maxResults: 5,
      });
    });

    it('uses the default result limit', async () => {
      mocks.invoke.mockResolvedValue(searchResults);

      await ytdlpHost.search('query');

      expect(mocks.invoke).toHaveBeenCalledWith('ytdlp_search', {
        query: 'query',
        maxResults: 10,
      });
    });
  });

  describe('android', () => {
    beforeEach(() => {
      mocks.isAndroidRuntime.mockReturnValue(true);
    });

    it('prefers the NewPipe plugin when it succeeds', async () => {
      mocks.invoke.mockResolvedValue(searchResults);

      await expect(ytdlpHost.search('query')).resolves.toEqual(searchResults);

      expect(mocks.invoke).toHaveBeenCalledTimes(1);
      expect(mocks.invoke).toHaveBeenCalledWith(
        'plugin:sonarium-youtube|search',
        { query: 'query', maxResults: 10 },
      );
    });

    it('falls back to the Rust stream command when NewPipe rejects', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      mocks.invoke.mockImplementation((command: string) =>
        command.startsWith('plugin:')
          ? Promise.reject(new Error('Live streams are not supported'))
          : Promise.resolve(streamInfo),
      );

      await expect(
        ytdlpHost.getStream('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
      ).resolves.toEqual(streamInfo);

      expect(mocks.invoke).toHaveBeenNthCalledWith(
        1,
        'plugin:sonarium-youtube|get_stream',
        { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      );
      expect(mocks.invoke).toHaveBeenNthCalledWith(2, 'ytdlp_get_stream', {
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('falling back to ytdlp_get_stream'),
        expect.any(Error),
      );
    });

    it('falls back to the Rust playlist command when NewPipe rejects', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      mocks.invoke.mockImplementation((command: string) =>
        command.startsWith('plugin:')
          ? Promise.reject(new Error('extractor failed'))
          : Promise.resolve(playlistInfo),
      );

      await expect(
        ytdlpHost.getPlaylist('https://www.youtube.com/playlist?list=PL123'),
      ).resolves.toEqual(playlistInfo);

      expect(mocks.invoke).toHaveBeenNthCalledWith(
        1,
        'plugin:sonarium-youtube|get_playlist',
        { url: 'https://www.youtube.com/playlist?list=PL123' },
      );
      expect(mocks.invoke).toHaveBeenNthCalledWith(2, 'ytdlp_get_playlist', {
        url: 'https://www.youtube.com/playlist?list=PL123',
      });
    });

    it('surfaces the Rust error when both paths fail', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      mocks.invoke.mockRejectedValue(
        new Error('Live streams are not supported'),
      );

      await expect(
        ytdlpHost.getStream('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
      ).rejects.toThrow('Live streams are not supported');
    });
  });
});
