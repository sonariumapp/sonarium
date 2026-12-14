import { invoke } from '@tauri-apps/api/core';

import type { QueueItem, StreamCandidate } from '@nuclearplayer/model';
import { stripResolutionState } from '@nuclearplayer/model';

import { useDownloadStore } from '../../stores/downloadStore';
import { useQueueStore } from '../../stores/queue/queueStore';
import { playbackManager } from '../playback';
import {
  getActiveStreamingProvider,
  hasActiveStreamingProvider,
  isStreamExpired,
  resolveAllProviderCandidates,
  streamingHost,
} from '../streamingHost';
import { AudioSourceFactory } from './audioSource';
import { candidateMatchesTrack } from './candidateMatch';
import { candidatesForTrack } from './candidateSource';
import { isOfflineBypassed } from './offlineBypass';
import { prefetchUpcomingStreams } from './streamPrefetcher';

const isPlayableLocalUrl = (url: string): boolean =>
  url.startsWith('blob:') ||
  url.startsWith('data:') ||
  url.startsWith('file:') ||
  url.startsWith('tauri:') ||
  url.startsWith('asset:') ||
  // Imported local files are copied into app storage and served by the
  // in-process stream server, so they survive a restart.
  url.startsWith('http://127.0.0.1:') ||
  url.startsWith('http://localhost:');

export type ResolveOptions = {
  autoPlay: boolean;
  startPositionSeconds?: number;
  // Force candidate discovery through a specific provider. Used when the
  // active provider's stream is rejected (e.g. a dead third-party endpoint).
  providerId?: string;
  // Recovery: query every streaming provider and skip the one that failed.
  allProviders?: boolean;
  excludeProviders?: string[];
};

export class StreamResolution {
  private activeController: AbortController | null = null;
  private activeItemId: string | null = null;

  constructor(private readonly audioSourceFactory = new AudioSourceFactory()) {}

  async resolve(item: QueueItem, options: ResolveOptions): Promise<void> {
    const signal = this.supersedeActiveResolution(item.id);
    const { updateItemState } = useQueueStore.getState();
    playbackManager.beginTrackLoad();

    // Keep the previous track audible while the next one resolves. The old
    // source is replaced by startTrack (or stopped by failItem); clearing it
    // here caused a silent gap on slow MonoChrome/provider resolutions.
    // A prefetched or previously resolved candidate already has a playable
    // url. Use it directly instead of asking the provider again; this is what
    // makes next/auto-advance instant after the prefetcher has run.
    // Read the latest store item: a candidate selection can reorder the head
    // while this closure still holds the previous item.
    const latest = useQueueStore.getState().getItemById(item.id) ?? item;
    // A verified local download wins over a cached remote URL. Otherwise a
    // fresh prefetch would stream a track the user already saved, burning
    // data and breaking strict offline.
    const downloaded = !isOfflineBypassed(item.id)
      ? await useDownloadStore.getState().getPlayableDownload(item.track)
      : undefined;
    if (signal.aborted) {
      return;
    }
    // Only the head candidate is the selected/preferred one. An explicitly
    // selected candidate must win even if an older candidate has a fresh url.
    const cached = latest.track.streamCandidates?.[0];
    if (
      !downloaded &&
      cached &&
      !cached.failed &&
      cached.stream?.url &&
      !isStreamExpired(cached) &&
      !options.allProviders &&
      !options.providerId &&
      candidateMatchesTrack(latest.track, cached)
    ) {
      await this.startPlayback(latest, cached, signal, options);
      return;
    }

    updateItemState(item.id, { status: 'loading', error: undefined });

    if (downloaded) {
      try {
        const port = await invoke<number>('stream_server_port');
        if (signal.aborted) {
          return;
        }
        const localUrl = `http://127.0.0.1:${port}/local/${encodeURIComponent(downloaded.fileName)}`;
        const localBaseStream = {
          url: localUrl,
          protocol: 'http' as const,
          durationMs: downloaded.durationMs,
          container: downloaded.container,
          codec: downloaded.codec,
        };
        let nextTrack = item.track;
        if (!nextTrack.artwork && downloaded.artworkUrl) {
          nextTrack = {
            ...nextTrack,
            artwork: {
              items: [{ url: downloaded.artworkUrl, purpose: 'cover' }],
            },
          };
        }
        if (!nextTrack.replayGain && downloaded.replayGain) {
          nextTrack = { ...nextTrack, replayGain: downloaded.replayGain };
        }
        if (
          item.track.streamCandidates &&
          item.track.streamCandidates.length > 0
        ) {
          const [head, ...rest] = item.track.streamCandidates;
          // A prefetched remote URL must not survive on the head when the
          // track is downloaded: native lookahead would read it.
          nextTrack = {
            ...nextTrack,
            streamCandidates: [
              {
                ...head,
                failed: false,
                stream: { ...localBaseStream, source: head.source },
              },
              ...rest,
            ],
          };
        } else if (downloaded.streamId) {
          const candidateSource = {
            provider: downloaded.provider || 'youtube',
            id: downloaded.streamId,
          };
          nextTrack = {
            ...nextTrack,
            streamCandidates: [
              {
                id: downloaded.streamId,
                title: downloaded.candidateTitle || item.track.title,
                durationMs: downloaded.durationMs,
                failed: false,
                source: candidateSource,
                stream: { ...localBaseStream, source: candidateSource },
              },
            ],
          };
        }
        if (nextTrack !== item.track) {
          updateItemState(item.id, { track: nextTrack });
        }
        updateItemState(item.id, { status: 'success' });
        this.activeItemId = null;
        playbackManager.startTrack(
          { ...item, track: nextTrack },
          {
            url: localUrl,
            protocol: 'http',
            startPositionSeconds: options.startPositionSeconds,
          },
          { autoPlay: options.autoPlay },
        );
        return;
      } catch {
        if (signal.aborted) {
          return;
        }
        // Fall through to online resolution if local stream server failed
      }
    }

    // Local/blob tracks don't need a streaming provider
    const localCandidate = item.track.streamCandidates?.find(
      (c) =>
        !c.failed &&
        c.stream?.url &&
        (c.stream.url.startsWith('blob:') ||
          c.stream.url.startsWith('data:') ||
          c.stream.url.startsWith('file:') ||
          c.stream.url.startsWith('tauri:') ||
          c.stream.url.startsWith('asset:')),
    );
    if (localCandidate?.stream?.url) {
      updateItemState(item.id, { status: 'success' });
      this.activeItemId = null;
      playbackManager.startTrack(
        item,
        {
          url: localCandidate.stream.url,
          protocol: localCandidate.stream.protocol,
          mimeType: localCandidate.stream.mimeType,
          startPositionSeconds: options.startPositionSeconds,
        },
        { autoPlay: options.autoPlay },
      );
      return;
    }

    // Imported local files carry their playable URL in localFile when the
    // queue item was rebuilt from disk or an M3U playlist.
    let localFileUrl = item.track.localFile?.fileUri;
    if (localFileUrl?.startsWith('http://127.0.0.1:')) {
      // The stream server can bind a different port on the next launch.
      try {
        const port = await invoke<number>('stream_server_port');
        if (signal.aborted) {
          return;
        }
        const parsed = new URL(localFileUrl);
        parsed.port = String(port);
        localFileUrl = parsed.toString();
      } catch {
        if (signal.aborted) {
          return;
        }
        // Keep the persisted URL; the candidate may still be reachable.
      }
    }
    if (localFileUrl && isPlayableLocalUrl(localFileUrl)) {
      updateItemState(item.id, { status: 'success' });
      this.activeItemId = null;
      playbackManager.startTrack(
        item,
        {
          url: localFileUrl,
          protocol: localFileUrl.startsWith('http') ? 'http' : 'file',
          startPositionSeconds: options.startPositionSeconds,
        },
        { autoPlay: options.autoPlay },
      );
      return;
    }

    // A local track without a playable local URL must not be matched against
    // streaming providers: that plays a different song with the same title.
    if (item.track.source?.provider === 'local' || item.track.localFile) {
      this.failItem(item.id, 'streaming:errors.localFileUnavailable');
      return;
    }

    if (!hasActiveStreamingProvider()) {
      this.failItem(item.id, 'streaming:errors.noProviderAvailable');
      return;
    }

    const candidates = options.allProviders
      ? await resolveAllProviderCandidates(
          item.track,
          5_000,
          options.excludeProviders,
        )
      : await candidatesForTrack(item.track, options.providerId);
    if (signal.aborted) {
      return;
    }
    if (!candidates || candidates.length === 0) {
      // A creator can be unavailable on the active provider (region block,
      // licensing gap, removed upload). Try every other installed streaming
      // source before surfacing an error.
      if (await this.tryOtherProviders(item, signal, options)) {
        return;
      }
      this.failItem(item.id, 'streaming:errors.noCandidatesFound');
      return;
    }

    updateItemState(item.id, {
      track: { ...item.track, streamCandidates: candidates },
    });
    await this.tryCandidatesInOrder(item, candidates, signal, options);
  }

  async resolveWithFreshStreams(
    item: QueueItem,
    options: ResolveOptions,
  ): Promise<void> {
    // Force fresh candidate discovery on 403/stale-stream recovery.
    // Reusing stripped candidates can keep resolving the same dead URLs.
    const track = {
      ...item.track,
      streamCandidates: undefined,
    };
    // Mark loading in the same update so the queue subscription does not
    // start a second active-provider-only resolve for this item.
    useQueueStore
      .getState()
      .updateItemState(item.id, { status: 'loading', error: undefined, track });
    return this.resolve({ ...item, track }, options);
  }

  private async tryCandidatesInOrder(
    item: QueueItem,
    candidates: StreamCandidate[],
    signal: AbortSignal,
    options: ResolveOptions,
  ): Promise<void> {
    if (signal.aborted) {
      return;
    }

    const candidate = candidates.find(
      (current) =>
        !current.failed && candidateMatchesTrack(item.track, current),
    );
    if (!candidate) {
      if (await this.tryOtherProviders(item, signal, options)) {
        return;
      }
      this.failItem(item.id, 'streaming:errors.allCandidatesFailed');
      return;
    }

    const resolved = await streamingHost.resolveStreamForCandidate(candidate);
    if (signal.aborted) {
      return;
    }
    if (!resolved) {
      this.failItem(item.id, 'streaming:errors.noProviderAvailable');
      return;
    }

    if (resolved.failed || !resolved.stream?.url?.trim()) {
      useQueueStore.getState().removeCandidate(item.id, candidate.id);
      const remaining = candidates.filter(
        (current) => current.id !== candidate.id,
      );
      await this.tryCandidatesInOrder(item, remaining, signal, options);
      return;
    }

    useQueueStore.getState().updateCandidate(item.id, resolved);
    try {
      await this.startPlayback(item, resolved, signal, options);
    } catch {
      if (signal.aborted) {
        return;
      }
      useQueueStore.getState().removeCandidate(item.id, candidate.id);
      const remaining = candidates.filter(
        (current) => current.id !== candidate.id,
      );
      if (remaining.length > 0) {
        await this.tryCandidatesInOrder(item, remaining, signal, options);
      } else {
        this.failItem(item.id, 'streaming:errors.allCandidatesFailed');
      }
    }
  }

  private async startPlayback(
    item: QueueItem,
    candidate: StreamCandidate,
    signal: AbortSignal,
    options: ResolveOptions,
  ): Promise<void> {
    const audioSource = await this.audioSourceFactory.fromCandidate(candidate);
    if (signal.aborted) {
      return;
    }

    if (options.startPositionSeconds !== undefined) {
      audioSource.startPositionSeconds = options.startPositionSeconds;
    }

    useQueueStore.getState().updateItemState(item.id, { status: 'success' });
    this.activeItemId = null;
    playbackManager.startTrack(item, audioSource, {
      autoPlay: options.autoPlay,
    });
    // Warm the next item while this one plays. Fire-and-forget; a failure is
    // only a cache miss, never a playback error.
    void prefetchUpcomingStreams(1);
  }

  /**
   * Last-resort resolution across all other installed streaming providers.
   * This keeps a track playable when the active provider blocks it in the
   * user's region but another configured source still has it. Geo-blocks are
   * never bypassed directly; we only ask providers the user already installed.
   */
  private async tryOtherProviders(
    item: QueueItem,
    signal: AbortSignal,
    options: ResolveOptions,
  ): Promise<boolean> {
    if (options.allProviders) {
      return false;
    }
    const excluded = new Set(options.excludeProviders ?? []);
    if (options.providerId) {
      excluded.add(options.providerId);
    }
    const active = getActiveStreamingProvider();
    if (active) {
      excluded.add(active.id);
    }

    const candidates = await resolveAllProviderCandidates(item.track, 8_000, [
      ...excluded,
    ]);
    if (signal.aborted || candidates.length === 0) {
      return false;
    }

    useQueueStore.getState().updateItemState(item.id, {
      track: { ...item.track, streamCandidates: candidates },
    });
    await this.tryCandidatesInOrder(item, candidates, signal, {
      ...options,
      allProviders: true,
      excludeProviders: [...excluded],
    });
    // Candidates were found and attempted; keep their failure error instead of
    // letting the caller overwrite it with "no candidates found".
    return true;
  }

  private failItem(itemId: string, errorKey: string): void {
    playbackManager.clearPendingPlayback(itemId);
    useQueueStore.getState().updateItemState(itemId, {
      status: 'error',
      error: errorKey,
    });
  }

  private supersedeActiveResolution(itemId: string): AbortSignal {
    const previousController = this.activeController;
    const previousItemId = this.activeItemId;
    const controller = new AbortController();
    this.activeController = controller;
    this.activeItemId = itemId;

    previousController?.abort();
    if (previousItemId && previousItemId !== itemId) {
      this.resetAbandonedItem(previousItemId);
    }
    return controller.signal;
  }

  private resetAbandonedItem(itemId: string): void {
    const { getItemById, updateItemState } = useQueueStore.getState();
    const item = getItemById(itemId);
    if (item) {
      updateItemState(itemId, {
        status: undefined,
        error: undefined,
        track: stripResolutionState(item.track),
      });
    }
  }
}

export const streamResolution = new StreamResolution();
