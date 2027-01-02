import type {
  Playlist,
  QueueItem,
  RepeatMode,
  Track,
} from '@nuclearplayer/model';

import {
  useDownloadStore,
  type DownloadedTrackInfo,
} from '../stores/downloadStore';
import { useFavoritesStore } from '../stores/favoritesStore';
import { usePlaylistStore } from '../stores/playlistStore';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import { pickArtwork } from './artwork';
import { lyricsHost } from './lyricsHost';
import { mediaLyricsFrom, type MediaLyrics } from './lyricsMediaExtras';
import {
  getLyricsOffsetMs,
  onLyricsOffsetChange,
  resetLyricsOffsetMs,
} from './lyricsOffset';
import {
  isMediaShieldEnabled,
  MEDIA_SHIELD_SETTING_ID,
} from './mediaPrivacyShield';
import {
  buildNativeQueueWindow,
  NATIVE_QUEUE_LOOKAHEAD,
  playableNativeUrl,
  proxyOriginFor,
  proxyTokenFor,
} from './nativeQueue';
import { playbackManager } from './playback';
import { playbackSettings } from './playbackSettings';
import { isStreamExpired } from './streamingHost';
import { candidateMatchesTrack } from './streamResolution/candidateMatch';

/**
 * Mirrors playback state into the native Android MediaSession
 * (notification player, lock screen, quick-settings media, Samsung Now Bar,
 * Bluetooth / headphone buttons, watches, car head units) and routes the
 * system's transport actions back into the player.
 */

type Snapshot = {
  itemId: string;
  isPlaying: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
  durationMs: number;
  albumArtist: string;
  artworkUrl: string;
};

type ExtendedMediaBridge = NonNullable<Window['SonariumAndroid']> & {
  /**
   * PonyDroidOS Outer Lab reads MediaMetadata album artist and duration.
   * Native adds this method later; normal Android keeps using
   * updateMediaSession below until then.
   */
  updateMediaSessionWithAlbumArtist?: (
    title: string,
    artist: string,
    album: string,
    albumArtist: string,
    artworkUrl: string,
    isPlaying: boolean,
    positionMs: number,
    durationMs: number,
    hasPrevious: boolean,
    hasNext: boolean,
    lyricsLrc: string,
    lyricsPlain: string,
    lyricsOffsetMs: number,
  ) => void;
};

const bridge = (): ExtendedMediaBridge | undefined =>
  typeof window !== 'undefined' &&
  typeof window.SonariumAndroid?.updateMediaSession === 'function'
    ? (window.SonariumAndroid as ExtendedMediaBridge)
    : undefined;

export const albumArtistFor = (track: Track): string => {
  const albumArtists = track.album?.artists
    ?.map((artist) => artist.name?.trim())
    .filter(Boolean)
    .join(', ');
  if (albumArtists) {
    return albumArtists;
  }
  return (
    track.artists
      ?.map((artist) => artist.name?.trim())
      .filter(Boolean)
      .join(', ') ?? ''
  );
};

export const mediaSessionDurationMs = (
  durationSeconds: number,
  trackDurationMs?: number,
): number => {
  if (Number.isFinite(durationSeconds) && durationSeconds > 0) {
    return Math.max(0, Math.round(durationSeconds * 1000));
  }
  if (Number.isFinite(trackDurationMs) && (trackDurationMs ?? 0) > 0) {
    return Math.max(0, Math.round(trackDurationMs ?? 0));
  }
  return 0;
};

export const haptic = (kind: 'light' | 'medium' | 'heavy' = 'light') => {
  try {
    if (window.SonariumAndroid?.haptic) {
      window.SonariumAndroid.haptic(kind);
      return;
    }
    navigator.vibrate?.(kind === 'heavy' ? 25 : kind === 'medium' ? 15 : 8);
  } catch {
    // haptics are best-effort
  }
};

const artworkFor = (track: Track) =>
  pickArtwork(track.artwork, 'cover', 512)?.url ??
  pickArtwork(track.album?.artwork, 'cover', 512)?.url ??
  pickArtwork(track.artwork, 'thumbnail', 512)?.url ??
  pickArtwork(track.album?.artwork, 'thumbnail', 512)?.url ??
  '';

// Android Auto / head unit snapshot schema. Keep in sync with
// SonariumAutoBrowse.kt and the limits in SonariumMediaService.parseAutoLibrary.
export const AUTO_LIBRARY_MAX_ITEMS = 500;
export const AUTO_LIBRARY_MAX_PLAYLISTS = 100;
const AUTO_LIBRARY_MAX_QUEUE_ITEMS = 200;
const AUTO_LIBRARY_MAX_FAVORITES = 100;
const AUTO_LIBRARY_MAX_LIBRARY_ITEMS = 100;
const AUTO_LIBRARY_MAX_PLAYLIST_ITEMS = 100;
const AUTO_LIBRARY_DEBOUNCE_MS = 250;
const AUTO_LIBRARY_MAX_ID = 512;
const AUTO_LIBRARY_MAX_TEXT = 512;
const AUTO_LIBRARY_MAX_ARTWORK = 2048;
const AUTO_LIBRARY_MAX_URL = 8192;
const AUTO_SEEK_TIMEOUT_MS = 15_000;

export type AutoBrowseItem = {
  id: string;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  artworkUrl: string;
  url?: string;
};

export type AutoPlaylist = {
  id: string;
  title: string;
  items: AutoBrowseItem[];
};

export type AutoLibrary = {
  queue: AutoBrowseItem[];
  favorites: AutoBrowseItem[];
  playlists: AutoPlaylist[];
  library: AutoBrowseItem[];
};

export type AutoLibrarySources = {
  queueItems: QueueItem[];
  queueCurrentIndex: number;
  currentUrl?: string;
  proxyOrigin?: string;
  proxyToken?: string;
  favorites: Track[];
  playlists: Playlist[];
  downloads: DownloadedTrackInfo[];
  shuffleEnabled?: boolean;
  repeatMode?: RepeatMode;
};

const clip = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.slice(0, max) : '';

const fnv1a = (value: string): string => {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

const stableTrackKey = (track: Track): string => {
  const provider = track.source?.provider?.trim() || 'unknown';
  const raw =
    track.source?.id?.trim() || track.localFile?.fileUri?.trim() || '';
  let id = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      id = new URL(raw).pathname;
    } catch {
      id = raw;
    }
  }
  return `${provider}:${id}`;
};

const scopedTrackId = (scope: string, track: Track): string => {
  const raw = `${scope}:${stableTrackKey(track)}`;
  if (raw.length <= AUTO_LIBRARY_MAX_ID) {
    return raw;
  }
  return `${scope}:${fnv1a(raw)}`;
};

export const favoriteAutoItemId = (track: Track): string =>
  scopedTrackId('favorite', track);

export const downloadAutoItemId = (key: string): string => {
  const raw = `library:download:${key}`;
  return raw.length <= AUTO_LIBRARY_MAX_ID
    ? raw
    : `library:download:${fnv1a(raw)}`;
};

export const trackFromDownloadedInfo = (entry: DownloadedTrackInfo): Track => ({
  title: entry.title || 'Unknown track',
  artists: entry.artist
    ? entry.artist
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => ({ name, roles: [] }))
    : [],
  durationMs: entry.durationMs,
  artwork: entry.artworkUrl
    ? { items: [{ url: entry.artworkUrl, purpose: 'cover' }] }
    : undefined,
  source: {
    provider: entry.provider || 'offline',
    id: entry.streamId || entry.key,
  },
});

const autoItemForTrack = (
  id: string,
  track: Track,
  url?: string,
): AutoBrowseItem | null => {
  const clippedId = clip(id.trim(), AUTO_LIBRARY_MAX_ID);
  if (!clippedId) {
    return null;
  }
  const item: AutoBrowseItem = {
    id: clippedId,
    title: clip(track.title ?? '', AUTO_LIBRARY_MAX_TEXT),
    artist: clip(
      track.artists
        ?.map((artist) => artist.name?.trim())
        .filter(Boolean)
        .join(', ') ?? '',
      AUTO_LIBRARY_MAX_TEXT,
    ),
    album: clip(track.album?.title ?? '', AUTO_LIBRARY_MAX_TEXT),
    albumArtist: clip(albumArtistFor(track), AUTO_LIBRARY_MAX_TEXT),
    artworkUrl: clip(artworkFor(track), AUTO_LIBRARY_MAX_ARTWORK),
  };
  const clippedUrl = clip(url?.trim(), AUTO_LIBRARY_MAX_URL);
  if (clippedUrl) {
    item.url = clippedUrl;
  }
  return item;
};

const resolvedCandidateUrl = (item: QueueItem): string | undefined => {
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

const normalizeCurrentUrl = (
  raw: string | undefined,
  proxyOrigin?: string,
  proxyToken?: string,
): string | undefined => {
  const url = raw?.trim();
  if (!url) {
    return undefined;
  }
  const playable = playableNativeUrl(url, proxyOrigin, proxyToken);
  if (playable) {
    return playable;
  }
  return /^https:\/\//i.test(url) ? url : undefined;
};

export const buildAutoLibrarySnapshot = (
  sources: AutoLibrarySources,
): AutoLibrary => {
  const queueTotal = sources.queueItems.length;
  let queueStart = 0;
  if (queueTotal > AUTO_LIBRARY_MAX_QUEUE_ITEMS) {
    queueStart = Math.min(
      Math.max(
        0,
        sources.queueCurrentIndex -
          Math.floor(AUTO_LIBRARY_MAX_QUEUE_ITEMS / 2),
      ),
      queueTotal - AUTO_LIBRARY_MAX_QUEUE_ITEMS,
    );
  }
  const queueSlice = sources.queueItems.slice(
    queueStart,
    queueStart + AUTO_LIBRARY_MAX_QUEUE_ITEMS,
  );
  const relativeCurrent = sources.queueCurrentIndex - queueStart;
  const proxyOrigin = sources.proxyOrigin ?? proxyOriginFor(sources.currentUrl);
  const proxyToken = sources.proxyToken ?? proxyTokenFor(sources.currentUrl);
  const currentUrl = normalizeCurrentUrl(
    sources.currentUrl,
    proxyOrigin,
    proxyToken,
  );
  const window =
    relativeCurrent >= 0 && relativeCurrent < queueSlice.length && currentUrl
      ? buildNativeQueueWindow(queueSlice, relativeCurrent, currentUrl, {
          maxAhead: NATIVE_QUEUE_LOOKAHEAD,
          shuffleEnabled: sources.shuffleEnabled,
          repeatMode: sources.repeatMode,
          proxyOrigin,
          proxyToken,
        })
      : null;
  const urls = new Map(window?.items.map((item) => [item.id, item.url]));
  const queue: AutoBrowseItem[] = [];
  for (const item of queueSlice) {
    const built = autoItemForTrack(item.id, item.track, urls.get(item.id));
    if (built) {
      queue.push(built);
    }
  }

  const favorites: AutoBrowseItem[] = [];
  const seenFavorites = new Set<string>();
  for (const track of sources.favorites) {
    if (favorites.length >= AUTO_LIBRARY_MAX_FAVORITES) {
      break;
    }
    const id = favoriteAutoItemId(track);
    if (seenFavorites.has(id)) {
      continue;
    }
    const built = autoItemForTrack(id, track);
    if (built) {
      seenFavorites.add(built.id);
      favorites.push(built);
    }
  }

  const library: AutoBrowseItem[] = [];
  for (const entry of sources.downloads) {
    if (library.length >= AUTO_LIBRARY_MAX_LIBRARY_ITEMS) {
      break;
    }
    const track = trackFromDownloadedInfo(entry);
    const built = autoItemForTrack(downloadAutoItemId(entry.key), track);
    if (built) {
      library.push(built);
    }
  }

  const playlists: AutoPlaylist[] = [];
  let playlistItemBudget = AUTO_LIBRARY_MAX_PLAYLIST_ITEMS;
  for (const playlist of sources.playlists) {
    if (
      playlists.length >= AUTO_LIBRARY_MAX_PLAYLISTS ||
      playlistItemBudget <= 0
    ) {
      break;
    }
    if (playlist.items.length === 0) {
      continue;
    }
    const id = clip(playlist.id.trim(), AUTO_LIBRARY_MAX_ID);
    if (!id) {
      continue;
    }
    const items: AutoBrowseItem[] = [];
    for (const playlistItem of playlist.items) {
      if (playlistItemBudget <= 0) {
        break;
      }
      const built = autoItemForTrack(playlistItem.id, playlistItem.track);
      if (built) {
        items.push(built);
        playlistItemBudget -= 1;
      }
    }
    if (items.length > 0) {
      playlists.push({
        id,
        title: clip(playlist.name.trim(), AUTO_LIBRARY_MAX_TEXT) || 'Playlist',
        items,
      });
    }
  }

  return { queue, favorites, playlists, library };
};

const gatherAutoLibrarySources = (): AutoLibrarySources => {
  const queue = useQueueStore.getState();
  const sound = useSoundStore.getState();
  const current = queue.getCurrentItem();
  const soundMatchesCurrent =
    current &&
    sound.src?.url &&
    (sound.srcItemId === current.id || sound.srcItemId === null);
  const currentUrl = soundMatchesCurrent
    ? sound.src?.url
    : current
      ? resolvedCandidateUrl(current)
      : undefined;
  return {
    queueItems: queue.items,
    queueCurrentIndex: queue.currentIndex,
    currentUrl,
    proxyOrigin: proxyOriginFor(sound.src?.url ?? currentUrl),
    proxyToken: proxyTokenFor(sound.src?.url ?? currentUrl),
    favorites: useFavoritesStore
      .getState()
      .tracks.map((entry) => entry.ref)
      .filter((track): track is Track => Boolean(track)),
    playlists: Array.from(usePlaylistStore.getState().playlists.values()),
    downloads: Object.values(useDownloadStore.getState().items),
    shuffleEnabled: playbackSettings.shuffleEnabled,
    repeatMode: playbackSettings.repeatMode,
  };
};

export const pushAndroidAutoLibrary = (): boolean => {
  if (isMediaShieldEnabled()) {
    return false;
  }
  const android =
    typeof window !== 'undefined' ? window.SonariumAndroid : undefined;
  if (typeof android?.playbackSetLibrary !== 'function') {
    return false;
  }
  let json: string;
  try {
    json = JSON.stringify(buildAutoLibrarySnapshot(gatherAutoLibrarySources()));
  } catch {
    return false;
  }
  if (json === lastLibraryJson) {
    return false;
  }
  try {
    android.playbackSetLibrary(json);
    lastLibraryJson = json;
    return true;
  } catch {
    lastLibraryJson = undefined;
    return false;
  }
};

let lastLibraryJson: string | undefined;
let libraryStarted = false;
let libraryTimer: ReturnType<typeof setTimeout> | undefined;
let libraryUnsubscribers: Array<() => void> = [];

export const stopAndroidAutoLibrary = (): void => {
  if (libraryTimer !== undefined) {
    clearTimeout(libraryTimer);
    libraryTimer = undefined;
  }
  for (const unsubscribe of libraryUnsubscribers) {
    unsubscribe();
  }
  libraryUnsubscribers = [];
  libraryStarted = false;
  lastLibraryJson = undefined;
};

export const initAndroidAutoLibrary = (): (() => void) => {
  if (libraryStarted) {
    return stopAndroidAutoLibrary;
  }
  libraryStarted = true;
  const schedule = () => {
    if (libraryTimer !== undefined) {
      clearTimeout(libraryTimer);
    }
    libraryTimer = setTimeout(() => {
      libraryTimer = undefined;
      pushAndroidAutoLibrary();
    }, AUTO_LIBRARY_DEBOUNCE_MS);
  };
  const playbackKeys = ['core.playback.shuffle', 'core.playback.repeat'];
  libraryUnsubscribers = [
    useQueueStore.subscribe((state, previous) => {
      if (
        state.items !== previous.items ||
        state.currentIndex !== previous.currentIndex
      ) {
        schedule();
      }
    }),
    useFavoritesStore.subscribe((state, previous) => {
      if (state.tracks !== previous.tracks) {
        schedule();
      }
    }),
    usePlaylistStore.subscribe((state, previous) => {
      if (
        state.playlists !== previous.playlists ||
        state.index !== previous.index
      ) {
        schedule();
      }
    }),
    useDownloadStore.subscribe((state, previous) => {
      if (state.items !== previous.items) {
        schedule();
      }
    }),
    useSoundStore.subscribe((state, previous) => {
      if (
        state.src !== previous.src ||
        state.srcItemId !== previous.srcItemId
      ) {
        schedule();
      }
    }),
    useSettingsStore.subscribe((state, previous) => {
      if (
        state.values?.[MEDIA_SHIELD_SETTING_ID] !==
        previous.values?.[MEDIA_SHIELD_SETTING_ID]
      ) {
        if (isMediaShieldEnabled()) {
          // the native service clears its cached library when the shield is on
          lastLibraryJson = undefined;
        } else {
          schedule();
        }
      }
      if (
        playbackKeys.some(
          (key) => state.values?.[key] !== previous.values?.[key],
        )
      ) {
        schedule();
      }
    }),
  ];
  pushAndroidAutoLibrary();
  return stopAndroidAutoLibrary;
};

export type AndroidAutoPlayEvent = {
  type?: string;
  itemId?: unknown;
  context?: unknown;
  playlistId?: unknown;
  positionMs?: unknown;
};

export type AutoPlayLookupState = {
  queueItems: QueueItem[];
  favorites: Track[];
  playlists: Playlist[];
  downloads: DownloadedTrackInfo[];
};

export type AndroidAutoPlayTarget =
  | { kind: 'queue'; itemId: string }
  | { kind: 'list'; itemId: string; tracks: Track[]; index: number };

export const resolveAndroidAutoPlayTarget = (
  event: AndroidAutoPlayEvent,
  state: AutoPlayLookupState,
): AndroidAutoPlayTarget | null => {
  const itemId = typeof event.itemId === 'string' ? event.itemId.trim() : '';
  if (!itemId || itemId.length > AUTO_LIBRARY_MAX_ID) {
    return null;
  }
  const rawContext =
    typeof event.context === 'string' ? event.context.trim() : '';
  const playlistParam =
    typeof event.playlistId === 'string' ? event.playlistId.trim() : '';
  if (rawContext === 'queue') {
    return state.queueItems.some((item) => item.id === itemId)
      ? { kind: 'queue', itemId }
      : null;
  }
  if (rawContext === 'favorites') {
    const tracks = state.favorites;
    const index = tracks.findIndex(
      (track) => favoriteAutoItemId(track) === itemId,
    );
    return index >= 0 ? { kind: 'list', itemId, tracks, index } : null;
  }
  if (rawContext === 'library') {
    const entries = state.downloads;
    const tracks = entries.map(trackFromDownloadedInfo);
    const index = entries.findIndex(
      (entry) => downloadAutoItemId(entry.key) === itemId,
    );
    return index >= 0 ? { kind: 'list', itemId, tracks, index } : null;
  }
  const playlistId = rawContext.startsWith('playlist:')
    ? rawContext.slice('playlist:'.length) || playlistParam
    : rawContext === 'playlist'
      ? playlistParam
      : '';
  if (playlistId) {
    const playlist = state.playlists.find((entry) => entry.id === playlistId);
    if (!playlist) {
      return null;
    }
    const index = playlist.items.findIndex((item) => item.id === itemId);
    if (index < 0) {
      return null;
    }
    return {
      kind: 'list',
      itemId,
      tracks: playlist.items.map((item) => item.track),
      index,
    };
  }
  if (rawContext === 'all' || !rawContext) {
    const entries: Array<{ id: string; track: Track }> = [];
    const seen = new Set<string>();
    const add = (id: string, track: Track) => {
      if (seen.has(id)) {
        return;
      }
      seen.add(id);
      entries.push({ id, track });
    };
    for (const item of state.queueItems) {
      add(item.id, item.track);
    }
    for (const track of state.favorites) {
      add(favoriteAutoItemId(track), track);
    }
    for (const playlist of state.playlists) {
      for (const item of playlist.items) {
        add(item.id, item.track);
      }
    }
    for (const entry of state.downloads) {
      add(downloadAutoItemId(entry.key), trackFromDownloadedInfo(entry));
    }
    const index = entries.findIndex((entry) => entry.id === itemId);
    if (index < 0) {
      return null;
    }
    return {
      kind: 'list',
      itemId,
      tracks: entries.map((entry) => entry.track),
      index,
    };
  }
  return null;
};

type PendingAutoSeek = {
  timer: ReturnType<typeof setTimeout>;
  unsubscribeSound: () => void;
  unsubscribeQueue: () => void;
};

let pendingAutoSeek: PendingAutoSeek | undefined;

const cancelPendingAutoSeek = (): void => {
  if (!pendingAutoSeek) {
    return;
  }
  clearTimeout(pendingAutoSeek.timer);
  pendingAutoSeek.unsubscribeSound();
  pendingAutoSeek.unsubscribeQueue();
  pendingAutoSeek = undefined;
};

const watchAutoSeek = (itemId: string, seconds: number): void => {
  cancelPendingAutoSeek();
  const apply = (): boolean => {
    const sound = useSoundStore.getState();
    if (sound.src && sound.srcItemId === itemId) {
      cancelPendingAutoSeek();
      useSoundStore.getState().seekTo(seconds);
      return true;
    }
    const current = useQueueStore.getState().getCurrentItem();
    if (!current || current.id !== itemId) {
      cancelPendingAutoSeek();
    }
    return false;
  };
  if (apply()) {
    return;
  }
  const timer = setTimeout(cancelPendingAutoSeek, AUTO_SEEK_TIMEOUT_MS);
  const unsubscribeSound = useSoundStore.subscribe(() => {
    apply();
  });
  const unsubscribeQueue = useQueueStore.subscribe((state) => {
    if (state.getCurrentItem()?.id !== itemId) {
      cancelPendingAutoSeek();
    }
  });
  pendingAutoSeek = {
    timer,
    unsubscribeSound,
    unsubscribeQueue,
  };
};

const startAutoPlay = (itemId: string, positionSeconds: number): void => {
  if (positionSeconds > 0) {
    const sound = useSoundStore.getState();
    if (sound.src && sound.srcItemId === itemId) {
      sound.seekTo(positionSeconds);
    } else if (!sound.src) {
      useSoundStore.setState({
        seek: positionSeconds,
        seekTarget: positionSeconds,
      });
    }
    watchAutoSeek(itemId, positionSeconds);
  } else {
    cancelPendingAutoSeek();
  }
  playbackManager.play();
};

export const handleAndroidAutoPlayEvent = (
  event: AndroidAutoPlayEvent,
): boolean => {
  const queue = useQueueStore.getState();
  const target = resolveAndroidAutoPlayTarget(event, {
    queueItems: queue.items,
    favorites: useFavoritesStore
      .getState()
      .tracks.map((entry) => entry.ref)
      .filter((track): track is Track => Boolean(track)),
    playlists: Array.from(usePlaylistStore.getState().playlists.values()),
    downloads: Object.values(useDownloadStore.getState().items),
  });
  if (!target) {
    return false;
  }
  const rawPosition =
    typeof event.positionMs === 'number' && Number.isFinite(event.positionMs)
      ? Math.max(0, event.positionMs)
      : 0;
  const positionSeconds = rawPosition > 0 ? rawPosition / 1000 : 0;
  if (target.kind === 'queue') {
    if (queue.getCurrentItem()?.id !== target.itemId) {
      queue.goToId(target.itemId);
    }
    const current = useQueueStore.getState().getCurrentItem();
    if (!current || current.id !== target.itemId) {
      return false;
    }
    startAutoPlay(current.id, positionSeconds);
    return true;
  }
  if (!target.tracks[target.index]) {
    return false;
  }
  const before = target.tracks.slice(0, target.index);
  const fromClicked = target.tracks.slice(target.index);
  cancelPendingAutoSeek();
  queue.clearQueue();
  queue.addToQueue(fromClicked);
  if (before.length > 0) {
    useQueueStore.getState().addAt(before, 0);
  }
  if (target.index > 0 && playbackSettings.shuffleEnabled) {
    useQueueStore.getState().shuffleQueue(false);
  }
  const current = useQueueStore.getState().getCurrentItem();
  if (!current) {
    return false;
  }
  startAutoPlay(current.id, positionSeconds);
  return true;
};

let installedFallbackHandler:
  NonNullable<Window['__NUCLEAR_NATIVE_PLAYBACK__']> | undefined;

export const installAndroidAutoPlayFallback = (): void => {
  if (typeof window === 'undefined') {
    return;
  }
  const existing = window.__NUCLEAR_NATIVE_PLAYBACK__;
  if (existing && existing !== installedFallbackHandler) {
    return;
  }
  const handler: NonNullable<Window['__NUCLEAR_NATIVE_PLAYBACK__']> = (
    event,
  ) => {
    if (event.type === 'auto-play') {
      handleAndroidAutoPlayEvent(event);
    }
  };
  installedFallbackHandler = handler;
  window.__NUCLEAR_NATIVE_PLAYBACK__ = handler;
};

export const resetAndroidAutoBridgeForTests = (): void => {
  stopAndroidAutoLibrary();
  cancelPendingAutoSeek();
  if (
    typeof window !== 'undefined' &&
    window.__NUCLEAR_NATIVE_PLAYBACK__ === installedFallbackHandler
  ) {
    delete window.__NUCLEAR_NATIVE_PLAYBACK__;
  }
  installedFallbackHandler = undefined;
};

let initialized = false;
let bridgeUnsubscribers: Array<() => void> = [];

// Per-track lyrics serialized once; the session only needs them on change.
const MEDIA_LYRICS_CACHE_MAX_ENTRIES = 24;
const mediaLyrics = new Map<string, MediaLyrics>();
const lyricsRequests = new Map<string, Promise<void>>();
let mediaLyricsGeneration = 0;

export const clearAndroidMediaLyricsCache = (): void => {
  mediaLyrics.clear();
  lyricsRequests.clear();
  mediaLyricsGeneration += 1;
};

export const resetAndroidMediaBridgeForTests = (): void => {
  for (const unsubscribe of bridgeUnsubscribers.splice(0)) {
    unsubscribe();
  }
  initialized = false;
  clearAndroidMediaLyricsCache();
  resetLyricsOffsetMs();
  if (typeof window !== 'undefined') {
    delete window.__NUCLEAR_MEDIA_ACTION__;
    delete (window as Window & { __SONARIUM_INTENT__?: unknown })
      .__SONARIUM_INTENT__;
  }
};

const storeMediaLyrics = (itemId: string, lyrics: MediaLyrics) => {
  mediaLyrics.delete(itemId);
  mediaLyrics.set(itemId, lyrics);
  while (mediaLyrics.size > MEDIA_LYRICS_CACHE_MAX_ENTRIES) {
    const oldest = mediaLyrics.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    mediaLyrics.delete(oldest);
  }
};

type MediaSessionQueue = {
  items: { id: string }[];
  currentIndex: number;
  playOrder: string[];
  playCursor: number;
};

const shuffleCursorFor = (
  queue: MediaSessionQueue,
  currentItemId: string,
  shuffleEnabled: boolean,
): number | null => {
  if (
    !shuffleEnabled ||
    queue.playOrder.length !== queue.items.length ||
    queue.playCursor < 0 ||
    queue.playCursor >= queue.playOrder.length ||
    queue.playOrder[queue.playCursor] !== currentItemId
  ) {
    return null;
  }
  return queue.playCursor;
};

export const mediaSessionHasNext = (
  queue: MediaSessionQueue,
  currentItemId: string,
  repeatMode: RepeatMode,
  shuffleEnabled: boolean,
): boolean => {
  if (repeatMode === 'all') {
    return true;
  }
  const cursor = shuffleCursorFor(queue, currentItemId, shuffleEnabled);
  if (cursor !== null) {
    return cursor < queue.playOrder.length - 1;
  }
  return queue.currentIndex < queue.items.length - 1;
};

export const mediaSessionHasPrevious = (
  queue: MediaSessionQueue,
  currentItemId: string,
  repeatMode: RepeatMode,
  shuffleEnabled: boolean,
): boolean => {
  if (repeatMode === 'all') {
    return true;
  }
  const cursor = shuffleCursorFor(queue, currentItemId, shuffleEnabled);
  if (cursor !== null) {
    return cursor > 0;
  }
  return queue.currentIndex > 0;
};

export const initAndroidMediaBridge = () => {
  const native = bridge();
  if (initialized || !native) {
    return;
  }
  initialized = true;

  (
    window as Window & {
      __SONARIUM_INTENT__?: (payload: {
        type: string;
        uri?: string;
        uris?: string[];
        query?: string;
        mimeType?: string;
      }) => Promise<void>;
    }
  ).__SONARIUM_INTENT__ = async (payload) => {
    try {
      if (!payload || typeof payload !== 'object') {
        return;
      }
      if (payload.type === 'deeplink' && payload.uri) {
        const raw = String(payload.uri);
        try {
          const url = new URL(raw);
          if (url.protocol === 'sonarium:') {
            const target = url.host || url.pathname.replace(/^\/+/, '');
            if (target === 'search') {
              const query = (url.searchParams.get('q') || '').trim();
              const { navigationHost } = await import('./navigationHost');
              await navigationHost.navigate(
                query ? `/search?q=${encodeURIComponent(query)}` : '/search',
              );
              return;
            }
            if (target === 'favorites') {
              const { navigationHost } = await import('./navigationHost');
              await navigationHost.navigate('/favorites/tracks');
              return;
            }
            if (target === 'play') {
              const { playbackManager } =
                await import('./playback/playbackManager');
              playbackManager.play();
              return;
            }
          }
        } catch {
          // ignore malformed deep link
        }
        return;
      }
      if (payload.type === 'search' && payload.query) {
        const query = payload.query.trim();
        if (!query) {
          return;
        }
        const { navigationHost } = await import('./navigationHost');
        await navigationHost.navigate(`/search?q=${encodeURIComponent(query)}`);
        // best-effort: auto-play top track result for voice/search intents
        void (async () => {
          try {
            const { metadataHost } = await import('./metadataHost');
            const results = await metadataHost.search({ query });
            const track = results?.tracks?.[0];
            if (!track) {
              return;
            }
            const { useQueueStore } =
              await import('../stores/queue/queueStore');
            const { playbackManager } =
              await import('./playback/playbackManager');
            const queue = useQueueStore.getState();
            const startIndex = queue.items.length;
            queue.addToQueue([track as Track]);
            const items = useQueueStore.getState().items;
            const firstAdded = items[startIndex];
            if (firstAdded) {
              useQueueStore.getState().goToId(firstAdded.id);
              await playbackManager.play();
            }
          } catch {
            // best-effort; search view is already open
          }
        })();
        return;
      }
      if (payload.type === 'view' || payload.type === 'send') {
        const uris =
          payload.type === 'view'
            ? payload.uri
              ? [payload.uri]
              : []
            : Array.isArray(payload.uris)
              ? payload.uris
              : [];
        if (uris.length === 0) {
          return;
        }
        const { useQueueStore } = await import('../stores/queue/queueStore');
        const { playbackManager } = await import('./playback/playbackManager');
        const queue = useQueueStore.getState();
        const tracks = uris.map((uri) => {
          const name =
            decodeURIComponent(
              uri.split('/').pop() || 'Imported audio',
            ).replace(/\.[^.]+$/, '') || 'Imported audio';
          return {
            title: name,
            artists: [{ name: 'Local file', roles: [] as string[] }],
            source: { provider: 'local-file', id: uri },
            localFile: { fileUri: uri, format: payload.mimeType || undefined },
            streamCandidates: [
              {
                id: uri,
                title: name,
                source: { provider: 'local-file', id: uri },
                stream: {
                  url: uri,
                  protocol: 'file' as const,
                  mimeType: payload.mimeType || undefined,
                },
              },
            ],
          };
        });
        const startIndex = queue.items.length;
        queue.addToQueue(tracks as Track[]);
        const items = useQueueStore.getState().items;
        const firstAdded = items[startIndex];
        if (firstAdded) {
          useQueueStore.getState().goToId(firstAdded.id);
          playbackManager.play();
        }
      }
    } catch (err) {
      console.warn('[android] intent handling failed', err);
    }
  };

  const w = window as Window & {
    __SONARIUM_PENDING_INTENT__?: unknown;
    __SONARIUM_INTENT__?: (payload: unknown) => Promise<void>;
  };
  const pendingIntent = w.__SONARIUM_PENDING_INTENT__;
  if (pendingIntent) {
    w.__SONARIUM_PENDING_INTENT__ = undefined;
    void w.__SONARIUM_INTENT__?.(pendingIntent);
  }

  window.__NUCLEAR_MEDIA_ACTION__ = (action, positionMs) => {
    const queue = useQueueStore.getState();
    switch (action) {
      case 'play':
        playbackManager.play();
        break;
      case 'pause':
        playbackManager.pause();
        break;
      case 'toggle':
        playbackManager.toggle();
        break;
      case 'next':
        queue.goToNext();
        break;
      case 'previous': {
        // Behave like every other player: restart the track if we're past 3s.
        const seek = useSoundStore.getState().seek;
        if (Number.isFinite(seek) && seek > 3) {
          useSoundStore.getState().seekTo(0);
        } else {
          queue.goToPrevious();
        }
        break;
      }
      case 'seek':
        if (
          typeof positionMs !== 'number' ||
          !Number.isFinite(positionMs) ||
          positionMs < 0
        ) {
          break;
        }
        useSoundStore.getState().seekTo(positionMs / 1000);
        break;
      case 'play-index': {
        if (!Number.isInteger(positionMs) || positionMs < 0) {
          break;
        }
        const state = useQueueStore.getState();
        if (positionMs >= state.items.length) {
          break;
        }
        state.goToIndex(positionMs);
        playbackManager.play();
        break;
      }
    }
  };

  let last: Snapshot | undefined;
  let lastSeekSec = 0;
  let lastPushAt = 0;
  let lastSeekVersion = useSoundStore.getState().seekVersion;
  let emptyStopTimer: ReturnType<typeof setTimeout> | undefined;

  const activeItemId = (): string | undefined => {
    const queue = useQueueStore.getState();
    const srcItemId = useSoundStore.getState().srcItemId;
    const audible = srcItemId
      ? queue.items.find((entry) => entry.id === srcItemId)
      : undefined;
    return (audible ?? queue.getCurrentItem())?.id;
  };

  const isActiveMediaItem = (itemId: string): boolean => {
    const currentId = useQueueStore.getState().getCurrentItem()?.id;
    if (!currentId || currentId !== itemId) {
      return false;
    }
    const srcItemId = useSoundStore.getState().srcItemId;
    return !srcItemId || srcItemId === itemId;
  };

  const pushLyrics = (itemId: string) => {
    const native = bridge();
    if (!native?.updateMediaSessionLyrics) {
      return;
    }
    // A slow lookup or offset change for the old track must never overwrite
    // the lyrics currently shown for the new track.
    if (!isActiveMediaItem(itemId)) {
      return;
    }
    const cached = mediaLyrics.get(itemId);
    native.updateMediaSessionLyrics(
      cached?.lrc ?? '',
      cached?.plain ?? '',
      getLyricsOffsetMs(),
    );
  };

  const requestLyrics = (item: QueueItem) => {
    if (mediaLyrics.has(item.id) || lyricsRequests.has(item.id)) {
      return;
    }
    const generation = mediaLyricsGeneration;
    const request = lyricsHost
      .getLyricsForTrack(item.track)
      .then((results) => {
        if (generation !== mediaLyricsGeneration) {
          return;
        }
        storeMediaLyrics(item.id, mediaLyricsFrom(results[0]?.lyrics));
      })
      .catch(() => {
        if (generation !== mediaLyricsGeneration) {
          return;
        }
        storeMediaLyrics(item.id, { lrc: '', plain: '' });
      })
      .finally(() => {
        if (generation !== mediaLyricsGeneration) {
          return;
        }
        lyricsRequests.delete(item.id);
        if (isActiveMediaItem(item.id)) {
          pushLyrics(item.id);
        }
      });
    lyricsRequests.set(item.id, request);
  };

  const push = (force = false) => {
    const queueState = useQueueStore.getState();
    const currentItem = queueState.getCurrentItem();
    const sound = useSoundStore.getState();
    const audibleItem = sound.srcItemId
      ? queueState.items.find((entry) => entry.id === sound.srcItemId)
      : undefined;
    const item = audibleItem ?? currentItem;
    const queue =
      audibleItem && currentItem && audibleItem.id !== currentItem.id
        ? {
            ...queueState,
            currentIndex: queueState.items.findIndex(
              (entry) => entry.id === audibleItem.id,
            ),
          }
        : queueState;

    if (!item) {
      // "Clear queue then add tracks" briefly exposes an empty queue. Stopping
      // the service immediately killed the source that was just starting.
      if (last && !emptyStopTimer) {
        emptyStopTimer = setTimeout(() => {
          emptyStopTimer = undefined;
          if (!useQueueStore.getState().getCurrentItem()) {
            native.clearMediaSession?.();
            last = undefined;
          }
        }, 2_000);
      }
      return;
    }
    if (emptyStopTimer) {
      clearTimeout(emptyStopTimer);
      emptyStopTimer = undefined;
    }

    if (last && last.itemId !== item.id) {
      resetLyricsOffsetMs();
    }

    const seekSeconds = Number.isFinite(sound.seek)
      ? Math.max(0, sound.seek)
      : 0;
    const repeatMode = playbackSettings.repeatMode;
    const shuffleEnabled = playbackSettings.shuffleEnabled;
    const snapshot: Snapshot = {
      itemId: item.id,
      isPlaying: sound.status === 'playing',
      hasPrevious: mediaSessionHasPrevious(
        queue,
        item.id,
        repeatMode,
        shuffleEnabled,
      ),
      hasNext: mediaSessionHasNext(queue, item.id, repeatMode, shuffleEnabled),
      durationMs: mediaSessionDurationMs(
        Number.isFinite(sound.duration) ? sound.duration : 0,
        item.track.durationMs,
      ),
      albumArtist: albumArtistFor(item.track),
      artworkUrl: artworkFor(item.track),
    };

    // Detect user seeks: an explicit seek command or a position jump relative
    // to wall-clock extrapolation. While paused there are no position ticks,
    // so any real move is a seek and must reach the session even if small.
    const now = Date.now();
    const expected =
      lastSeekSec + (last?.isPlaying ? (now - lastPushAt) / 1000 : 0);
    const seekTolerance = last?.isPlaying ? 2.5 : 0.25;
    const seeked =
      sound.seekVersion !== lastSeekVersion ||
      Math.abs(seekSeconds - expected) > seekTolerance;

    const changed =
      force ||
      !last ||
      seeked ||
      last.itemId !== snapshot.itemId ||
      last.isPlaying !== snapshot.isPlaying ||
      last.hasPrevious !== snapshot.hasPrevious ||
      last.hasNext !== snapshot.hasNext ||
      last.albumArtist !== snapshot.albumArtist ||
      last.artworkUrl !== snapshot.artworkUrl ||
      Math.abs(last.durationMs - snapshot.durationMs) > 1000;

    lastSeekSec = seekSeconds;
    lastSeekVersion = sound.seekVersion;
    lastPushAt = now;
    if (!changed) {
      return;
    }
    last = snapshot;

    const track = item.track;
    try {
      const cachedLyrics = mediaLyrics.get(snapshot.itemId);
      const title = track.title ?? 'Unknown track';
      const artist =
        track.artists?.map((a) => a.name).join(', ') || 'Unknown artist';
      const album = track.album?.title ?? '';
      const positionMs = Math.round(seekSeconds * 1000);
      if (typeof native.updateMediaSessionWithAlbumArtist === 'function') {
        native.updateMediaSessionWithAlbumArtist(
          title,
          artist,
          album,
          snapshot.albumArtist,
          snapshot.artworkUrl,
          snapshot.isPlaying,
          positionMs,
          snapshot.durationMs,
          snapshot.hasPrevious,
          snapshot.hasNext,
          cachedLyrics?.lrc ?? '',
          cachedLyrics?.plain ?? '',
          getLyricsOffsetMs(),
        );
      } else {
        native.updateMediaSession?.(
          title,
          artist,
          album,
          snapshot.artworkUrl,
          snapshot.isPlaying,
          positionMs,
          snapshot.durationMs,
          snapshot.hasPrevious,
          snapshot.hasNext,
          cachedLyrics?.lrc ?? '',
          cachedLyrics?.plain ?? '',
          getLyricsOffsetMs(),
        );
      }
      requestLyrics(item);
    } catch {
      // Native bridge unavailable (e.g. during reload); try again next tick.
      last = undefined;
    }
  };

  bridgeUnsubscribers = [
    useQueueStore.subscribe(() => push()),
    useSoundStore.subscribe(() => push()),
    onLyricsOffsetChange(() => {
      const itemId = activeItemId();
      if (itemId) {
        pushLyrics(itemId);
      }
    }),
    initAndroidAutoLibrary(),
  ];
  push(true);
  installAndroidAutoPlayFallback();
};
