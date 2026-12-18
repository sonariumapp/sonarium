import type { QueueItem, RepeatMode } from '@nuclearplayer/model';

import { withPersistence } from '../stores/queue/persistence';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSoundStore } from '../stores/soundStore';
import { pickArtwork } from './artwork';
import { eventBus } from './eventBus';
import { Logger } from './logger';
import {
  nativeSnapshotAudioSource,
  readNativePlaybackSnapshot,
} from './nativePlaybackRestore';
import { playbackManager } from './playback';
import { isStreamExpired } from './streamingHost';
import { candidateMatchesTrack } from './streamResolution/candidateMatch';

/**
 * Native queue support for the experimental ExoPlayer engine.
 *
 * The webview queue stays the source of truth. This module builds the
 * "current + lookahead" window that is handed to SonariumMediaService, and
 * reconciles `track-changed` events from ExoPlayer back into the JS queue.
 */

/** How many already-resolved items after the current one we hand to native. */
export const NATIVE_QUEUE_LOOKAHEAD = 2;

export type NativeQueueEntry = {
  id: string;
  url: string;
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
};

export type NativeQueueWindow = {
  items: NativeQueueEntry[];
  startIndex: number;
};

export type NativeQueueWindowOptions = {
  maxAhead?: number;
  /** Override the proxy origin derived from the current url (tests). */
  proxyOrigin?: string;
  /** Override the loopback stream-server auth token (tests). */
  proxyToken?: string;
  shuffleEnabled?: boolean;
  repeatMode?: RepeatMode;
};

const LOCAL_SCHEMES = new Set(['blob:', 'data:', 'file:', 'tauri:', 'asset:']);

const parseUrl = (raw: string | undefined): URL | null => {
  if (!raw) {
    return null;
  }
  try {
    return new URL(raw);
  } catch {
    return null;
  }
};

const finiteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export const isLocalStreamUrl = (raw: string): boolean => {
  const url = parseUrl(raw);
  if (!url) {
    return false;
  }
  if (LOCAL_SCHEMES.has(url.protocol)) {
    return true;
  }
  return url.protocol === 'http:' && url.host === 'asset.localhost';
};

/**
 * The stream proxy origin for a url that already went through
 * AudioSourceFactory. This mirrors the factory's proxying rules without
 * re-invoking the Tauri port lookup.
 */
const isLoopbackProxiedUrl = (url: URL): boolean => {
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  const proxied =
    url.pathname.startsWith('/stream/') ||
    url.pathname.startsWith('/local/') ||
    url.pathname.startsWith('/media/');
  return url.protocol === 'http:' && loopback && proxied;
};

export const proxyOriginFor = (raw: string | undefined): string | undefined => {
  const url = parseUrl(raw);
  if (!url || !isLoopbackProxiedUrl(url)) {
    return undefined;
  }
  return url.origin;
};

export const proxyTokenFor = (raw: string | undefined): string | undefined => {
  const url = parseUrl(raw);
  if (!url || !isLoopbackProxiedUrl(url)) {
    return undefined;
  }
  return url.searchParams.get('token') ?? undefined;
};

const proxiedUrl = (
  raw: string,
  origin: string,
  token?: string,
): string | undefined => {
  try {
    const encoded = btoa(raw)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const base = `${origin}/stream/${encoded}`;
    return token ? `${base}?token=${encodeURIComponent(token)}` : base;
  } catch {
    return undefined;
  }
};

const withLoopbackAuth = (
  url: string,
  origin?: string,
  token?: string,
): string => {
  if (!origin && !token) {
    return url;
  }
  try {
    const parsed = new URL(url);
    if (origin) {
      const target = new URL(origin);
      parsed.protocol = target.protocol;
      parsed.hostname = target.hostname;
      parsed.port = target.port;
    }
    if (token) {
      parsed.searchParams.set('token', token);
    }
    return parsed.toString();
  } catch {
    return url;
  }
};

/**
 * Turns a provider stream url into one ExoPlayer can use. Local/blob urls and
 * urls that already point at the loopback stream server (proxied downloads,
 * imported files) are used as-is: ExoPlayer can reach the device's own server
 * without the current track's proxy origin. Remote urls need the same proxy
 * the current track uses; without it we return undefined so the lookahead
 * stops instead of handing ExoPlayer a url that may not have CORS/range
 * handling.
 */
export const playableNativeUrl = (
  raw: string | undefined,
  proxyOrigin: string | undefined,
  proxyToken?: string,
): string | undefined => {
  const url = raw?.trim();
  if (!url) {
    return undefined;
  }
  if (proxyOriginFor(url)) {
    return withLoopbackAuth(url, proxyOrigin, proxyToken);
  }
  if (isLocalStreamUrl(url)) {
    return url;
  }
  if (/^https?:\/\//i.test(url)) {
    return proxyOrigin ? proxiedUrl(url, proxyOrigin, proxyToken) : undefined;
  }
  return undefined;
};

const firstResolvedCandidateUrl = (item: QueueItem): string | undefined => {
  const candidates = item.track.streamCandidates ?? [];
  const candidate = candidates.find(
    (entry) =>
      !entry.failed &&
      Boolean(entry.stream?.url?.trim()) &&
      !isStreamExpired(entry) &&
      candidateMatchesTrack(item.track, entry),
  );
  return candidate?.stream?.url;
};

export const nativeQueueEntry = (
  item: QueueItem,
  url: string,
): NativeQueueEntry => ({
  id: item.id,
  url,
  title: item.track.title,
  artist:
    item.track.artists
      ?.map((artist) => artist.name)
      .filter(Boolean)
      .join(', ') ?? '',
  album: item.track.album?.title ?? '',
  artworkUrl:
    pickArtwork(item.track.artwork, 'cover', 512)?.url ??
    pickArtwork(item.track.album?.artwork, 'cover', 512)?.url ??
    '',
});

/**
 * Current item plus up to `maxAhead` following items whose urls are already
 * resolved. Lookahead stops at the first unresolved/expired item so ExoPlayer
 * never skips a track. Shuffle and repeat-one keep a single-item window: the
 * JS queue owns those orders, native must not invent them.
 *
 * Returns null when there is no current item or no playable current url.
 */
export const buildNativeQueueWindow = (
  items: QueueItem[],
  currentIndex: number,
  currentUrl: string | undefined,
  options: NativeQueueWindowOptions = {},
): NativeQueueWindow | null => {
  const current = items[currentIndex];
  if (!current || !currentUrl?.trim()) {
    return null;
  }

  const maxAhead = options.maxAhead ?? NATIVE_QUEUE_LOOKAHEAD;
  const proxyOrigin = options.proxyOrigin ?? proxyOriginFor(currentUrl);
  const proxyToken = options.proxyToken ?? proxyTokenFor(currentUrl);
  const linear =
    !(options.shuffleEnabled ?? false) &&
    (options.repeatMode ?? 'off') !== 'one';

  const entries = [nativeQueueEntry(current, currentUrl)];
  if (!linear || maxAhead <= 0) {
    return { items: entries, startIndex: 0 };
  }

  for (let offset = 1; offset <= maxAhead; offset += 1) {
    const next = items[currentIndex + offset];
    if (!next) {
      break;
    }
    const url = playableNativeUrl(
      firstResolvedCandidateUrl(next),
      proxyOrigin,
      proxyToken,
    );
    if (!url) {
      break;
    }
    entries.push(nativeQueueEntry(next, url));
  }

  return { items: entries, startIndex: 0 };
};

export const nativeQueueWindowSignature = (
  window: NativeQueueWindow | null,
): string =>
  window
    ? JSON.stringify([
        window.startIndex,
        window.items.map((item) => [item.id, item.url]),
      ])
    : '';

/**
 * Resolve a native transition to a JS queue index. Media id wins because the
 * native playlist may contain items before the current one; the raw index is
 * only a fallback for older bridges.
 *
 * [windowStartIndex] is the JS index the native window was built from. The
 * bridge reports an index relative to that window, not an absolute queue
 * index, so an unknown media id must be offset before it is trusted.
 */
export const reconcileNativeTrackIndex = (
  items: Pick<QueueItem, 'id'>[],
  index: number | undefined,
  mediaId: string | undefined,
  windowStartIndex = 0,
): number => {
  const relativeIndex =
    Number.isInteger(index) && windowStartIndex >= 0
      ? windowStartIndex + (index as number)
      : Number.NaN;
  const relativeValid =
    Number.isInteger(relativeIndex) &&
    relativeIndex >= 0 &&
    relativeIndex < items.length;

  if (mediaId) {
    const byId = items.findIndex((item) => item.id === mediaId);
    if (byId !== -1) {
      // Duplicate media ids cannot be told apart by id alone; prefer the
      // occurrence the native index points at.
      if (relativeValid && items[relativeIndex].id === mediaId) {
        return relativeIndex;
      }
      return byId;
    }
  }
  if (relativeValid) {
    return relativeIndex;
  }
  return -1;
};

/**
 * Applies an ExoPlayer auto-advance to the JS queue without resolving the new
 * track again. The item's status is briefly flipped to `loading` because
 * useStreamResolution skips loading items on queue subscription; without that
 * the index change would trigger a fresh resolve and restart playback.
 */
export const applyNativeTrackChange = (
  index: number | undefined,
  mediaId: string | undefined,
  positionMs?: number,
): boolean => {
  const state = useQueueStore.getState();
  const targetIndex = reconcileNativeTrackIndex(
    state.items,
    index,
    mediaId,
    state.currentIndex,
  );
  if (targetIndex === -1 || targetIndex === state.currentIndex) {
    return false;
  }

  const previous = state.items[state.currentIndex];
  const target = state.items[targetIndex];
  const previousStatus = target.status;

  const commit = withPersistence(
    () => useQueueStore.getState(),
    () => {
      useQueueStore.setState((current) => ({
        currentIndex: targetIndex,
        items: current.items.map((item, itemIndex) =>
          itemIndex === targetIndex
            ? { ...item, status: 'loading' as const }
            : item,
        ),
      }));
      useQueueStore.setState((current) => ({
        items: current.items.map((item, itemIndex) =>
          itemIndex === targetIndex && item.status === 'loading'
            ? { ...item, status: previousStatus }
            : item,
        ),
      }));
    },
  );
  commit();

  playbackManager.adoptNativeTrack(target.id);

  // ExoPlayer advanced on its own. The sound store still describes the
  // previous source until JS resolves (which intentionally does not happen
  // here), so move its source identity and position to the item native is now
  // playing. Otherwise position persistence would save the new track's time
  // under the old item id.
  const previousSound = useSoundStore.getState();
  const snapshot = readNativePlaybackSnapshot();
  const matchingSnapshot =
    snapshot && snapshot.mediaId === target.id ? snapshot : null;
  const nextUrl =
    matchingSnapshot?.url ??
    playableNativeUrl(
      firstResolvedCandidateUrl(target),
      proxyOriginFor(previousSound.src?.url),
      proxyTokenFor(previousSound.src?.url),
    );
  const eventPositionSeconds =
    typeof positionMs === 'number' &&
    Number.isFinite(positionMs) &&
    positionMs >= 0
      ? positionMs / 1000
      : 0;
  const durationSeconds =
    matchingSnapshot && matchingSnapshot.durationSeconds > 0
      ? matchingSnapshot.durationSeconds
      : finiteNonNegative(target.track.durationMs) &&
          target.track.durationMs > 0
        ? target.track.durationMs / 1000
        : 0;
  const rawPositionSeconds = matchingSnapshot
    ? matchingSnapshot.positionSeconds
    : eventPositionSeconds;
  const positionSeconds =
    durationSeconds > 0
      ? Math.min(rawPositionSeconds, durationSeconds)
      : rawPositionSeconds;
  if (nextUrl || previousSound.src) {
    const source = nextUrl
      ? nativeSnapshotAudioSource(nextUrl)
      : previousSound.src;
    useSoundStore.setState({
      src: source ?? null,
      srcItemId: target.id,
      seek: positionSeconds,
      seekTarget: undefined,
      seekTargetUrl: null,
      duration: durationSeconds,
    });
  }

  if (previous) {
    eventBus.emit('trackFinished', previous.track);
  }
  eventBus.emit('trackStarted', target.track);
  Logger.playback.debug(
    `Native auto-advance to ${target.id} (index ${targetIndex})`,
  );
  return true;
};
