import type { QueueItem, StreamCandidate } from '@nuclearplayer/model';
import { stripResolutionState } from '@nuclearplayer/model';

import { useDownloadStore } from '../../stores/downloadStore';
import { useQueueStore } from '../../stores/queue/queueStore';
import { useSoundStore } from '../../stores/soundStore';
import { errorMessage } from '../../utils/errorMessage';
import { isBrowserOffline } from '../connectivity';
import { Logger } from '../logger';
import { MONOCHROME_PROVIDER_ID } from '../monochromeProvider';
import { playbackManager } from '../playback';
import { isStrictOfflineEnabled } from '../privacyGuard';
import {
  getActiveStreamingProvider,
  hasActiveStreamingProvider,
  isProviderInteractionPending,
  isStreamExpired,
  resolveAllProviderCandidates,
  streamingHost,
} from '../streamingHost';
import {
  getStreamServerInfo,
  isLoopbackStreamServerUrl,
  streamServerUrl,
  withCurrentStreamServerAuth,
} from '../streamServer';
import { AudioSourceFactory } from './audioSource';
import { candidateMatchesTrack } from './candidateMatch';
import {
  candidateMatchesProvider,
  candidatesForTrack,
} from './candidateSource';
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
  // Recovery last resort: when the preferred providers fail, retry the
  // excluded (previously failing) provider with fresh candidates instead of
  // giving up even though that provider may resolve a new URL.
  retryExcludedProviders?: boolean;
  // Explicit user pick: retry this exact candidate/provider without silently
  // switching the track to another provider.
  explicitCandidateId?: string;
  lockProvider?: boolean;
};

export class StreamResolution {
  private activeController: AbortController | null = null;
  private activeItemId: string | null = null;

  constructor(private readonly audioSourceFactory = new AudioSourceFactory()) {}

  private hasQueuedItem(itemId: string): boolean {
    return Boolean(useQueueStore.getState().getItemById(itemId));
  }

  async resolve(item: QueueItem, options: ResolveOptions): Promise<void> {
    if (!this.hasQueuedItem(item.id)) {
      return;
    }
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
      ? await useDownloadStore.getState().getPlayableDownload(latest.track)
      : undefined;
    if (signal.aborted || !this.hasQueuedItem(item.id)) {
      return;
    }
    let current = useQueueStore.getState().getItemById(item.id);
    if (!current) {
      return;
    }
    // Only the head candidate is the selected/preferred one. An explicitly
    // selected candidate must win even if an older candidate has a fresh url.
    const activeStreamingProvider = getActiveStreamingProvider();
    const cached = current.track.streamCandidates?.[0];
    if (
      !downloaded &&
      cached &&
      !cached.failed &&
      cached.stream?.url?.trim() &&
      !isStreamExpired(cached) &&
      !options.allProviders &&
      !options.providerId &&
      (isOfflineBypassed(item.id) ||
        (candidateMatchesProvider(cached, activeStreamingProvider?.id) &&
          candidateMatchesTrack(current.track, cached)))
    ) {
      try {
        await this.startPlayback(current, cached, signal, options);
        return;
      } catch {
        if (signal.aborted || !this.hasQueuedItem(item.id)) {
          return;
        }
        // A cached URL can go bad between discovery and mounting (expired,
        // server error). Drop it and continue with downloaded/provider flow
        // instead of leaking an unhandled rejection with a stuck status.
        useQueueStore.getState().removeCandidate(item.id, cached.id);
        if (!useQueueStore.getState().getItemById(item.id)) {
          return;
        }
      }
    }

    updateItemState(item.id, { status: 'loading', error: undefined });

    if (downloaded) {
      try {
        const localUrl = await streamServerUrl(
          `/local/${encodeURIComponent(downloaded.fileName)}`,
        );
        if (signal.aborted) {
          return;
        }
        const queuedItem = useQueueStore.getState().getItemById(item.id);
        if (!queuedItem) {
          return;
        }
        const baseTrack = queuedItem.track;
        const localBaseStream = {
          url: localUrl,
          protocol: 'http' as const,
          durationMs: downloaded.durationMs,
          container: downloaded.container,
          codec: downloaded.codec,
        };
        let nextTrack = baseTrack;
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
          baseTrack.streamCandidates &&
          baseTrack.streamCandidates.length > 0
        ) {
          const [head, ...rest] = baseTrack.streamCandidates;
          // A prefetched remote URL must not survive on the head when the
          // track is downloaded: native lookahead would read it.
          nextTrack = {
            ...nextTrack,
            streamCandidates: [
              {
                ...head,
                failed: false,
                lastResolvedAtIso: new Date().toISOString(),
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
                title: downloaded.candidateTitle || baseTrack.title,
                durationMs: downloaded.durationMs,
                failed: false,
                source: candidateSource,
                stream: { ...localBaseStream, source: candidateSource },
              },
            ],
          };
        }
        if (nextTrack !== baseTrack) {
          updateItemState(item.id, { track: nextTrack });
        }
        updateItemState(item.id, { status: 'success' });
        this.activeItemId = null;
        playbackManager.startTrack(
          { ...queuedItem, track: nextTrack },
          {
            url: localUrl,
            protocol: 'http',
            startPositionSeconds: options.startPositionSeconds,
          },
          { autoPlay: options.autoPlay },
        );
        void prefetchUpcomingStreams(2);
        return;
      } catch {
        if (signal.aborted) {
          return;
        }
        // Fall through to online resolution if local stream server failed
      }
    }

    current = useQueueStore.getState().getItemById(item.id);
    if (!current) {
      return;
    }

    // Local/blob tracks don't need a streaming provider
    const localCandidate = current.track.streamCandidates?.find(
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
        current,
        {
          url: localCandidate.stream.url,
          protocol: localCandidate.stream.protocol,
          mimeType: localCandidate.stream.mimeType,
          startPositionSeconds: options.startPositionSeconds,
        },
        { autoPlay: options.autoPlay },
      );
      void prefetchUpcomingStreams(2);
      return;
    }

    // Imported local files carry their playable URL in localFile when the
    // queue item was rebuilt from disk or an M3U playlist.
    let localFileUrl = current.track.localFile?.fileUri;
    if (localFileUrl && isLoopbackStreamServerUrl(localFileUrl)) {
      // The stream server can bind a different port and rotates its auth
      // token on every launch.
      try {
        const info = await getStreamServerInfo();
        if (signal.aborted) {
          return;
        }
        const queuedItem = useQueueStore.getState().getItemById(item.id);
        if (!queuedItem) {
          return;
        }
        current = queuedItem;
        const persisted = queuedItem.track.localFile?.fileUri ?? localFileUrl;
        localFileUrl = withCurrentStreamServerAuth(persisted, info);
      } catch {
        if (signal.aborted) {
          return;
        }
        // Keep the persisted URL; the candidate may still be reachable.
      }
    }
    if (localFileUrl && isPlayableLocalUrl(localFileUrl)) {
      const queuedItem = useQueueStore.getState().getItemById(item.id);
      if (!queuedItem) {
        return;
      }
      updateItemState(item.id, { status: 'success' });
      this.activeItemId = null;
      playbackManager.startTrack(
        queuedItem,
        {
          url: localFileUrl,
          protocol: localFileUrl.startsWith('http') ? 'http' : 'file',
          startPositionSeconds: options.startPositionSeconds,
        },
        { autoPlay: options.autoPlay },
      );
      void prefetchUpcomingStreams(2);
      return;
    }

    // A local track without a playable local URL must not be matched against
    // streaming providers: that plays a different song with the same title.
    if (current.track.source?.provider === 'local' || current.track.localFile) {
      this.failItem(item.id, 'streaming:errors.localFileUnavailable');
      return;
    }

    if (isStrictOfflineEnabled()) {
      Logger.streaming.warn(
        `Strict offline mode blocked provider lookup for '${current.track.title}'`,
      );
      this.failItem(item.id, 'streaming:errors.noCandidatesFound');
      return;
    }

    if (isBrowserOffline()) {
      Logger.streaming.warn(
        `Device is offline, skipped provider lookup for '${current.track.title}'`,
      );
      this.failItem(item.id, 'streaming:errors.offline');
      return;
    }

    if (!hasActiveStreamingProvider()) {
      this.failItem(item.id, 'streaming:errors.noProviderAvailable');
      return;
    }

    const explicitCandidateId =
      options.explicitCandidateId ??
      (!options.allProviders &&
      !options.providerId &&
      isOfflineBypassed(item.id)
        ? current.track.streamCandidates?.[0]?.id
        : undefined);
    const lockProvider = Boolean(options.lockProvider || explicitCandidateId);
    let candidates: StreamCandidate[] | undefined;
    if (options.allProviders) {
      candidates = await resolveAllProviderCandidates(
        current.track,
        5_000,
        options.excludeProviders,
      );
    } else if (explicitCandidateId && !options.providerId) {
      // An explicitly picked candidate keeps its own provider even when it
      // differs from the active streaming source.
      candidates = current.track.streamCandidates;
    } else {
      // Let the active provider's own host timeout govern the lookup. A short
      // streamResolution race aborted slow Monochrome searches and silently
      // switched an active Monochrome track to YouTube.
      try {
        candidates = await candidatesForTrack(
          current.track,
          options.providerId,
        );
      } catch (error) {
        Logger.streaming.warn(
          `Provider candidate lookup failed: ${errorMessage(error)}`,
        );
        candidates = undefined;
      }
    }
    if (signal.aborted || !this.hasQueuedItem(item.id)) {
      return;
    }
    if (!candidates || candidates.length === 0) {
      if (this.providerInteractionBlocksFallback(options)) {
        this.failItem(item.id, 'streaming:errors.allCandidatesFailed');
        return;
      }
      if (
        !candidates &&
        this.activeProviderLookupFailureBlocksFallback(options)
      ) {
        this.failItem(item.id, 'streaming:errors.noCandidatesFound');
        return;
      }
      if (!lockProvider) {
        // A creator can be unavailable on the active provider (region block,
        // licensing gap, removed upload). Try every other installed streaming
        // source before surfacing an error.
        if (await this.tryOtherProviders(item, signal, options)) {
          return;
        }
        if (signal.aborted || !this.hasQueuedItem(item.id)) {
          return;
        }
        if (await this.tryExcludedProviderFallback(item, signal, options)) {
          return;
        }
        if (signal.aborted || !this.hasQueuedItem(item.id)) {
          return;
        }
      }
      this.failItem(item.id, 'streaming:errors.noCandidatesFound');
      return;
    }

    const queuedAfterSearch = useQueueStore.getState().getItemById(item.id);
    if (!queuedAfterSearch) {
      return;
    }
    updateItemState(item.id, {
      track: { ...queuedAfterSearch.track, streamCandidates: candidates },
    });
    await this.tryCandidatesInOrder(
      {
        ...queuedAfterSearch,
        track: { ...queuedAfterSearch.track, streamCandidates: candidates },
      },
      candidates,
      signal,
      options,
      explicitCandidateId,
    );
  }

  private providerInteractionBlocksFallback(options: ResolveOptions): boolean {
    if (options.allProviders) {
      return false;
    }
    const activeProviderId =
      options.providerId ?? getActiveStreamingProvider()?.id;
    return isProviderInteractionPending(activeProviderId);
  }

  private activeProviderLookupFailureBlocksFallback(
    options: ResolveOptions,
  ): boolean {
    if (options.allProviders || options.providerId) {
      return false;
    }
    return getActiveStreamingProvider()?.id === MONOCHROME_PROVIDER_ID;
  }

  private monochromeBlocksFallback(options: ResolveOptions): boolean {
    if (options.allProviders || options.providerId) {
      return false;
    }
    return getActiveStreamingProvider()?.id === MONOCHROME_PROVIDER_ID;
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
    return this.resolve(
      { ...item, track },
      { ...options, retryExcludedProviders: true },
    );
  }

  private async tryExcludedProviderFallback(
    item: QueueItem,
    signal: AbortSignal,
    options: ResolveOptions,
  ): Promise<boolean> {
    if (
      !options.retryExcludedProviders ||
      !options.excludeProviders?.length ||
      this.providerInteractionBlocksFallback(options)
    ) {
      return false;
    }
    const candidates = await resolveAllProviderCandidates(
      item.track,
      5_000,
      [],
      options.excludeProviders,
    );
    if (signal.aborted || !this.hasQueuedItem(item.id)) {
      return true;
    }
    if (candidates.length === 0) {
      return false;
    }
    const latest = useQueueStore.getState().getItemById(item.id);
    if (!latest) {
      return true;
    }
    const track = { ...latest.track, streamCandidates: candidates };
    useQueueStore.getState().updateItemState(item.id, {
      status: 'loading',
      error: undefined,
      track,
    });
    await this.tryCandidatesInOrder({ ...latest, track }, candidates, signal, {
      ...options,
      excludeProviders: [],
      retryExcludedProviders: false,
    });
    return true;
  }

  private async tryCandidatesInOrder(
    item: QueueItem,
    candidates: StreamCandidate[],
    signal: AbortSignal,
    options: ResolveOptions,
    explicitCandidateId?: string,
  ): Promise<void> {
    if (signal.aborted || !this.hasQueuedItem(item.id)) {
      return;
    }

    const lockProvider = Boolean(options.lockProvider || explicitCandidateId);
    const candidate = explicitCandidateId
      ? candidates.find(
          (current) => !current.failed && current.id === explicitCandidateId,
        )
      : candidates.find(
          (current) =>
            !current.failed && candidateMatchesTrack(item.track, current),
        );
    if (!candidate) {
      if (!lockProvider) {
        if (await this.tryOtherProviders(item, signal, options)) {
          return;
        }
        if (signal.aborted || !this.hasQueuedItem(item.id)) {
          return;
        }
        if (await this.tryExcludedProviderFallback(item, signal, options)) {
          return;
        }
        if (signal.aborted || !this.hasQueuedItem(item.id)) {
          return;
        }
      }
      this.failItem(item.id, 'streaming:errors.allCandidatesFailed');
      return;
    }

    const resolved = await streamingHost.resolveStreamForCandidate(candidate);
    if (signal.aborted || !this.hasQueuedItem(item.id)) {
      return;
    }
    if (!resolved) {
      useQueueStore.getState().removeCandidate(item.id, candidate.id);
      const remaining = candidates.filter(
        (current) => current.id !== candidate.id,
      );
      if (remaining.length > 0) {
        await this.tryCandidatesInOrder(
          item,
          remaining,
          signal,
          options,
          explicitCandidateId,
        );
        return;
      }
      if (!lockProvider) {
        if (await this.tryOtherProviders(item, signal, options)) {
          return;
        }
        if (signal.aborted || !this.hasQueuedItem(item.id)) {
          return;
        }
        if (await this.tryExcludedProviderFallback(item, signal, options)) {
          return;
        }
        if (signal.aborted || !this.hasQueuedItem(item.id)) {
          return;
        }
      }
      this.failItem(
        item.id,
        lockProvider
          ? 'streaming:errors.allCandidatesFailed'
          : 'streaming:errors.noProviderAvailable',
      );
      return;
    }

    if (resolved.failed || !resolved.stream?.url?.trim()) {
      useQueueStore.getState().removeCandidate(item.id, candidate.id);
      if (resolved.failureReason === 'challenge' && !options.allProviders) {
        // The user cancelled or closed the provider's playback check. Trying
        // another provider here silently switches the track to YouTube; keep
        // the failure on this provider so an explicit retry can reopen it.
        this.failItem(item.id, 'streaming:errors.allCandidatesFailed');
        return;
      }
      const remaining = candidates.filter((current) => {
        if (current.id === candidate.id) {
          return false;
        }
        // A rate-limited picker is shared by the provider; trying sibling
        // candidates would hammer the same endpoint.
        if (
          resolved.failureReason === 'rate-limited' &&
          current.source?.provider &&
          current.source.provider === candidate.source?.provider
        ) {
          return false;
        }
        return true;
      });
      if (remaining.length > 0) {
        await this.tryCandidatesInOrder(
          item,
          remaining,
          signal,
          options,
          explicitCandidateId,
        );
        return;
      }
      if (!lockProvider) {
        if (await this.tryOtherProviders(item, signal, options)) {
          return;
        }
        if (signal.aborted || !this.hasQueuedItem(item.id)) {
          return;
        }
        if (await this.tryExcludedProviderFallback(item, signal, options)) {
          return;
        }
        if (signal.aborted || !this.hasQueuedItem(item.id)) {
          return;
        }
      }
      this.failItem(
        item.id,
        resolved.failureReason === 'rate-limited'
          ? 'streaming:errors.rateLimited'
          : 'streaming:errors.allCandidatesFailed',
      );
      return;
    }

    useQueueStore.getState().updateCandidate(item.id, resolved);
    try {
      await this.startPlayback(item, resolved, signal, options);
    } catch {
      if (signal.aborted || !this.hasQueuedItem(item.id)) {
        return;
      }
      useQueueStore.getState().removeCandidate(item.id, candidate.id);
      const remaining = candidates.filter(
        (current) => current.id !== candidate.id,
      );
      await this.tryCandidatesInOrder(
        item,
        remaining,
        signal,
        options,
        explicitCandidateId,
      );
    }
  }

  private async startPlayback(
    item: QueueItem,
    candidate: StreamCandidate,
    signal: AbortSignal,
    options: ResolveOptions,
  ): Promise<void> {
    const audioSource = await this.audioSourceFactory.fromCandidate(candidate);
    if (signal.aborted || !this.hasQueuedItem(item.id)) {
      return;
    }

    if (options.startPositionSeconds !== undefined) {
      audioSource.startPositionSeconds = options.startPositionSeconds;
    }

    const queuedItem = useQueueStore.getState().getItemById(item.id);
    if (!queuedItem) {
      return;
    }
    useQueueStore.getState().updateItemState(item.id, { status: 'success' });
    this.activeItemId = null;
    playbackManager.startTrack(queuedItem, audioSource, {
      autoPlay: options.autoPlay,
    });
    // Warm the next item while this one plays. Fire-and-forget; a failure is
    // only a cache miss, never a playback error.
    void prefetchUpcomingStreams(2);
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
    if (this.providerInteractionBlocksFallback(options)) {
      return false;
    }
    if (this.monochromeBlocksFallback(options)) {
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
    if (signal.aborted || !this.hasQueuedItem(item.id)) {
      return false;
    }
    if (candidates.length === 0) {
      return false;
    }

    const latest = useQueueStore.getState().getItemById(item.id);
    if (!latest) {
      return false;
    }
    const track = { ...latest.track, streamCandidates: candidates };
    useQueueStore.getState().updateItemState(item.id, {
      track,
    });
    await this.tryCandidatesInOrder({ ...latest, track }, candidates, signal, {
      ...options,
      allProviders: true,
      excludeProviders: [...excluded],
      retryExcludedProviders: false,
    });
    // Candidates were found and attempted; keep their failure error instead of
    // letting the caller overwrite it with "no candidates found".
    return true;
  }

  private failItem(itemId: string, errorKey: string): void {
    if (!this.hasQueuedItem(itemId)) {
      return;
    }
    playbackManager.clearPendingPlayback(itemId);
    useQueueStore.getState().updateItemState(itemId, {
      status: 'error',
      error: errorKey,
    });
    const sound = useSoundStore.getState();
    if (sound.src || sound.status !== 'stopped') {
      sound.stop();
      sound.setSrc(null);
    }
  }

  /**
   * Abort an in-flight resolution without resolving another track (e.g. the
   * user paused while a slow provider was still being queried).
   */
  cancelActive = (itemId?: string): void => {
    if (itemId && this.activeItemId && this.activeItemId !== itemId) {
      return;
    }
    const controller = this.activeController;
    const activeId = this.activeItemId;
    this.activeController = null;
    this.activeItemId = null;
    controller?.abort();
    if (!activeId) {
      return;
    }
    const item = useQueueStore.getState().getItemById(activeId);
    if (item?.status === 'loading') {
      useQueueStore.getState().updateItemState(activeId, {
        status: undefined,
      });
    }
  };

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
