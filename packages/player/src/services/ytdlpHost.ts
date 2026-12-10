import { invoke } from '@tauri-apps/api/core';

import type {
  YtdlpHost,
  YtdlpPlaylistInfo,
  YtdlpSearchResult,
  YtdlpStreamInfo,
} from '@nuclearplayer/plugin-sdk';

const isAndroid = () =>
  typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

export const ytdlpHost: YtdlpHost = {
  search: async (
    query: string,
    maxResults?: number,
  ): Promise<YtdlpSearchResult[]> => {
    if (isAndroid()) {
      return invoke<YtdlpSearchResult[]>('plugin:sonarium-youtube|search', {
        query,
        maxResults: maxResults ?? 10,
      });
    }
    return invoke<YtdlpSearchResult[]>('ytdlp_search', {
      query,
      maxResults: maxResults ?? 10,
    });
  },

  getStream: async (url: string): Promise<YtdlpStreamInfo> => {
    if (isAndroid()) {
      return invoke<YtdlpStreamInfo>('plugin:sonarium-youtube|get_stream', {
        url,
      });
    }
    return invoke<YtdlpStreamInfo>('ytdlp_get_stream', { url });
  },

  getPlaylist: async (url: string): Promise<YtdlpPlaylistInfo> => {
    return invoke<YtdlpPlaylistInfo>('ytdlp_get_playlist', { url });
  },
};
