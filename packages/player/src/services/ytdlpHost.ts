import { invoke } from '@tauri-apps/api/core';

import type {
  YtdlpHost,
  YtdlpPlaylistInfo,
  YtdlpSearchResult,
  YtdlpStreamInfo,
} from '@nuclearplayer/plugin-sdk';

import { isBrowserOffline, OfflineError } from './connectivity';

/**
 * Invoke an Android NewPipe plugin command, falling back to the native Rust
 * command when extraction fails. NewPipe cannot handle every video (live
 * streams, age restrictions, extractor regressions), so the Rust/InnerTube
 * path stays available as a safety net. The two commands take the same
 * arguments, so the payload can be reused as-is.
 */
const invokeWithRustFallback = <T>(
  pluginCommand: string,
  pluginArgs: Record<string, unknown>,
  rustCommand: string,
  rustArgs: Record<string, unknown>,
): Promise<T> => {
  if (isBrowserOffline()) {
    return Promise.reject(new OfflineError());
  }
  return invoke<T>(pluginCommand, pluginArgs).catch((error) => {
    if (isBrowserOffline()) {
      throw new OfflineError();
    }
    console.warn(
      `[ytdlpHost] ${pluginCommand} failed, falling back to ${rustCommand}`,
      error,
    );
    return invoke<T>(rustCommand, rustArgs);
  });
};

export const ytdlpHost: YtdlpHost = {
  search: (
    query: string,
    maxResults?: number,
  ): Promise<YtdlpSearchResult[]> => {
    const args = { query, maxResults: maxResults ?? 10 };
    return invokeWithRustFallback<YtdlpSearchResult[]>(
      'plugin:sonarium-youtube|search',
      args,
      'ytdlp_search',
      args,
    );
  },

  getStream: (url: string): Promise<YtdlpStreamInfo> => {
    const args = { url };
    return invokeWithRustFallback<YtdlpStreamInfo>(
      'plugin:sonarium-youtube|get_stream',
      args,
      'ytdlp_get_stream',
      args,
    );
  },

  getPlaylist: (url: string): Promise<YtdlpPlaylistInfo> => {
    const args = { url };
    return invokeWithRustFallback<YtdlpPlaylistInfo>(
      'plugin:sonarium-youtube|get_playlist',
      args,
      'ytdlp_get_playlist',
      args,
    );
  },
};
