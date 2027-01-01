import { listen } from '@tauri-apps/api/event';
import { appDataDir, join } from '@tauri-apps/api/path';
import {
  BaseDirectory,
  readDir,
  readFile,
  remove,
  stat,
  writeTextFile,
} from '@tauri-apps/plugin-fs';
import { LazyStore } from '@tauri-apps/plugin-store';
import { parseBlob } from 'music-metadata';
import { toast } from 'sonner';
import { create } from 'zustand';

import type {
  ReplayGainInfo,
  StreamCandidate,
  Track,
} from '@nuclearplayer/model';
import { pickArtwork } from '@nuclearplayer/model';

import { Logger } from '../services/logger';
import { fetchMobileLyrics } from '../services/mobileLyrics';
import { hasFreshStream, streamingHost } from '../services/streamingHost';
import { candidatesForTrack } from '../services/streamResolution/candidateSource';
import {
  getStreamServerInfo,
  isLoopbackStreamServerUrl,
  withCurrentStreamServerAuth,
} from '../services/streamServer';
import {
  cancelDownload as cancelDownloadCommand,
  downloadFile,
  getFreeSpace,
} from '../services/tauri/commands';
import {
  estimateBatchRequiredBytes,
  estimateRequiredDownloadBytes,
  notEnoughSpaceMessage,
} from '../utils/downloadSpace';
import { finiteNumber, isRecord, sanitizeTrack } from '../utils/persistedData';
import { getSetting } from './settingsStore';

let appDataDirPromise: Promise<string> | null = null;
const getCachedAppDataDir = (): Promise<string> => {
  appDataDirPromise ??= appDataDir();
  return appDataDirPromise;
};

declare global {
  interface Window {
    SonariumAndroid?: {
      setLightSystemBars?: (light: boolean) => void;
      scanLocalMusic?: () => string;
      savePublicLog?: (fileName: string, content: string) => string;
      openPublicLogsFolder?: () => string;
      deletePublicLogs?: () => string;
      getCrashMarker?: () => string;
      clearCrashMarker?: () => string;
      setCrashMarkerEnabled?: (enabled: boolean) => string;
      isCrashMarkerEnabled?: () => boolean;
      exportToPublicDownloads: (
        sourcePath: string,
        displayName: string,
        mimeType: string,
      ) => string;
      exportBackup?: (contentBase64: string, displayName: string) => string;
      updateMediaSession?: (
        title: string,
        artist: string,
        album: string,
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
      updateMediaSessionLyrics?: (
        lrc: string,
        plain: string,
        offsetMs: number,
      ) => void;
      clearMediaSession?: () => void;
      haptic?: (kind: 'light' | 'medium' | 'heavy') => void;
      setShakeToSkip?: (
        enabled: boolean,
        sensitivity: 'low' | 'medium' | 'high',
      ) => void;
      shareText?: (title: string, text: string) => string;
      isLowRamDevice?: () => boolean;
      getManufacturer?: () => string;
      getDeviceModel?: () => string;
      getVendorInfo?: () => string;
      hasNotificationPermission?: () => boolean;
      requestNotificationPermission?: () => boolean;
      hasLocalAudioPermission?: () => boolean;
      requestLocalAudioPermission?: () => boolean;
      openNotificationSettings?: () => boolean;
      openAppSettings?: () => boolean;
      openAutostartSettings?: () => boolean;
      openMiuiBatterySettings?: () => boolean;
      isIgnoringBatteryOptimizations?: () => boolean;
      requestIgnoreBatteryOptimizations?: () => void;
      openExternalUrl?: (url: string) => void;
      getAudioOutputInfo?: () => string;
      getUsbAudioDevices?: () => string;
      isPowerSaveMode?: () => boolean;
      playbackSetSource?: (url: string, startPositionMs: number) => void;
      playbackSetQueue?: (itemsJson: string, startIndex: number) => void;
      playbackSetLibrary?: (itemsJson: string) => void;
      playbackClearQueue?: () => void;
      playbackPlay?: () => void;
      playbackPause?: () => void;
      playbackSeek?: (positionMs: number) => void;
      playbackStop?: () => void;
      playbackSetVolume?: (volume: number) => void;
      playbackSetSpeed?: (speed: number, preservePitch: boolean) => void;
      playbackSetPreamp?: (preampDb: number) => void;
      playbackConfigureUsbExclusive?: (
        enabled: boolean,
        preferredDeviceId: number,
      ) => void;
      playbackSetReplayGain?: (gainLinear: number) => void;
      playbackSetLimiter?: (enabled: boolean) => void;
      playbackSetDsp?: (
        eqJson: string,
        bassDb: number,
        loudnessDb: number,
      ) => void;
      playbackPosition?: () => number;
      playbackDuration?: () => number;
      playbackIsPlaying?: () => boolean;
      playbackShowCastPicker?: () => boolean;
      playbackGetCastState?: () => string;
    };
    __NUCLEAR_MEDIA_ACTION__?: (action: string, positionMs: number) => void;
    __NUCLEAR_NATIVE_PLAYBACK__?: (event: {
      type:
        | 'ready'
        | 'ended'
        | 'error'
        | 'position'
        | 'track-changed'
        | 'state'
        | 'auto-play'
        | 'cast';
      positionMs?: number;
      durationMs?: number;
      index?: number;
      mediaId?: string;
      itemId?: string;
      context?: string;
      playlistId?: string;
      code?: string;
      message?: string;
      playing?: boolean;
      reason?: string;
    }) => void;
    __NUCLEAR_SHAKE_SKIP__?: () => void;
    __SONARIUM_POWER_SAVE__?: (enabled: boolean) => void;
    __SONARIUM_PERMISSION_RESULT__?: (kind: string, granted: boolean) => void;
  }
}

const DOWNLOADS_STORE_FILE = 'downloads.json';
export const DOWNLOADS_DIR_NAME = 'downloads';
const DOWNLOADED_LYRICS_VERSION = 1;
const LYRICS_FETCH_TIMEOUT_MS = 8_000;
const store = new LazyStore(DOWNLOADS_STORE_FILE);

let downloadRunSeq = 0;
const activeDownloadRuns = new Map<string, number>();
let batchRunSeq = 0;
let activeBatchRunId = 0;

const isBatchCancelActive = (): boolean =>
  activeBatchRunId !== 0 &&
  Boolean(useDownloadStore.getState().batchCancelRequested);

const startDownloadRun = (key: string): number => {
  const runId = ++downloadRunSeq;
  activeDownloadRuns.set(key, runId);
  return runId;
};

const isDownloadRunCurrent = (key: string, runId: number): boolean =>
  activeDownloadRuns.get(key) === runId;

const finishDownloadRun = (key: string, runId: number): void => {
  if (activeDownloadRuns.get(key) === runId) {
    activeDownloadRuns.delete(key);
  }
};

// Serialize writes to downloads.json so an older snapshot cannot land after a
// later clear/remove and resurrect stale metadata on disk.
let storeWriteQueue: Promise<void> = Promise.resolve();
const enqueueStoreWrite = (task: () => Promise<void>): Promise<void> => {
  const next = storeWriteQueue.then(task, task).catch(() => {
    // Ignore store save errors; the in-memory state remains authoritative.
  });
  storeWriteQueue = next;
  return next;
};

export type DownloadedTrackInfo = {
  key: string;
  fileName: string;
  title: string;
  artist: string;
  durationMs?: number;
  container?: string;
  codec?: string;
  streamId?: string;
  provider?: string;
  candidateTitle?: string;
  artworkUrl?: string;
  lyricsFileName?: string;
  replayGain?: ReplayGainInfo;
  fileSize?: number;
  downloadedAtIso: string;
};

export type DownloadIntegrity = 'ok' | 'missing' | 'incomplete';

export type DownloadedLyrics = {
  version: number;
  source: string;
  synced: boolean;
  instrumental: boolean;
  lines: Array<{ timeSec: number; text: string }>;
  plainText: string;
  raw: string;
  fetchedAtIso: string;
};

export type DownloadPhase = 'queued' | 'downloading' | 'verifying' | 'failed';

export type DownloadState = {
  phase: DownloadPhase;
  track: Track;
  error?: string;
  startedAtIso: string;
  finishedAtIso?: string;
  bytesReceived?: number;
  totalBytes?: number;
  progress?: number;
};

type DownloadStoreState = {
  items: Record<string, DownloadedTrackInfo>;
  downloadingKeys: Record<string, boolean>;
  downloadStates: Record<string, DownloadState>;
  cancelledKeys: Record<string, boolean>;
  batchCancelRequested: boolean;
  isBatchDownloading: boolean;
  batchProgress: {
    completed: number;
    total: number;
    failed: number;
  } | null;
  loadFromDisk: () => Promise<void>;
  reconcileDownloads: () => Promise<void>;
  getPlayableDownload: (
    track: Track,
  ) => Promise<DownloadedTrackInfo | undefined>;
  isDownloaded: (track: Track) => boolean;
  isDownloading: (track: Track) => boolean;
  getDownloadedInfo: (track: Track) => DownloadedTrackInfo | undefined;
  getDownloadState: (track: Track) => DownloadState | undefined;
  downloadTrack: (track: Track, silent?: boolean) => Promise<boolean>;
  downloadTracks: (tracks: Track[]) => Promise<void>;
  retryDownload: (track: Track) => Promise<boolean>;
  cancelDownload: (track: Track) => Promise<void>;
  cancelBatch: () => Promise<void>;
  dismissFailedDownload: (track: Track) => void;
  clearFailedDownloads: () => void;
  removeDownload: (track: Track) => Promise<void>;
  removeDownloadByKey: (key: string) => Promise<void>;
  retryDownloadByKey: (key: string) => Promise<boolean>;
  clearAllDownloads: () => Promise<void>;
};

export const getTrackDownloadKey = (track: Track): string => {
  const rawArtist = (track.artists?.[0]?.name ?? 'unknown')
    .toLowerCase()
    .trim();
  const rawTitle = (track.title ?? 'unknown').toLowerCase().trim();
  const raw = `${rawArtist}__${rawTitle}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  const safeArtist = rawArtist
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const safeTitle = rawTitle
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const slug =
    [safeArtist, safeTitle].filter(Boolean).join('__').slice(0, 48) || 'track';
  return `${slug}_${hex}`;
};

const downloadFilePath = async (fileName: string): Promise<string> =>
  join(await getCachedAppDataDir(), DOWNLOADS_DIR_NAME, fileName);

// A download only counts as offline-capable while its file is on disk, still
// uses the container the index recorded, and, for entries written since
// fileSize was recorded, is exactly the size we finished with. A leftover
// ".part" from a killed process is never complete.
export const verifyDownloadedFile = async (
  entry: Pick<DownloadedTrackInfo, 'fileName' | 'fileSize' | 'container'>,
): Promise<DownloadIntegrity> => {
  if (!entry.fileName || entry.fileName.endsWith('.part')) {
    return 'missing';
  }
  const expectedExtension = entry.container?.trim().toLowerCase();
  if (expectedExtension) {
    const actualExtension = entry.fileName.split('.').pop()?.toLowerCase();
    if (actualExtension !== expectedExtension) {
      // The index and the file on disk disagree about the container. Do not
      // trust (or delete) the file; it is simply not playable offline.
      return 'missing';
    }
  }
  try {
    const info = await stat(await downloadFilePath(entry.fileName));
    const size = info.size ?? 0;
    if (size <= 0) {
      return 'missing';
    }
    if (typeof entry.fileSize === 'number' && size !== entry.fileSize) {
      return 'incomplete';
    }
    return 'ok';
  } catch {
    return 'missing';
  }
};

// Rebuild a queue track from stored metadata so a failed check can still offer
// the same re-download the user originally asked for.
const trackFromDownloadedInfo = (entry: DownloadedTrackInfo): Track => {
  const artist =
    typeof entry.artist === 'string' && entry.artist
      ? entry.artist
      : 'Unknown Artist';
  const title =
    typeof entry.title === 'string' && entry.title
      ? entry.title
      : 'Unknown Track';
  const firstArtist = artist.split(',')[0]?.trim() || artist;
  return {
    title,
    artists: [
      {
        name: firstArtist,
        roles: [],
        source: { provider: 'offline', id: entry.key },
      },
    ],
    durationMs: entry.durationMs,
    artwork: entry.artworkUrl
      ? { items: [{ url: entry.artworkUrl, purpose: 'cover' }] }
      : undefined,
    source: {
      provider: entry.provider || 'offline',
      id: entry.streamId || entry.key,
    },
  };
};

const sanitizeReplayGain = (value: unknown): ReplayGainInfo | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const gain: ReplayGainInfo = {};
  const trackGainDb = finiteNumber(value.trackGainDb);
  const trackPeak = finiteNumber(value.trackPeak);
  const albumGainDb = finiteNumber(value.albumGainDb);
  const albumPeak = finiteNumber(value.albumPeak);
  if (trackGainDb !== undefined) {
    gain.trackGainDb = trackGainDb;
  }
  if (trackPeak !== undefined) {
    gain.trackPeak = trackPeak;
  }
  if (albumGainDb !== undefined) {
    gain.albumGainDb = albumGainDb;
  }
  if (albumPeak !== undefined) {
    gain.albumPeak = albumPeak;
  }
  return Object.keys(gain).length > 0 ? gain : undefined;
};

const sanitizeDownloadedInfo = (
  value: unknown,
  fallbackKey: string,
): DownloadedTrackInfo | null => {
  if (
    !isRecord(value) ||
    typeof value.fileName !== 'string' ||
    !value.fileName
  ) {
    return null;
  }
  const info: DownloadedTrackInfo = {
    key: typeof value.key === 'string' && value.key ? value.key : fallbackKey,
    fileName: value.fileName,
    title:
      typeof value.title === 'string' && value.title
        ? value.title
        : 'Unknown Track',
    artist:
      typeof value.artist === 'string' && value.artist
        ? value.artist
        : 'Unknown Artist',
    downloadedAtIso:
      typeof value.downloadedAtIso === 'string' && value.downloadedAtIso
        ? value.downloadedAtIso
        : new Date(0).toISOString(),
  };
  const durationMs = finiteNumber(value.durationMs);
  if (durationMs !== undefined) {
    info.durationMs = durationMs;
  }
  const fileSize = finiteNumber(value.fileSize);
  if (fileSize !== undefined && fileSize >= 0) {
    info.fileSize = fileSize;
  }
  for (const field of [
    'container',
    'codec',
    'streamId',
    'provider',
    'candidateTitle',
    'artworkUrl',
    'lyricsFileName',
  ] as const) {
    const fieldValue = value[field];
    if (typeof fieldValue === 'string') {
      info[field] = fieldValue;
    }
  }
  const replayGain = sanitizeReplayGain(value.replayGain);
  if (replayGain) {
    info.replayGain = replayGain;
  }
  return info;
};

const sanitizeFailedDownload = (
  value: unknown,
  nowIso: string,
): DownloadState | null => {
  if (!isRecord(value) || value.phase !== 'failed') {
    return null;
  }
  const track = sanitizeTrack(value.track);
  if (!track) {
    return null;
  }
  const state: DownloadState = {
    phase: 'failed',
    track,
    startedAtIso:
      typeof value.startedAtIso === 'string' && value.startedAtIso
        ? value.startedAtIso
        : nowIso,
  };
  if (typeof value.error === 'string') {
    state.error = value.error;
  }
  if (typeof value.finishedAtIso === 'string') {
    state.finishedAtIso = value.finishedAtIso;
  }
  return state;
};

const describeIntegrityFailure = (verdict: DownloadIntegrity): string =>
  verdict === 'incomplete'
    ? 'The offline file is incomplete'
    : 'The offline file is missing';

const removeFileIfPresent = async (fileName: string): Promise<void> => {
  try {
    await remove(`${DOWNLOADS_DIR_NAME}/${fileName}`, {
      baseDir: BaseDirectory.AppData,
    });
  } catch {
    // The file may already be gone; the metadata is what matters here.
  }
};

// The downloads directory also holds imported user files named "local-*".
// Deletion from download metadata must never escape the folder or touch them.
const isManagedDownloadFileName = (fileName: string): boolean => {
  const lower = fileName.toLowerCase();
  return (
    Boolean(fileName) &&
    !fileName.includes('/') &&
    !fileName.includes('\\') &&
    !fileName.includes('..') &&
    !lower.startsWith('local-')
  );
};

const removeManagedDownloadFile = async (fileName: string): Promise<void> => {
  if (!fileName || !isManagedDownloadFileName(fileName)) {
    return;
  }
  try {
    await remove(`${DOWNLOADS_DIR_NAME}/${fileName}`, {
      baseDir: BaseDirectory.AppData,
    });
  } catch {
    // Ignore if file already removed
  }
};

const removeDownloadedFiles = async (
  entry: Pick<DownloadedTrackInfo, 'fileName' | 'lyricsFileName'>,
): Promise<void> => {
  await Promise.all([
    removeManagedDownloadFile(entry.fileName),
    removeManagedDownloadFile(entry.lyricsFileName ?? ''),
  ]);
};

class NotEnoughSpaceError extends Error {
  constructor(
    readonly requiredBytes: number,
    readonly availableBytes: number,
    trackTitle?: string,
  ) {
    super(notEnoughSpaceMessage(requiredBytes, availableBytes, trackTitle));
    this.name = 'NotEnoughSpaceError';
  }
}

const assertDownloadSpace = async (
  requiredBytes: number,
  trackTitle?: string,
): Promise<void> => {
  const availableBytes = await getFreeSpace();
  if (availableBytes === null || availableBytes >= requiredBytes) {
    return;
  }
  throw new NotEnoughSpaceError(requiredBytes, availableBytes, trackTitle);
};

const removeStalePartialFiles = async (
  downloadingKeys: Record<string, boolean>,
): Promise<void> => {
  try {
    const entries = await readDir(DOWNLOADS_DIR_NAME, {
      baseDir: BaseDirectory.AppData,
    });
    for (const entry of entries) {
      const name = entry.name ?? '';
      if (entry.isDirectory || !name.endsWith('.part')) {
        continue;
      }
      // Never touch a partial that belongs to an active download.
      if (downloadingKeys[name.slice(0, -'.part'.length)]) {
        continue;
      }
      await removeFileIfPresent(name);
    }
  } catch {
    // No downloads directory yet on a fresh install.
  }
};

const resolveDownloadCandidates = async (
  track: Track,
): Promise<StreamCandidate[]> => {
  const freshExisting = (track.streamCandidates ?? []).filter(
    (c) => !c.failed && hasFreshStream(c) && c.stream?.protocol !== 'hls',
  );
  if (freshExisting.length > 0) {
    return freshExisting;
  }

  const candidates = await candidatesForTrack({
    ...track,
    streamCandidates: undefined,
  });
  if (!candidates?.length) {
    return [];
  }

  const resolvedList: StreamCandidate[] = [];
  for (const candidate of candidates) {
    if (candidate.failed) {
      continue;
    }
    const resolved = await streamingHost.resolveStreamForCandidate(candidate);
    if (
      resolved &&
      !resolved.failed &&
      resolved.stream?.url &&
      resolved.stream.protocol !== 'hls'
    ) {
      resolvedList.push(resolved);
      if (resolvedList.length >= 4) {
        break;
      }
    }
  }
  return resolvedList;
};

export const fetchAndStoreDownloadedLyrics = async (
  key: string,
  track: Track,
): Promise<string | undefined> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LYRICS_FETCH_TIMEOUT_MS);

  try {
    const lyrics = await fetchMobileLyrics({
      track,
      force: true,
      signal: controller.signal,
    }).catch(() => null);
    if (!lyrics) {
      return undefined;
    }

    const fileName = `${key}.lyrics.json`;
    const payload: DownloadedLyrics = {
      version: DOWNLOADED_LYRICS_VERSION,
      source: lyrics.source,
      synced: lyrics.synced,
      instrumental: lyrics.instrumental,
      lines: lyrics.lines,
      plainText: lyrics.plainText,
      raw: lyrics.raw,
      fetchedAtIso: new Date().toISOString(),
    };
    await writeTextFile(
      `${DOWNLOADS_DIR_NAME}/${fileName}`,
      JSON.stringify(payload),
      { baseDir: BaseDirectory.AppData },
    );
    return fileName;
  } catch (error) {
    Logger.lyrics.warn(
      `Could not save offline lyrics for "${track.title}": ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return undefined;
  } finally {
    clearTimeout(timer);
  }
};

const persistItems = (items: Record<string, DownloadedTrackInfo>) =>
  enqueueStoreWrite(async () => {
    try {
      await store.set('items', items);
      await store.save();
    } catch {
      // Ignore store save errors
    }
  });

const persistFailures = (states: Record<string, DownloadState>) => {
  const failures = Object.fromEntries(
    Object.entries(states).filter(([, state]) => state.phase === 'failed'),
  );
  return enqueueStoreWrite(async () => {
    try {
      await store.set('failures', failures);
      await store.save();
    } catch {
      // Ignore store save errors
    }
  });
};

// Keep the full-file read small enough to avoid OOM on low-end phones.
const REPLAY_GAIN_MAX_FILE_BYTES = 16 * 1024 * 1024;

const readReplayGain = async (
  filePath: string,
): Promise<ReplayGainInfo | undefined> => {
  try {
    const info = await stat(filePath);
    if ((info.size ?? 0) > REPLAY_GAIN_MAX_FILE_BYTES) {
      return undefined;
    }
    const bytes = await readFile(filePath);
    const metadata = await parseBlob(new Blob([bytes]));
    const common = metadata.common;
    const trackGainDb = common.replaygain_track_gain?.dB;
    const albumGainDb = common.replaygain_album_gain?.dB;
    if (trackGainDb == null && albumGainDb == null) {
      return undefined;
    }
    return {
      trackGainDb,
      albumGainDb,
      trackPeak: common.replaygain_track_peak?.ratio,
      albumPeak: common.replaygain_album_peak?.ratio,
    };
  } catch {
    return undefined;
  }
};

export const useDownloadStore = create<DownloadStoreState>((set, get) => ({
  items: {},
  downloadingKeys: {},
  downloadStates: {},
  cancelledKeys: {},
  batchCancelRequested: false,
  isBatchDownloading: false,
  batchProgress: null,

  loadFromDisk: async () => {
    try {
      await storeWriteQueue;
      const savedRaw = await store.get<unknown>('items');
      const migrated: Record<string, DownloadedTrackInfo> = {};
      let changed = false;
      if (isRecord(savedRaw)) {
        for (const [existingKey, rawEntry] of Object.entries(savedRaw)) {
          const entry = sanitizeDownloadedInfo(rawEntry, existingKey);
          if (!entry) {
            changed = true;
            continue;
          }
          if (/^_+_[0-9a-f]{8}$/.test(existingKey)) {
            const firstArtist = entry.artist.split(',')[0]?.trim() || 'unknown';
            const newKey = getTrackDownloadKey({
              title: entry.title,
              artists: [
                {
                  name: firstArtist,
                  roles: [],
                  source: { provider: 'offline', id: existingKey },
                },
              ],
              source: {
                provider: entry.provider || 'offline',
                id: entry.streamId || existingKey,
              },
            });
            migrated[newKey] = {
              ...entry,
              key: newKey,
            };
            changed = true;
          } else {
            migrated[existingKey] = { ...entry, key: existingKey };
          }
        }
      } else if (savedRaw != null) {
        changed = true;
      }
      // Preserve entries committed in memory while a disk refresh was in
      // flight (for example the local-library scanner reloading downloads).
      const mergedItems = { ...migrated, ...get().items };
      if (isRecord(savedRaw)) {
        set({ items: mergedItems });
        if (changed) {
          await persistItems(mergedItems);
        }
      } else if (changed) {
        set({ items: mergedItems });
        await persistItems(mergedItems);
      } else if (Object.keys(get().items).length === 0) {
        set({ items: {} });
      }

      const savedFailures = await store.get<unknown>('failures');
      if (isRecord(savedFailures)) {
        const nowIso = new Date().toISOString();
        const items = get().items;
        const existingStates = get().downloadStates;
        const restored: Record<string, DownloadState> = {};
        for (const [key, rawState] of Object.entries(savedFailures)) {
          if (items[key] || existingStates[key]) {
            continue;
          }
          const state = sanitizeFailedDownload(rawState, nowIso);
          if (state) {
            restored[key] = state;
          }
        }
        if (Object.keys(restored).length > 0) {
          set({
            downloadStates: { ...existingStates, ...restored },
          });
        }
      }
    } catch (error) {
      console.warn('Failed to read downloads; using empty state', error);
    }
  },

  reconcileDownloads: async () => {
    const { items } = get();
    const keys = Object.keys(items);

    if (keys.length > 0) {
      const verdicts = await Promise.all(
        keys.map(async (key) => {
          const entry = items[key];
          const verdict = await verifyDownloadedFile(entry);
          return { key, entry, verdict };
        }),
      );

      // Re-read live state: downloads may have been removed, cleared, or
      // replaced while the filesystem checks were pending.
      const currentItems = get().items;
      const nextItems = { ...currentItems };
      const nextStates = { ...get().downloadStates };
      const invalid: Array<{
        entry: DownloadedTrackInfo;
        verdict: DownloadIntegrity;
      }> = [];

      for (const { key, entry, verdict } of verdicts) {
        if (verdict === 'ok') {
          continue;
        }
        if (currentItems[key] !== entry) {
          continue;
        }
        invalid.push({ entry, verdict });
        delete nextItems[key];
        const existing = nextStates[key];
        if (!existing || existing.phase === 'failed') {
          nextStates[key] = {
            phase: 'failed',
            track: trackFromDownloadedInfo(entry),
            error: describeIntegrityFailure(verdict),
            startedAtIso: entry.downloadedAtIso,
            finishedAtIso: new Date().toISOString(),
          };
        }
      }

      if (invalid.length > 0) {
        set({ items: nextItems, downloadStates: nextStates });
        await persistItems(nextItems);
        await persistFailures(nextStates);
        toast.info(
          invalid.length === 1
            ? `"${invalid[0].entry.title}" is no longer available offline. Download it again from Downloads.`
            : `${invalid.length} offline downloads are no longer available. Download them again from Downloads.`,
        );
        for (const { entry, verdict } of invalid) {
          // A truncated file would otherwise shadow the re-download.
          if (verdict === 'incomplete') {
            await removeFileIfPresent(entry.fileName);
          }
        }
      }
    }

    await removeStalePartialFiles(get().downloadingKeys);
  },

  getPlayableDownload: async (track: Track) => {
    const key = getTrackDownloadKey(track);
    const entry = get().items[key];
    if (!entry) {
      return undefined;
    }

    const verdict = await verifyDownloadedFile(entry);
    const stillCurrent = get().items[key] === entry;
    if (verdict === 'ok') {
      return stillCurrent ? entry : undefined;
    }
    if (!stillCurrent) {
      return undefined;
    }

    const nextItems = { ...get().items };
    delete nextItems[key];
    const nextStates: Record<string, DownloadState> = {
      ...get().downloadStates,
      [key]: {
        phase: 'failed',
        track: trackFromDownloadedInfo(entry),
        error: describeIntegrityFailure(verdict),
        startedAtIso: entry.downloadedAtIso,
        finishedAtIso: new Date().toISOString(),
      },
    };
    set({ items: nextItems, downloadStates: nextStates });
    await persistItems(nextItems);
    await persistFailures(nextStates);
    if (verdict === 'incomplete') {
      await removeFileIfPresent(entry.fileName);
    }
    toast.error(
      `"${entry.title}" could not play from the offline copy. Download it again.`,
      {
        action: {
          label: 'Re-download',
          onClick: () => void get().downloadTrack(track),
        },
      },
    );
    return undefined;
  },

  isDownloaded: (track: Track) => {
    const key = getTrackDownloadKey(track);
    return Boolean(get().items[key]);
  },

  isDownloading: (track: Track) => {
    const key = getTrackDownloadKey(track);
    return Boolean(get().downloadingKeys[key]);
  },

  getDownloadedInfo: (track: Track) => {
    const key = getTrackDownloadKey(track);
    return get().items[key];
  },

  getDownloadState: (track: Track) => {
    const key = getTrackDownloadKey(track);
    return get().downloadStates[key];
  },

  downloadTrack: async (track: Track, silent = false) => {
    const key = getTrackDownloadKey(track);
    if (get().items[key]) {
      if (!silent) {
        toast.info(`Already downloaded: ${track.title}`);
      }
      return true;
    }

    const currentState = get().downloadStates[key];
    if (
      get().downloadingKeys[key] &&
      !(silent && currentState?.phase === 'queued')
    ) {
      return false;
    }
    if (get().cancelledKeys[key]) {
      // A cancelled queued/failed entry left a flag behind. A new explicit
      // download request starts fresh instead of staying blocked forever.
      set((state) => {
        const nextCancelled = { ...state.cancelledKeys };
        delete nextCancelled[key];
        return { cancelledKeys: nextCancelled };
      });
    }

    const runId = startDownloadRun(key);
    const isCancelled = () =>
      !isDownloadRunCurrent(key, runId) ||
      Boolean(get().cancelledKeys[key]) ||
      isBatchCancelActive();
    const throwIfCancelled = () => {
      if (isCancelled()) {
        throw new Error('download cancelled');
      }
    };

    const startedAtIso = new Date().toISOString();
    let activeFileName = '';
    let committed = false;
    set((state) => ({
      downloadingKeys: { ...state.downloadingKeys, [key]: true },
      downloadStates: {
        ...state.downloadStates,
        [key]: {
          phase: 'downloading',
          track,
          startedAtIso,
          bytesReceived: 0,
        },
      },
    }));

    const toastId = silent ? undefined : `dl-${key}`;
    if (!silent) {
      toast.loading(`Downloading "${track.title}"...`, { id: toastId });
    }

    try {
      throwIfCancelled();
      await assertDownloadSpace(
        estimateRequiredDownloadBytes(track.streamCandidates, track.durationMs),
        track.title,
      );
      throwIfCancelled();
      const resolvedCandidates = await resolveDownloadCandidates(track);
      throwIfCancelled();
      if (resolvedCandidates.length === 0) {
        throw new Error('Could not resolve audio stream for track');
      }
      await assertDownloadSpace(
        estimateRequiredDownloadBytes(resolvedCandidates, track.durationMs),
        track.title,
      );
      throwIfCancelled();

      const artistName =
        track.artists?.map((a) => a.name).join(', ') || 'Unknown Artist';
      const baseDir = await getCachedAppDataDir();
      const downloadsDir = await join(baseDir, DOWNLOADS_DIR_NAME);

      let downloadedFrom: StreamCandidate | undefined;
      let fileName = '';
      let ext = 'm4a';
      let lastError: unknown;

      const exportToPublic = Boolean(
        getSetting('core.playback.exportDownloadsToPublicFolder'),
      );

      const is403 = (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        return /403|forbidden|expired|unauthorized/i.test(msg);
      };

      const tryDownloadCandidate = async (candidate: StreamCandidate) => {
        const stream = candidate.stream;
        if (!stream?.url) {
          return false;
        }
        ext = stream.container === 'webm' ? 'webm' : 'm4a';
        fileName = `${key}.${ext}`;
        activeFileName = fileName;
        const niceExportName = `${artistName} - ${track.title}.${ext}`;
        const destFile = await join(downloadsDir, fileName);
        let streamUrl = stream.url;
        if (isLoopbackStreamServerUrl(streamUrl)) {
          try {
            streamUrl = withCurrentStreamServerAuth(
              streamUrl,
              await getStreamServerInfo(),
            );
          } catch {
            // Keep the original loopback URL if the server info is unavailable.
          }
        }
        throwIfCancelled();
        await downloadFile(
          streamUrl,
          exportToPublic ? `${destFile}|${niceExportName}` : destFile,
          key,
        );
        throwIfCancelled();
        if (exportToPublic) {
          try {
            const mimeType = ext === 'webm' ? 'audio/webm' : 'audio/mp4';
            const exportResult =
              window.SonariumAndroid?.exportToPublicDownloads(
                destFile,
                niceExportName,
                mimeType,
              );
            if (
              typeof exportResult === 'string' &&
              exportResult.startsWith('ERROR:')
            ) {
              Logger.playback.warn(
                `Could not export download to public folder: ${exportResult}`,
              );
              if (!silent) {
                toast.warning(
                  'Downloaded offline, but could not copy the file to Downloads.',
                );
              }
            }
          } catch {
            // Public MediaStore export is best-effort; offline playback still works from appDataDir
          }
        }
        downloadedFrom = candidate;
        return true;
      };

      for (const candidate of resolvedCandidates) {
        try {
          if (await tryDownloadCandidate(candidate)) {
            break;
          }
        } catch (err) {
          if (isCancelled()) {
            throw err;
          }
          lastError = err;
          console.error('[downloadStore] Candidate download failed:', err);
          if (is403(err)) {
            // Re-resolve the same candidate with a fresh URL
            try {
              const refreshed = await streamingHost.resolveStreamForCandidate({
                ...candidate,
                stream: undefined,
                lastResolvedAtIso: undefined,
                failed: false,
              });
              if (refreshed?.stream?.url && !refreshed.failed) {
                try {
                  if (await tryDownloadCandidate(refreshed)) {
                    break;
                  }
                } catch (retryErr) {
                  if (isCancelled()) {
                    throw retryErr;
                  }
                  lastError = retryErr;
                }
              }
            } catch (refreshErr) {
              if (isCancelled()) {
                throw refreshErr;
              }
              // ignore refresh failure
            }
          }
        }
      }

      // Last resort: force fresh candidate search and retry once
      if (!downloadedFrom) {
        try {
          const freshCandidates = await resolveDownloadCandidates({
            ...track,
            streamCandidates: undefined,
          });
          for (const candidate of freshCandidates) {
            try {
              if (await tryDownloadCandidate(candidate)) {
                break;
              }
            } catch (err) {
              if (isCancelled()) {
                throw err;
              }
              lastError = err;
            }
          }
        } catch (freshErr) {
          if (isCancelled()) {
            throw freshErr;
          }
          // ignore
        }
      }

      if (!downloadedFrom) {
        throw lastError instanceof Error
          ? lastError
          : new Error(String(lastError ?? 'Could not download audio stream'));
      }

      throwIfCancelled();
      set((state) => ({
        downloadStates: {
          ...state.downloadStates,
          [key]: { ...state.downloadStates[key], phase: 'verifying' },
        },
      }));

      const filePath = await join(downloadsDir, fileName);
      const fileInfo = await stat(filePath);
      if (!fileInfo || (fileInfo.size ?? 0) <= 0) {
        throw new Error('Downloaded file is empty or missing');
      }

      const stream = downloadedFrom.stream;
      const artworkUrl =
        pickArtwork(track.artwork, 'thumbnail', 512)?.url ??
        pickArtwork(track.album?.artwork, 'thumbnail', 512)?.url ??
        downloadedFrom.thumbnail;
      const lyricsFileName = await fetchAndStoreDownloadedLyrics(key, track);
      throwIfCancelled();
      const info: DownloadedTrackInfo = {
        key,
        fileName,
        title: track.title,
        artist: artistName,
        durationMs: stream?.durationMs ?? downloadedFrom.durationMs,
        container: ext,
        codec: stream?.codec,
        streamId: downloadedFrom.id,
        provider: downloadedFrom.source?.provider,
        candidateTitle: downloadedFrom.title,
        artworkUrl,
        lyricsFileName,
        fileSize: fileInfo.size,
        downloadedAtIso: new Date().toISOString(),
      };

      if (isCancelled()) {
        throw new Error('download cancelled');
      }
      const nextItems = { ...get().items, [key]: info };
      committed = true;
      set((state) => {
        const nextDownloading = { ...state.downloadingKeys };
        const nextStates = { ...state.downloadStates };
        delete nextDownloading[key];
        delete nextStates[key];
        return {
          items: nextItems,
          downloadingKeys: nextDownloading,
          downloadStates: nextStates,
        };
      });
      await persistItems(nextItems);
      if (get().items[key] !== info) {
        // Cleared or removed while the metadata write was in flight.
        return false;
      }

      // Tag parsing reads the downloaded file once, after the download finishes,
      // so it never blocks the queue and only pays for files that carry gain.
      void (async () => {
        const replayGain = await readReplayGain(filePath);
        if (!replayGain) {
          return;
        }
        const current = get().items[key];
        if (
          !current ||
          current.fileName !== info.fileName ||
          current.downloadedAtIso !== info.downloadedAtIso
        ) {
          return;
        }
        const updatedItems = {
          ...get().items,
          [key]: { ...current, replayGain },
        };
        set({ items: updatedItems });
        await persistItems(updatedItems);
      })();

      if (!silent) {
        toast.success(`Downloaded "${track.title}"`, { id: toastId });
      }
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (!isDownloadRunCurrent(key, runId)) {
        return false;
      }
      const cancelled =
        Boolean(get().cancelledKeys[key]) || isBatchCancelActive();

      // Remove the file left behind by a cancelled or unverified attempt.
      // Rust removes its .part on cancel, but a rename may have completed
      // before the JS side observed the cancellation.
      if (!committed && activeFileName) {
        await removeFileIfPresent(activeFileName);
      }

      if (cancelled) {
        set((state) => {
          const nextDownloading = { ...state.downloadingKeys };
          const nextStates = { ...state.downloadStates };
          const nextCancelled = { ...state.cancelledKeys };
          const current = state.downloadStates[key];
          // A new batch may already have queued this key again while the old
          // run was unwinding; leave that fresh queued state alone.
          const freshQueued = current?.phase === 'queued';
          if (!freshQueued) {
            delete nextDownloading[key];
            delete nextStates[key];
          }
          delete nextCancelled[key];
          return {
            downloadingKeys: nextDownloading,
            downloadStates: nextStates,
            cancelledKeys: nextCancelled,
          };
        });
        await persistFailures(get().downloadStates);
        return false;
      }

      set((state) => {
        const nextDownloading = { ...state.downloadingKeys };
        delete nextDownloading[key];
        const current = state.downloadStates[key];
        return {
          downloadingKeys: nextDownloading,
          downloadStates: {
            ...state.downloadStates,
            [key]: {
              phase: 'failed',
              track,
              error: msg,
              startedAtIso: current?.startedAtIso ?? new Date().toISOString(),
              finishedAtIso: new Date().toISOString(),
            },
          },
        };
      });
      await persistFailures(get().downloadStates);
      if (!silent) {
        toast.error(
          error instanceof NotEnoughSpaceError
            ? error.message
            : `Failed to download "${track.title}": ${msg}`,
          {
            id: toastId,
          },
        );
      }
      return false;
    } finally {
      finishDownloadRun(key, runId);
    }
  },

  downloadTracks: async (tracks: Track[]) => {
    const pending = tracks.filter((t) => {
      const key = getTrackDownloadKey(t);
      if (get().isDownloaded(t)) {
        return false;
      }
      if (get().downloadingKeys[key]) {
        return false;
      }
      const phase = get().downloadStates[key]?.phase;
      return (
        phase !== 'queued' && phase !== 'downloading' && phase !== 'verifying'
      );
    });
    if (pending.length === 0) {
      toast.info('All songs are already downloaded!');
      return;
    }
    if (get().isBatchDownloading) {
      toast.info('A batch download is already in progress');
      return;
    }

    const requiredBytes = estimateBatchRequiredBytes(pending);
    const availableBytes = await getFreeSpace();
    // A second tap may have started a batch while the free-space check ran.
    if (get().isBatchDownloading) {
      toast.info('A batch download is already in progress');
      return;
    }
    if (availableBytes !== null && availableBytes < requiredBytes) {
      toast.error(notEnoughSpaceMessage(requiredBytes, availableBytes), {
        id: 'batch-download-toast',
      });
      return;
    }

    const total = pending.length;
    let completed = 0;
    let succeeded = 0;
    let failed = 0;
    const toastId = 'batch-download-toast';
    const batchRunId = ++batchRunSeq;
    activeBatchRunId = batchRunId;
    const isCurrentBatch = () => activeBatchRunId === batchRunId;

    const queuedStates = { ...get().downloadStates };
    const queuedDownloading = { ...get().downloadingKeys };
    const queuedCancelled = { ...get().cancelledKeys };
    const startedAtIso = new Date().toISOString();
    for (const track of pending) {
      const key = getTrackDownloadKey(track);
      // Invalidate any lingering cancelled run for this key before the new
      // batch queues it, so the old unwind cannot touch the fresh queued state.
      activeDownloadRuns.delete(key);
      delete queuedCancelled[key];
      queuedStates[key] = { phase: 'queued', track, startedAtIso };
      queuedDownloading[key] = true;
    }

    set({
      isBatchDownloading: true,
      batchCancelRequested: false,
      batchProgress: { completed: 0, total, failed: 0 },
      downloadStates: queuedStates,
      downloadingKeys: queuedDownloading,
      cancelledKeys: queuedCancelled,
    });
    toast.loading(`Downloading songs (0/${total})...`, { id: toastId });

    const queue = [...pending];
    const worker = async () => {
      while (
        queue.length > 0 &&
        isCurrentBatch() &&
        !get().batchCancelRequested
      ) {
        const next = queue.shift();
        if (!next) {
          break;
        }
        const key = getTrackDownloadKey(next);
        if (get().cancelledKeys[key]) {
          if (!isCurrentBatch()) {
            break;
          }
          set((state) => {
            const nextDownloading = { ...state.downloadingKeys };
            const nextStates = { ...state.downloadStates };
            const nextCancelled = { ...state.cancelledKeys };
            delete nextDownloading[key];
            delete nextStates[key];
            delete nextCancelled[key];
            return {
              downloadingKeys: nextDownloading,
              downloadStates: nextStates,
              cancelledKeys: nextCancelled,
            };
          });
          if (get().batchCancelRequested) {
            break;
          }
          completed += 1;
          failed += 1;
          set({ batchProgress: { completed, total, failed } });
          toast.loading(`Downloading (${completed}/${total}): ${next.title}`, {
            id: toastId,
          });
          continue;
        }
        const ok = await get().downloadTrack(next, true);
        if (!isCurrentBatch() || get().batchCancelRequested) {
          break;
        }
        completed += 1;
        if (ok) {
          succeeded += 1;
        } else {
          failed += 1;
        }
        set({ batchProgress: { completed, total, failed } });
        toast.loading(`Downloading (${completed}/${total}): ${next.title}`, {
          id: toastId,
        });
      }
    };

    await Promise.all([worker(), worker()]);

    if (!isCurrentBatch()) {
      return;
    }
    const cancelled = get().batchCancelRequested;
    const batchKeys = pending.map((track) => getTrackDownloadKey(track));
    activeBatchRunId = 0;
    set((state) => {
      const nextCancelled = { ...state.cancelledKeys };
      for (const key of batchKeys) {
        delete nextCancelled[key];
      }
      return {
        isBatchDownloading: false,
        batchProgress: null,
        batchCancelRequested: false,
        cancelledKeys: nextCancelled,
      };
    });
    if (cancelled) {
      return;
    }
    if (succeeded > 0) {
      const exportToPublic = Boolean(
        getSetting('core.playback.exportDownloadsToPublicFolder'),
      );
      const failureNote = failed > 0 ? `, ${failed} failed` : '';
      toast.success(
        exportToPublic
          ? `Downloaded ${succeeded}/${total} songs (saved for offline playback & in Downloads/Sonarium${failureNote})`
          : `Downloaded ${succeeded}/${total} songs for offline playback${failureNote}`,
        { id: toastId },
      );
    } else {
      toast.error(
        `Could not download ${failed} song${failed === 1 ? '' : 's'}`,
        {
          id: toastId,
        },
      );
    }
  },

  retryDownload: async (track: Track) => {
    const key = getTrackDownloadKey(track);
    const nextStates = { ...get().downloadStates };
    const nextCancelled = { ...get().cancelledKeys };
    delete nextStates[key];
    delete nextCancelled[key];
    set({
      downloadStates: nextStates,
      cancelledKeys: nextCancelled,
      batchCancelRequested: false,
    });
    await persistFailures(nextStates);
    return get().downloadTrack(track);
  },

  cancelDownload: async (track: Track) => {
    const key = getTrackDownloadKey(track);
    const state = get().downloadStates[key];
    const downloading = Boolean(get().downloadingKeys[key]);
    if (!state && !downloading) {
      return;
    }
    const active = Boolean(state && state.phase !== 'failed');

    set((current) => {
      const nextDownloading = { ...current.downloadingKeys };
      const nextStates = { ...current.downloadStates };
      const nextCancelled = { ...current.cancelledKeys };
      delete nextDownloading[key];
      delete nextStates[key];
      if (active || downloading) {
        nextCancelled[key] = true;
      }
      return {
        downloadingKeys: nextDownloading,
        downloadStates: nextStates,
        cancelledKeys: nextCancelled,
      };
    });

    if (active || downloading) {
      try {
        await cancelDownloadCommand(key);
      } catch {
        // The command may already have finished.
      }
    }
    await persistFailures(get().downloadStates);
    toast.info(`Cancelled download: "${track.title}"`);
  },

  cancelBatch: async () => {
    const { downloadStates, downloadingKeys, isBatchDownloading } = get();
    const keys = Array.from(
      new Set([
        ...Object.keys(downloadStates),
        ...Object.keys(downloadingKeys),
      ]),
    );
    if (keys.length === 0) {
      return;
    }
    const stopBatch = isBatchDownloading;
    const activeKeys = keys.filter((key) => {
      const phase = downloadStates[key]?.phase;
      return Boolean(downloadingKeys[key]) || (phase && phase !== 'failed');
    });

    set((state) => {
      const nextCancelled = { ...state.cancelledKeys };
      for (const key of keys) {
        const phase = state.downloadStates[key]?.phase;
        if (phase === 'failed') {
          delete nextCancelled[key];
        }
      }
      // Mark every in-flight key too: a newer batch could reset the global
      // batch flag before the old run unwinds.
      for (const key of activeKeys) {
        nextCancelled[key] = true;
      }
      return {
        batchCancelRequested: stopBatch,
        isBatchDownloading: false,
        batchProgress: null,
        cancelledKeys: nextCancelled,
        downloadingKeys: {},
        downloadStates: {},
      };
    });

    await Promise.all(
      keys.map((key) => cancelDownloadCommand(key).catch(() => false)),
    );
    await persistFailures({});
    toast.info('Downloads cancelled');
  },

  removeDownloadByKey: async (key: string) => {
    const item = get().items[key];
    if (item) {
      const nextItems = { ...get().items };
      delete nextItems[key];
      const nextStates = { ...get().downloadStates };
      delete nextStates[key];
      set({ items: nextItems, downloadStates: nextStates });
      await persistItems(nextItems);
      await persistFailures(nextStates);
      await removeDownloadedFiles(item);
      toast.info(`Removed offline download: "${item.title}"`);
      return;
    }

    const failed = get().downloadStates[key];
    if (failed?.phase === 'failed') {
      get().dismissFailedDownload(failed.track);
    }
  },

  retryDownloadByKey: async (key: string) => {
    const failed = get().downloadStates[key];
    if (failed?.phase !== 'failed') {
      return false;
    }
    return get().retryDownload(failed.track);
  },

  dismissFailedDownload: (track: Track) => {
    const key = getTrackDownloadKey(track);
    const current = get().downloadStates[key];
    if (current?.phase !== 'failed') {
      return;
    }
    const nextStates = { ...get().downloadStates };
    delete nextStates[key];
    set({ downloadStates: nextStates });
    void persistFailures(nextStates);
  },

  clearFailedDownloads: () => {
    const nextStates = Object.fromEntries(
      Object.entries(get().downloadStates).filter(
        ([, state]) => state.phase !== 'failed',
      ),
    );
    set({ downloadStates: nextStates });
    void persistFailures(nextStates);
  },

  removeDownload: async (track: Track) => {
    const computedKey = getTrackDownloadKey(track);
    const offlineSourceId =
      track.source?.provider === 'offline' ? track.source.id : undefined;
    const key = get().items[computedKey]
      ? computedKey
      : offlineSourceId && get().items[offlineSourceId]
        ? offlineSourceId
        : computedKey;
    if (!get().items[key]) {
      return;
    }
    await get().removeDownloadByKey(key);
  },

  clearAllDownloads: async () => {
    const state = get();
    const entries = Object.values(state.items);
    const failedCount = Object.values(state.downloadStates).filter(
      (download) => download.phase === 'failed',
    ).length;
    const activeKeys = Array.from(
      new Set([
        ...Object.keys(state.downloadingKeys),
        ...Object.entries(state.downloadStates)
          .filter(([, download]) => download.phase !== 'failed')
          .map(([key]) => key),
      ]),
    );
    if (entries.length === 0 && activeKeys.length === 0 && failedCount === 0) {
      return;
    }
    const stopBatch = state.isBatchDownloading;

    set((current) => {
      const nextCancelled = { ...current.cancelledKeys };
      for (const key of activeKeys) {
        nextCancelled[key] = true;
      }
      return {
        items: {},
        downloadStates: {},
        downloadingKeys: {},
        cancelledKeys: nextCancelled,
        batchCancelRequested: stopBatch,
        batchProgress: stopBatch ? null : current.batchProgress,
        isBatchDownloading: stopBatch ? false : current.isBatchDownloading,
      };
    });
    await persistItems({});
    await persistFailures({});

    if (activeKeys.length > 0) {
      await Promise.all(
        activeKeys.map((key) => cancelDownloadCommand(key).catch(() => false)),
      );
    }

    for (const entry of entries) {
      await removeDownloadedFiles(entry);
    }

    if (entries.length > 0) {
      toast.success(
        `Cleared ${entries.length} offline download${entries.length === 1 ? '' : 's'}`,
      );
    }
  },
}));

let progressListenerReady = false;

const listenForDownloadProgress = () => {
  if (progressListenerReady) {
    return;
  }
  progressListenerReady = true;

  void listen<{
    id: string;
    downloaded: number;
    total: number | null;
  }>('download:progress', (event) => {
    const { id, downloaded, total } = event.payload;
    if (!id) {
      return;
    }

    useDownloadStore.setState((state) => {
      const current = state.downloadStates[id];
      if (!current) {
        return state;
      }

      const totalBytes = total ?? current.totalBytes;
      const progress =
        totalBytes && totalBytes > 0
          ? Math.min(100, Math.round((downloaded / totalBytes) * 100))
          : undefined;

      return {
        downloadStates: {
          ...state.downloadStates,
          [id]: {
            ...current,
            bytesReceived: downloaded,
            totalBytes,
            progress,
          },
        },
      };
    });
  });
};

export const initializeDownloadStore = async (): Promise<void> => {
  listenForDownloadProgress();
  await useDownloadStore.getState().loadFromDisk();
  try {
    await useDownloadStore.getState().reconcileDownloads();
  } catch (error) {
    console.warn('Failed to reconcile downloads; continuing startup', error);
  }
};
