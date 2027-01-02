import { BaseDirectory, readTextFile } from '@tauri-apps/plugin-fs';
import { toast } from 'sonner';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import { type Track } from '@nuclearplayer/model';

import {
  DOWNLOADS_DIR_NAME,
  useDownloadStore,
  type DownloadedLyrics,
} from '../stores/downloadStore';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import { finiteNumber, isRecord } from '../utils/persistedData';
import { haptic, initAndroidMediaBridge } from './androidMediaBridge';
import { pickArtwork } from './artwork';
import {
  fetchMobileLyrics,
  findCurrentLyricIndex,
  type MobileLrcLine,
  type MobileLyricsResult,
} from './mobileLyrics';
import { playbackManager } from './playback';
import { playbackSettings } from './playbackSettings';

export type LrcLine = MobileLrcLine;

export const getActiveLyricLine = (
  syncedLyrics: LrcLine[],
  positionSec: number,
): { current: LrcLine | null; next: LrcLine | null; index: number } => {
  // 250ms lead-in so the highlight lands when the ear hears the line.
  const index = findCurrentLyricIndex(syncedLyrics, positionSec, 250);
  if (index === -1) {
    return { current: null, next: syncedLyrics[0] ?? null, index: -1 };
  }
  return {
    current: syncedLyrics[index] ?? null,
    next: syncedLyrics[index + 1] ?? null,
    index,
  };
};

export type LyricsForQueueItem = {
  matches: boolean;
  syncedLyrics: LrcLine[];
  plainLyrics: string | null;
  loading: boolean;
};

/**
 * Lyrics in the store only belong to the item that requested them. A render
 * that briefly sees the next queue item before its lookup starts must show a
 * loading state instead of the previous track's lines.
 */
export const lyricsForQueueItem = (
  state: Pick<
    MobileEnhancementsState,
    'lyricsTrackItemId' | 'syncedLyrics' | 'plainLyrics' | 'lyricsLoading'
  >,
  itemId: string | undefined,
): LyricsForQueueItem => {
  const matches = Boolean(itemId) && state.lyricsTrackItemId === itemId;
  return {
    matches,
    syncedLyrics: matches ? state.syncedLyrics : [],
    plainLyrics: matches ? state.plainLyrics : null,
    loading: Boolean(itemId) && (state.lyricsLoading || !matches),
  };
};

export type NowPlayingTab = 'player' | 'lyrics' | 'dsp' | 'queue';

export const EQ_FREQUENCIES = [60, 230, 910, 3600, 14000] as const;
export const EQ_LABELS = ['60Hz', '230Hz', '910Hz', '3.6kHz', '14kHz'] as const;

const EQ_MIN_DB = -12;
const EQ_MAX_DB = 12;
const BOOST_MIN_DB = 0;
const BOOST_MAX_DB = 12;
const SPEED_MIN = 0.5;
const SPEED_MAX = 2;
const MAX_REPLAY_GAIN_LINEAR = 4;

export const EQ_PRESETS: Record<
  string,
  [number, number, number, number, number]
> = {
  Flat: [0, 0, 0, 0, 0],
  'Bass Boost': [6, 4, 0, 1, 2],
  Vocal: [-2, 1, 5, 4, 1],
  Acoustic: [2, 1, 2, 3, 2],
  Rock: [5, 3, -1, 3, 5],
  Electronic: [6, 3, 0, 2, 5],
};

export const shuffleRemainingQueue = (): void => {
  const { items, shuffleQueue } = useQueueStore.getState();
  if (items.length <= 1) {
    return;
  }
  shuffleQueue(false);
  toast.info('shuffled upcoming queue');
};

export type MobileEnhancementsState = {
  nowPlayingOpen: boolean;
  nowPlayingTab: NowPlayingTab;
  desktopStreamPickerOpen: boolean;
  // Android shell overlays; not persisted so back/navigation state is fresh
  offlineDrawerOpen: boolean;
  mobileStreamPickerOpen: boolean;
  sleepEndAt: number | null;
  oledBlackMode: boolean;
  smartAutoCacheEnabled: boolean;
  playbackSpeed: number;
  preservePitch: boolean;
  bassBoostDb: number;
  loudnessBoostDb: number;
  eqBands: [number, number, number, number, number];
  dominantColor: string;
  artworkPlayerTheme: boolean;
  lyricsTrackItemId: string | null;
  syncedLyrics: LrcLine[];
  plainLyrics: string | null;
  lyricsLoading: boolean;
  shakeToSkipEnabled: boolean;
  shakeSensitivity: 'low' | 'medium' | 'high';
  floatingLyricsEnabled: boolean;
  crossfadeSeconds: number;
  silenceTrimEnabled: boolean;

  setNowPlayingOpen: (open: boolean) => void;
  setNowPlayingTab: (tab: NowPlayingTab) => void;
  setDesktopStreamPickerOpen: (open: boolean) => void;
  setOfflineDrawerOpen: (open: boolean) => void;
  setMobileStreamPickerOpen: (open: boolean) => void;
  setSleepEndAt: (ts: number | null) => void;
  cycleSleepTimer: () => void;
  setOledBlackMode: (enabled: boolean) => void;
  setArtworkPlayerTheme: (enabled: boolean) => void;
  setSmartAutoCacheEnabled: (enabled: boolean) => void;
  setPlaybackSpeed: (speed: number) => void;
  setPreservePitch: (preserve: boolean) => void;
  setBassBoostDb: (db: number) => void;
  setLoudnessBoostDb: (db: number) => void;
  setEqBand: (index: number, db: number) => void;
  applyEqPreset: (presetName: string) => void;
  resetDsp: () => void;
  setShakeToSkipEnabled: (enabled: boolean) => void;
  setShakeSensitivity: (sens: 'low' | 'medium' | 'high') => void;
  setFloatingLyricsEnabled: (enabled: boolean) => void;
  toggleFloatingLyrics: () => void;
  setCrossfadeSeconds: (sec: number) => void;
  setSilenceTrimEnabled: (enabled: boolean) => void;
};

const clampNumber = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number => {
  const numeric = finiteNumber(value);
  return numeric === undefined
    ? fallback
    : Math.min(max, Math.max(min, numeric));
};

export const mergePersistedMobileEnhancements = (
  persistedState: unknown,
  currentState: MobileEnhancementsState,
): MobileEnhancementsState => {
  if (!isRecord(persistedState)) {
    return currentState;
  }
  const rawEqBands = persistedState.eqBands;
  const eqBands = Array.isArray(rawEqBands)
    ? ([0, 1, 2, 3, 4].map((index) =>
        clampNumber(rawEqBands[index], 0, EQ_MIN_DB, EQ_MAX_DB),
      ) as [number, number, number, number, number])
    : currentState.eqBands;
  return {
    ...currentState,
    oledBlackMode:
      typeof persistedState.oledBlackMode === 'boolean'
        ? persistedState.oledBlackMode
        : currentState.oledBlackMode,
    smartAutoCacheEnabled:
      typeof persistedState.smartAutoCacheEnabled === 'boolean'
        ? persistedState.smartAutoCacheEnabled
        : currentState.smartAutoCacheEnabled,
    playbackSpeed: clampNumber(
      persistedState.playbackSpeed,
      currentState.playbackSpeed,
      SPEED_MIN,
      SPEED_MAX,
    ),
    preservePitch:
      typeof persistedState.preservePitch === 'boolean'
        ? persistedState.preservePitch
        : currentState.preservePitch,
    bassBoostDb: clampNumber(
      persistedState.bassBoostDb,
      currentState.bassBoostDb,
      BOOST_MIN_DB,
      BOOST_MAX_DB,
    ),
    loudnessBoostDb: clampNumber(
      persistedState.loudnessBoostDb,
      currentState.loudnessBoostDb,
      BOOST_MIN_DB,
      BOOST_MAX_DB,
    ),
    eqBands,
    shakeToSkipEnabled:
      typeof persistedState.shakeToSkipEnabled === 'boolean'
        ? persistedState.shakeToSkipEnabled
        : currentState.shakeToSkipEnabled,
    shakeSensitivity:
      persistedState.shakeSensitivity === 'low' ||
      persistedState.shakeSensitivity === 'medium' ||
      persistedState.shakeSensitivity === 'high'
        ? persistedState.shakeSensitivity
        : currentState.shakeSensitivity,
    floatingLyricsEnabled:
      typeof persistedState.floatingLyricsEnabled === 'boolean'
        ? persistedState.floatingLyricsEnabled
        : currentState.floatingLyricsEnabled,
    crossfadeSeconds: clampNumber(
      persistedState.crossfadeSeconds,
      currentState.crossfadeSeconds,
      0,
      60,
    ),
    silenceTrimEnabled:
      typeof persistedState.silenceTrimEnabled === 'boolean'
        ? persistedState.silenceTrimEnabled
        : currentState.silenceTrimEnabled,
  };
};

export const useMobileEnhancementsStore = create<MobileEnhancementsState>()(
  persist(
    (set, get) => ({
      nowPlayingOpen: false,
      nowPlayingTab: 'player',
      desktopStreamPickerOpen: false,
      offlineDrawerOpen: false,
      mobileStreamPickerOpen: false,
      sleepEndAt: null,
      oledBlackMode: false,
      smartAutoCacheEnabled: false,
      playbackSpeed: 1.0,
      preservePitch: true,
      bassBoostDb: 0,
      loudnessBoostDb: 0,
      eqBands: [0, 0, 0, 0, 0],
      dominantColor: '#7c3aed',
      artworkPlayerTheme: false,
      lyricsTrackItemId: null,
      syncedLyrics: [],
      plainLyrics: null,
      lyricsLoading: false,
      shakeToSkipEnabled: false,
      shakeSensitivity: 'medium',
      floatingLyricsEnabled: true,
      crossfadeSeconds: 0,
      silenceTrimEnabled: false,

      setNowPlayingOpen: (nowPlayingOpen) => set({ nowPlayingOpen }),
      setNowPlayingTab: (nowPlayingTab) => set({ nowPlayingTab }),
      setDesktopStreamPickerOpen: (desktopStreamPickerOpen) =>
        set({ desktopStreamPickerOpen }),
      setOfflineDrawerOpen: (offlineDrawerOpen) => set({ offlineDrawerOpen }),
      setMobileStreamPickerOpen: (mobileStreamPickerOpen) =>
        set({ mobileStreamPickerOpen }),
      setSleepEndAt: (sleepEndAt) => set({ sleepEndAt }),
      cycleSleepTimer: () => {
        const presets = [15, 30, 45, 60];
        const currentEnd = get().sleepEndAt;
        if (!currentEnd) {
          const mins = presets[0];
          set({ sleepEndAt: Date.now() + mins * 60_000 });
          toast.info(`sleep timer: ${mins} min`);
          return;
        }
        const rem = Math.ceil((currentEnd - Date.now()) / 60_000);
        const next = presets.find((p) => p > rem + 2);
        if (next) {
          set({ sleepEndAt: Date.now() + next * 60_000 });
          toast.info(`sleep timer: ${next} min`);
        } else {
          set({ sleepEndAt: null });
          toast.info('sleep timer off');
        }
      },
      setOledBlackMode: (oledBlackMode) => set({ oledBlackMode }),
      setArtworkPlayerTheme: (artworkPlayerTheme) => {
        set({ artworkPlayerTheme });
        if (!artworkPlayerTheme) {
          return;
        }
        // The track-change effect only extracts color while the theme is on.
        // Turning it on mid-track needs one lookup for the current item.
        const currentItem = useQueueStore.getState().getCurrentItem();
        if (!currentItem) {
          return;
        }
        const targetItemId = currentItem.id;
        void extractColorFromTrack(currentItem.track).then((dominantColor) => {
          if (useQueueStore.getState().getCurrentItem()?.id === targetItemId) {
            useMobileEnhancementsStore.setState({ dominantColor });
          }
        });
      },
      setSmartAutoCacheEnabled: (smartAutoCacheEnabled) => {
        set({ smartAutoCacheEnabled });
        void useSettingsStore
          .getState()
          .setValue('core.playback.autoDownloadPlayed', smartAutoCacheEnabled);
      },
      setPlaybackSpeed: (playbackSpeed) =>
        set({
          playbackSpeed: clampNumber(playbackSpeed, 1, SPEED_MIN, SPEED_MAX),
        }),
      setPreservePitch: (preservePitch) => set({ preservePitch }),
      setBassBoostDb: (bassBoostDb) =>
        set({
          bassBoostDb: clampNumber(bassBoostDb, 0, BOOST_MIN_DB, BOOST_MAX_DB),
        }),
      setLoudnessBoostDb: (loudnessBoostDb) =>
        set({
          loudnessBoostDb: clampNumber(
            loudnessBoostDb,
            0,
            BOOST_MIN_DB,
            BOOST_MAX_DB,
          ),
        }),
      setEqBand: (index, db) =>
        set((state) => {
          const next = [...state.eqBands] as [
            number,
            number,
            number,
            number,
            number,
          ];
          next[index] = clampNumber(db, 0, EQ_MIN_DB, EQ_MAX_DB);
          return { eqBands: next };
        }),
      applyEqPreset: (presetName) => {
        const preset = EQ_PRESETS[presetName];
        if (preset) {
          set({ eqBands: [...preset] });
        }
      },
      resetDsp: () => {
        set({
          playbackSpeed: 1.0,
          preservePitch: true,
          bassBoostDb: 0,
          loudnessBoostDb: 0,
          eqBands: [0, 0, 0, 0, 0],
        });
        void setPreampDb(0);
      },
      setShakeToSkipEnabled: (shakeToSkipEnabled) =>
        set({ shakeToSkipEnabled }),
      setShakeSensitivity: (shakeSensitivity) => set({ shakeSensitivity }),
      setFloatingLyricsEnabled: (floatingLyricsEnabled) =>
        set({ floatingLyricsEnabled }),
      toggleFloatingLyrics: () =>
        set((state) => ({
          floatingLyricsEnabled: !state.floatingLyricsEnabled,
        })),
      setCrossfadeSeconds: (crossfadeSeconds) => set({ crossfadeSeconds }),
      setSilenceTrimEnabled: (silenceTrimEnabled) =>
        set({ silenceTrimEnabled }),
    }),
    {
      name: 'nuclear-mobile-enhancements',
      version: 2,
      migrate: (persistedState: unknown) => ({
        ...(typeof persistedState === 'object' && persistedState !== null
          ? (persistedState as Record<string, unknown>)
          : {}),
        smartAutoCacheEnabled: false,
      }),
      partialize: (state) => ({
        oledBlackMode: state.oledBlackMode,
        smartAutoCacheEnabled: state.smartAutoCacheEnabled,
        playbackSpeed: state.playbackSpeed,
        preservePitch: state.preservePitch,
        bassBoostDb: state.bassBoostDb,
        loudnessBoostDb: state.loudnessBoostDb,
        eqBands: state.eqBands,
        shakeToSkipEnabled: state.shakeToSkipEnabled,
        shakeSensitivity: state.shakeSensitivity,
        floatingLyricsEnabled: state.floatingLyricsEnabled,
        crossfadeSeconds: state.crossfadeSeconds,
        silenceTrimEnabled: state.silenceTrimEnabled,
      }),
      merge: mergePersistedMobileEnhancements,
    },
  ),
);

const rgbToHex = (r: number, g: number, b: number): string => {
  const clamp = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
};

const hslToHex = (h: number, s: number, l: number): string => {
  const sat = s / 100;
  const light = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) =>
    light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return rgbToHex(255 * f(0), 255 * f(8), 255 * f(4));
};

const extractColorFromTrack = (track: Track): Promise<string> => {
  return new Promise((resolve) => {
    const url =
      pickArtwork(track.artwork, 'thumbnail', 300)?.url ??
      pickArtwork(track.album?.artwork, 'thumbnail', 300)?.url;

    const fallbackFromTitle = () => {
      const str = `${track.artists?.[0]?.name ?? ''}-${track.title}`;
      let hash = 0;
      for (let i = 0; i < str.length; i++) {
        hash = str.charCodeAt(i) + ((hash << 5) - hash);
      }
      const hue = Math.abs(hash) % 360;
      resolve(hslToHex(hue, 72, 48));
    };

    if (!url) {
      fallbackFromTitle();
      return;
    }

    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          fallbackFromTitle();
          return;
        }
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum > 28 && lum < 235) {
            rSum += r;
            gSum += g;
            bSum += b;
            count++;
          }
        }
        if (count > 0) {
          const r = Math.round(rSum / count);
          const g = Math.round(gSum / count);
          const b = Math.round(bSum / count);
          resolve(rgbToHex(r, g, b));
          return;
        }
      } catch {
        // Cross-origin canvas fallback
      }
      fallbackFromTitle();
    };
    img.onerror = () => fallbackFromTitle();
    img.src = url;
  });
};

let lyricsRequestSeq = 0;
let staleLyricsAbort: AbortController | null = null;

export const loadStoredLyricsForTrack = async (
  track: Track,
): Promise<MobileLyricsResult | null> => {
  const downloaded = useDownloadStore.getState().getDownloadedInfo(track);
  if (!downloaded?.lyricsFileName) {
    return null;
  }

  try {
    const text = await readTextFile(
      `${DOWNLOADS_DIR_NAME}/${downloaded.lyricsFileName}`,
      { baseDir: BaseDirectory.AppData },
    );
    const stored = JSON.parse(text) as DownloadedLyrics;
    if (!stored || stored.version !== 1) {
      return null;
    }
    return {
      source: stored.source,
      synced: stored.synced,
      instrumental: stored.instrumental,
      lines: Array.isArray(stored.lines) ? stored.lines : [],
      plainText: stored.plainText ?? '',
      raw: stored.raw ?? '',
    };
  } catch {
    return null;
  }
};

// Exported for the stale-track race test. The lookup itself goes through the
// mobileLyrics engine: Sonarium plugin lyrics first, then LRCLIB, NetEase,
// Kugou and OVH, with the engine's bounded cache and LRCLIB
// cooldown/backoff reused for every caller.
export const fetchLyricsForTrack = async (itemId: string, track: Track) => {
  // A late call for an item that is no longer current must not clear or
  // replace the current track's lyrics or abort its request.
  if (useQueueStore.getState().getCurrentItem()?.id !== itemId) {
    return;
  }

  const reqSeq = ++lyricsRequestSeq;

  // Never let a slow lookup for a previous track land after a new one.
  staleLyricsAbort?.abort();
  const abort = new AbortController();
  staleLyricsAbort = abort;

  // Clear the previous track's lines before awaiting anything.
  useMobileEnhancementsStore.setState({
    lyricsLoading: true,
    lyricsTrackItemId: itemId,
    syncedLyrics: [],
    plainLyrics: null,
  });

  const isStillCurrent = () =>
    reqSeq === lyricsRequestSeq &&
    useQueueStore.getState().getCurrentItem()?.id === itemId;

  try {
    const stored = await loadStoredLyricsForTrack(track);
    const result =
      stored ?? (await fetchMobileLyrics({ track, signal: abort.signal }));
    if (!isStillCurrent()) {
      return;
    }
    useMobileEnhancementsStore.setState({
      lyricsTrackItemId: itemId,
      syncedLyrics: result?.synced ? result.lines : [],
      plainLyrics: result?.plainText || null,
      lyricsLoading: false,
    });
  } catch {
    // Aborted or every provider failed; only touch state for the current track.
    if (!isStillCurrent()) {
      return;
    }
    useMobileEnhancementsStore.setState({
      lyricsTrackItemId: itemId,
      syncedLyrics: [],
      plainLyrics: null,
      lyricsLoading: false,
    });
  } finally {
    if (staleLyricsAbort === abort) {
      staleLyricsAbort = null;
    }
  }
};

// Web Audio DSP Graph attached to active <audio> element
type DspGraph = {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  replayGain: GainNode;
  preampGain: GainNode;
  bassFilter: BiquadFilterNode;
  eqFilters: BiquadFilterNode[];
  loudnessGain: GainNode;
  masterVolumeGain: GainNode;
  limiter: DynamicsCompressorNode;
  analyser: AnalyserNode;
  limiterBypassed: boolean;
  cleanupListeners: () => void;
};

const dspGraphs = new WeakMap<HTMLAudioElement, DspGraph>();
let activeDspAudio: HTMLAudioElement | null = null;
let activeDspGraph: DspGraph | null = null;
let activeAnalyser: AnalyserNode | null = null;
let lastClipAt = 0;
let clipPollTimer: number | null = null;

export const PREAMP_MIN_DB = -12;
export const PREAMP_MAX_DB = 12;
export const PREAMP_SETTING_KEY = 'core.dsp.preampDb';
export const REPLAY_GAIN_SETTING_KEY = 'core.playback.replayGain';
export const BIT_PERFECT_SETTING_KEY = 'core.playback.bitPerfect';

export const getPreampDb = (): number => {
  const value = useSettingsStore.getState().getValue(PREAMP_SETTING_KEY);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(PREAMP_MAX_DB, Math.max(PREAMP_MIN_DB, value));
};

export const isBitPerfectMode = (): boolean =>
  useSettingsStore.getState().getValue(BIT_PERFECT_SETTING_KEY) === true;

/**
 * ReplayGain 2.0 / 1.0 tags are dB values. Peak is linear (0..1). If the
 * requested gain would push the known peak past full scale, clamp it so the
 * limiter is a safety net rather than the thing making the track loud.
 */
export const replayGainLinearFor = (track?: Track): number => {
  if (!track?.replayGain) {
    return 1;
  }
  const mode = useSettingsStore.getState().getValue(REPLAY_GAIN_SETTING_KEY);
  if (mode !== 'track' && mode !== 'album') {
    return 1;
  }
  const gainDb =
    mode === 'album'
      ? (track.replayGain.albumGainDb ?? track.replayGain.trackGainDb)
      : track.replayGain.trackGainDb;
  if (gainDb == null || !Number.isFinite(gainDb)) {
    return 1;
  }
  const peak =
    mode === 'album'
      ? (track.replayGain.albumPeak ?? track.replayGain.trackPeak)
      : track.replayGain.trackPeak;
  const linear = Math.pow(10, gainDb / 20);
  if (!Number.isFinite(linear) || linear <= 0) {
    return 1;
  }
  const clamped = Math.min(linear, MAX_REPLAY_GAIN_LINEAR);
  if (peak != null && Number.isFinite(peak) && peak > 0) {
    return Math.min(clamped, 1 / peak);
  }
  return clamped;
};

// True when the output tap saw a full-scale sample in the last second.
export const wasOutputClipping = (withinMs = 1000): boolean =>
  lastClipAt > 0 && Date.now() - lastClipAt < withinMs;

const isAndroidDevice = () =>
  typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

export const disposeActiveDspGraph = () => {
  if (clipPollTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(clipPollTimer);
    clipPollTimer = null;
  }
  lastClipAt = 0;
  if (!activeDspGraph) {
    activeDspAudio = null;
    activeAnalyser = null;
    return;
  }
  const graph = activeDspGraph;
  const audio = activeDspAudio;
  activeDspGraph = null;
  activeDspAudio = null;
  activeAnalyser = null;
  if (audio) {
    dspGraphs.delete(audio);
  }
  try {
    graph.cleanupListeners();
  } catch {
    // ignore listener cleanup errors
  }
  try {
    graph.source.disconnect();
  } catch {
    // ignore already-disconnected source node
  }
  void graph.ctx.close().catch(() => {});
};

export const syncAudioElementDsp = () => {
  const audio = document.querySelector('audio');
  if (!audio || !audio.isConnected) {
    disposeActiveDspGraph();
    return;
  }
  if (activeDspAudio && activeDspAudio !== audio) {
    disposeActiveDspGraph();
  }

  const {
    playbackSpeed,
    preservePitch,
    bassBoostDb,
    loudnessBoostDb,
    eqBands,
    silenceTrimEnabled,
  } = useMobileEnhancementsStore.getState();

  try {
    const safePlaybackSpeed = clampNumber(
      playbackSpeed,
      1,
      SPEED_MIN,
      SPEED_MAX,
    );
    if (Math.abs(audio.playbackRate - safePlaybackSpeed) > 0.01) {
      audio.playbackRate = safePlaybackSpeed;
    }
    const audioWithPitch = audio as HTMLAudioElement & {
      preservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    if (
      audioWithPitch.preservesPitch !== undefined &&
      audioWithPitch.preservesPitch !== preservePitch
    ) {
      audioWithPitch.preservesPitch = preservePitch;
    }
    if (
      audioWithPitch.webkitPreservesPitch !== undefined &&
      audioWithPitch.webkitPreservesPitch !== preservePitch
    ) {
      audioWithPitch.webkitPreservesPitch = preservePitch;
    }
  } catch {
    // Ignore speed errors
  }

  const bitPerfect = isBitPerfectMode();
  const currentTrack = useQueueStore.getState().getCurrentItem()?.track;
  const replayGainLinear = replayGainLinearFor(currentTrack);
  const clampDb = (value: number, min: number, max: number): number =>
    Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : 0;
  const safeBassBoostDb = clampDb(bassBoostDb, BOOST_MIN_DB, BOOST_MAX_DB);
  const safeLoudnessBoostDb = clampDb(
    loudnessBoostDb,
    BOOST_MIN_DB,
    BOOST_MAX_DB,
  );
  const safeEqBands = eqBands.map((gain) =>
    clampDb(gain, EQ_MIN_DB, EQ_MAX_DB),
  );

  // Only attach Web Audio when an explicit DSP effect is active.
  // Keeping <audio> off Web Audio by default preserves Android's native hardware audio path
  // (instant track starts, full loudness, and zero resampling distortion).
  const needsGraph =
    !bitPerfect &&
    (replayGainLinear !== 1 ||
      safeBassBoostDb > 0 ||
      safeLoudnessBoostDb > 0 ||
      silenceTrimEnabled ||
      getPreampDb() !== 0 ||
      safeEqBands.some((gain) => Math.abs(gain) > 0.1));

  let graph = dspGraphs.get(audio);

  // Bit-perfect / external-EQ mode: keep the element on Android's native
  // hardware path so the DAC or a system equalizer sees the stream untouched.
  // Once a MediaElementSource exists it cannot be detached without silencing
  // the element, so an already-built graph is neutralised instead. A fresh
  // track with no prior DSP stays fully native.
  if (bitPerfect) {
    try {
      audio.playbackRate = 1;
    } catch {
      // ignore
    }
    if (graph) {
      graph.replayGain.gain.value = 1;
      graph.preampGain.gain.value = 1;
      graph.bassFilter.gain.value = 0;
      graph.eqFilters.forEach((filter) => {
        filter.gain.value = 0;
      });
      graph.loudnessGain.gain.value = 1;
      if (!graph.limiterBypassed) {
        try {
          graph.masterVolumeGain.disconnect(graph.limiter);
          graph.masterVolumeGain.connect(graph.analyser);
          graph.limiterBypassed = true;
        } catch {
          // keep the neutralised graph if the bypass rewire is rejected
        }
      }
    }
    return;
  }
  if (!graph && needsGraph) {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      // No sampleRate override: the context must run at the device output
      // rate so the element's audio is never resampled by the graph.
      // 'playback' asks for a deeper output buffer, which absorbs the
      // latency jitter of a Bluetooth link once audio routes through the
      // graph (the default interactive buffer underruns more easily there).
      const ctx = new AudioCtx({ latencyHint: 'playback' });
      const source = ctx.createMediaElementSource(audio);

      const replayGain = ctx.createGain();
      const preampGain = ctx.createGain();

      const bassFilter = ctx.createBiquadFilter();
      bassFilter.type = 'lowshelf';
      bassFilter.frequency.value = 85;

      const eqFilters = EQ_FREQUENCIES.map((freq, idx) => {
        const filter = ctx.createBiquadFilter();
        filter.type =
          idx === 0
            ? 'lowshelf'
            : idx === EQ_FREQUENCIES.length - 1
              ? 'highshelf'
              : 'peaking';
        filter.frequency.value = freq;
        filter.Q.value = 1.0;
        return filter;
      });

      const loudnessGain = ctx.createGain();
      const masterVolumeGain = ctx.createGain();

      // Safety limiter at the tail: it is what makes pushing preamp/EQ safe.
      // threshold -1 dBFS: ceiling just under full scale; knee 0: hard
      // brickwall behaviour; ratio 20: the node's maximum, near-hard
      // limiting; attack 3 ms: fast enough to catch drum transients;
      // release 250 ms: recovers without audible pumping.
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.25;

      // On Android Chromium, HTMLAudioElement.volume already scales pre-WebAudio output;
      // mirroring it again would square volume (v^2) and halve max loudness!
      // Only mirror audio.volume into masterVolumeGain on Desktop (WebKitGTK).
      const syncVol = () => {
        if (isAndroidDevice()) {
          masterVolumeGain.gain.value = 1;
          return;
        }
        const targetVol = audio.muted
          ? 0
          : Math.max(0, Math.min(1, audio.volume));
        masterVolumeGain.gain.setTargetAtTime(targetVol, ctx.currentTime, 0.02);
      };
      syncVol();
      const onAudioPlay = () => {
        if (ctx.state !== 'running') {
          void ctx.resume().catch(() => {});
        }
      };
      audio.addEventListener('volumechange', syncVol);
      audio.addEventListener('play', onAudioPlay);
      audio.addEventListener('playing', onAudioPlay);

      let prevNode: AudioNode = source;
      prevNode.connect(replayGain);
      prevNode = replayGain;
      prevNode.connect(preampGain);
      prevNode = preampGain;
      prevNode.connect(bassFilter);
      prevNode = bassFilter;
      for (const f of eqFilters) {
        prevNode.connect(f);
        prevNode = f;
      }
      prevNode.connect(loudnessGain);
      prevNode = loudnessGain;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;

      prevNode.connect(masterVolumeGain);
      masterVolumeGain.connect(limiter);
      limiter.connect(analyser);
      analyser.connect(ctx.destination);

      // Clip light: poll the post-limiter tap for full-scale samples
      // (>= 0.995). The limiter holds them under 0 dBFS, so a hit means the
      // chain is still being pushed past what it can restore.
      const clipBuf = new Float32Array(analyser.fftSize);
      if (clipPollTimer !== null) {
        window.clearInterval(clipPollTimer);
      }
      clipPollTimer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(clipBuf);
        for (let i = 0; i < clipBuf.length; i++) {
          if (Math.abs(clipBuf[i] ?? 0) >= 0.995) {
            lastClipAt = Date.now();
            break;
          }
        }
      }, 250);

      graph = {
        ctx,
        source,
        replayGain,
        preampGain,
        bassFilter,
        eqFilters,
        loudnessGain,
        masterVolumeGain,
        limiter,
        analyser,
        limiterBypassed: false,
        cleanupListeners: () => {
          audio.removeEventListener('volumechange', syncVol);
          audio.removeEventListener('play', onAudioPlay);
          audio.removeEventListener('playing', onAudioPlay);
        },
      };
      dspGraphs.set(audio, graph);
      activeDspAudio = audio;
      activeDspGraph = graph;
      activeAnalyser = analyser;
      if (ctx.state !== 'running') {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore if element already attached to another AudioContext
    }
  }

  if (graph) {
    if (graph.limiterBypassed) {
      try {
        graph.masterVolumeGain.disconnect(graph.analyser);
        graph.masterVolumeGain.connect(graph.limiter);
        graph.limiterBypassed = false;
      } catch {
        // keep the bypassed path if the limiter rewire is rejected
      }
    }
    activeAnalyser = graph.analyser;
    if (graph.ctx.state !== 'running' && !audio.paused) {
      void graph.ctx.resume().catch(() => {});
    }
    graph.replayGain.gain.value = replayGainLinear;
    graph.bassFilter.gain.value = safeBassBoostDb;
    graph.eqFilters.forEach((filter, idx) => {
      filter.gain.value = safeEqBands[idx] ?? 0;
    });
    const preampLinear = Math.pow(10, getPreampDb() / 20);
    graph.preampGain.gain.value =
      Number.isFinite(preampLinear) && preampLinear > 0 ? preampLinear : 1;
    // Convert dB to linear gain
    const loudnessLinear = Math.pow(10, safeLoudnessBoostDb / 20);
    graph.loudnessGain.gain.value =
      Number.isFinite(loudnessLinear) && loudnessLinear > 0
        ? loudnessLinear
        : 1;
    if (isAndroidDevice()) {
      graph.masterVolumeGain.gain.value = 1;
    } else {
      const targetVol = audio.muted
        ? 0
        : Math.max(0, Math.min(1, audio.volume));
      graph.masterVolumeGain.gain.setTargetAtTime(
        targetVol,
        graph.ctx.currentTime,
        0.02,
      );
    }
  }
};

export const setPreampDb = async (db: number): Promise<void> => {
  const clamped = clampNumber(db, 0, PREAMP_MIN_DB, PREAMP_MAX_DB);
  await useSettingsStore.getState().setValue(PREAMP_SETTING_KEY, clamped);
  syncAudioElementDsp();
};

const syncMediaSessionMetadata = (track: Track) => {
  if (
    typeof navigator === 'undefined' ||
    !('mediaSession' in navigator) ||
    (typeof window !== 'undefined' &&
      typeof window.SonariumAndroid?.updateMediaSession === 'function')
  ) {
    return;
  }
  try {
    const cover =
      pickArtwork(track.artwork, 'thumbnail', 512)?.url ??
      pickArtwork(track.album?.artwork, 'thumbnail', 512)?.url;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artists?.map((a) => a.name).join(', ') || 'Unknown Artist',
      album: track.album?.title || 'Sonarium',
      artwork: cover
        ? [{ src: cover, sizes: '512x512', type: 'image/jpeg' }]
        : [],
    });

    navigator.mediaSession.setActionHandler('play', () =>
      playbackManager.play(),
    );
    navigator.mediaSession.setActionHandler('pause', () =>
      playbackManager.pause(),
    );
    navigator.mediaSession.setActionHandler('previoustrack', () =>
      useQueueStore.getState().goToPrevious(),
    );
    navigator.mediaSession.setActionHandler('nexttrack', () =>
      useQueueStore.getState().goToNext(),
    );
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (details.seekTime !== undefined) {
        useSoundStore.getState().seekTo(details.seekTime);
      }
    });
  } catch {
    // Ignore unsupported mediaSession actions
  }
};

let initialized = false;
export const initMobileEnhancements = () => {
  if (initialized) {
    return;
  }
  initialized = true;

  initAndroidMediaBridge();

  if (typeof window !== 'undefined') {
    const resumeDspOnGesture = () => {
      if (activeDspGraph && activeDspGraph.ctx.state !== 'running') {
        void activeDspGraph.ctx.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', resumeDspOnGesture, {
      passive: true,
      capture: true,
    });
    window.addEventListener('keydown', resumeDspOnGesture, {
      passive: true,
      capture: true,
    });
    window.addEventListener('touchstart', resumeDspOnGesture, {
      passive: true,
      capture: true,
    });
  }

  // Wire native Android Shake-to-Skip callback
  if (typeof window !== 'undefined') {
    window.__NUCLEAR_SHAKE_SKIP__ = () => {
      if (!useMobileEnhancementsStore.getState().shakeToSkipEnabled) {
        return;
      }
      haptic('heavy');
      useQueueStore.getState().goToNext();
      toast.info('shake to skip');
    };
  }

  let lastTrackItemId: string | undefined;
  let trackEffectsTimer: number | null = null;

  const onQueueChanged = () => {
    const currentItem = useQueueStore.getState().getCurrentItem();
    if (!currentItem) {
      if (trackEffectsTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(trackEffectsTimer);
        trackEffectsTimer = null;
      }
      lyricsRequestSeq++;
      staleLyricsAbort?.abort();
      staleLyricsAbort = null;
      lastTrackItemId = undefined;
      useMobileEnhancementsStore.setState({
        lyricsTrackItemId: null,
        syncedLyrics: [],
        plainLyrics: null,
        lyricsLoading: false,
      });
      return;
    }

    if (currentItem.id !== lastTrackItemId) {
      lastTrackItemId = currentItem.id;
      lyricsRequestSeq++;
      staleLyricsAbort?.abort();
      staleLyricsAbort = null;
      // Immediately clear previous track's lyrics so stale data never carries over
      useMobileEnhancementsStore.setState({
        lyricsTrackItemId: currentItem.id,
        syncedLyrics: [],
        plainLyrics: null,
        lyricsLoading: true,
      });
      // ReplayGain is per track, so refresh the graph before the next sample.
      syncAudioElementDsp();

      const targetItemId = currentItem.id;
      const targetTrack = currentItem.track;
      const runTrackEffects = () => {
        if (useQueueStore.getState().getCurrentItem()?.id !== targetItemId) {
          return;
        }
        // Color extraction decodes artwork on a canvas; skip it entirely while
        // the artwork player theme is off (the default).
        if (useMobileEnhancementsStore.getState().artworkPlayerTheme) {
          void extractColorFromTrack(targetTrack).then((dominantColor) => {
            if (
              useQueueStore.getState().getCurrentItem()?.id === targetItemId
            ) {
              useMobileEnhancementsStore.setState({ dominantColor });
            }
          });
        }
        void fetchLyricsForTrack(targetItemId, targetTrack);
        syncMediaSessionMetadata(targetTrack);

        const autoDownloadEnabled = Boolean(
          useSettingsStore
            .getState()
            .getValue('core.playback.autoDownloadPlayed'),
        );
        if (autoDownloadEnabled) {
          void useDownloadStore.getState().downloadTrack(targetTrack, true);
        }
      };

      if (typeof window !== 'undefined') {
        if (trackEffectsTimer !== null) {
          window.clearTimeout(trackEffectsTimer);
        }
        // Short debounce avoids firing requests for Track #0 during clearQueue -> addToQueue -> goToIndex
        trackEffectsTimer = window.setTimeout(() => {
          trackEffectsTimer = null;
          runTrackEffects();
        }, 120);
      } else {
        runTrackEffects();
      }
    }
  };

  useQueueStore.subscribe(onQueueChanged);
  onQueueChanged();

  let lastCrossfadeTrackId = '';
  let crossfadeModifiedVol = false;
  let lastSilenceSkipAt = 0;
  let lastDspStatus = useSoundStore.getState().status;

  useSoundStore.subscribe((soundState) => {
    if (soundState.status !== lastDspStatus) {
      lastDspStatus = soundState.status;
      if (soundState.src?.url) {
        syncAudioElementDsp();
      }
    }

    const { crossfadeSeconds, silenceTrimEnabled } =
      useMobileEnhancementsStore.getState();

    // DJ Auto-Crossfade (scales relative to the user's actual volume setting)
    const audio =
      typeof document !== 'undefined' ? document.querySelector('audio') : null;
    if (audio) {
      const baseVol = Math.max(
        0,
        Math.min(
          1,
          Number(
            useSettingsStore.getState().getValue('core.playback.volume') ?? 1,
          ),
        ),
      );
      if (
        crossfadeSeconds > 0 &&
        playbackSettings.repeatMode !== 'one' &&
        soundState.status === 'playing' &&
        soundState.duration > 20
      ) {
        const remaining = soundState.duration - soundState.seek;
        const curItem = useQueueStore.getState().getCurrentItem();
        const qState = useQueueStore.getState();
        const hasNext = qState.currentIndex < qState.items.length - 1;

        if (hasNext && remaining > 0 && remaining <= crossfadeSeconds) {
          const ratio = Math.max(0.08, remaining / crossfadeSeconds);
          audio.volume = baseVol * ratio;
          crossfadeModifiedVol = true;
          if (
            remaining <= 0.65 &&
            curItem &&
            curItem.id !== lastCrossfadeTrackId
          ) {
            lastCrossfadeTrackId = curItem.id;
            qState.goToNext();
          }
        } else if (soundState.seek < 2.0 && crossfadeModifiedVol) {
          const fadeIn = Math.min(1, Math.max(0.25, soundState.seek / 2.0));
          audio.volume = baseVol * fadeIn;
        } else if (crossfadeModifiedVol) {
          audio.volume = baseVol;
          crossfadeModifiedVol = false;
        }
      } else if (crossfadeModifiedVol) {
        audio.volume = baseVol;
        crossfadeModifiedVol = false;
      }
    }

    // Silence Trimmer (skip dead silent intros/outros on YouTube rips)
    if (
      silenceTrimEnabled &&
      soundState.status === 'playing' &&
      activeAnalyser &&
      soundState.duration > 30
    ) {
      const nowMs = Date.now();
      if (nowMs - lastSilenceSkipAt > 3000) {
        const timeData = new Uint8Array(activeAnalyser.fftSize);
        activeAnalyser.getByteTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const v = (timeData[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const remaining = soundState.duration - soundState.seek;
        if (rms < 0.006 && soundState.seek > 0.6 && soundState.seek < 7) {
          lastSilenceSkipAt = nowMs;
          useSoundStore.getState().seekTo(soundState.seek + 1.5);
        } else if (rms < 0.006 && remaining > 0.8 && remaining < 7) {
          const qState = useQueueStore.getState();
          if (qState.currentIndex < qState.items.length - 1) {
            lastSilenceSkipAt = nowMs;
            qState.goToNext();
          }
        }
      }
    }
  });

  let prevDspSig: string | null = null;
  let prevShakeSig: string | null = null;
  let prevOled: boolean | null = null;

  const syncSideEffects = (
    state: ReturnType<typeof useMobileEnhancementsStore.getState>,
  ) => {
    const dspSig = [
      state.playbackSpeed,
      state.preservePitch,
      state.bassBoostDb,
      state.loudnessBoostDb,
      ...state.eqBands,
      state.silenceTrimEnabled,
      isBitPerfectMode(),
      useSettingsStore.getState().getValue(REPLAY_GAIN_SETTING_KEY),
    ].join('|');
    if (dspSig !== prevDspSig) {
      prevDspSig = dspSig;
      syncAudioElementDsp();
    }

    const shakeSig = `${state.shakeToSkipEnabled}|${state.shakeSensitivity}`;
    if (shakeSig !== prevShakeSig) {
      prevShakeSig = shakeSig;
      try {
        window.SonariumAndroid?.setShakeToSkip?.(
          state.shakeToSkipEnabled,
          state.shakeSensitivity,
        );
      } catch {
        // ignore on desktop
      }
    }

    if (typeof document !== 'undefined' && state.oledBlackMode !== prevOled) {
      prevOled = state.oledBlackMode;
      if (state.oledBlackMode) {
        document.documentElement.setAttribute('data-oled', 'true');
      } else {
        document.documentElement.removeAttribute('data-oled');
      }
    }
  };

  useMobileEnhancementsStore.subscribe(syncSideEffects);
  syncSideEffects(useMobileEnhancementsStore.getState());

  // Core DSP settings live in the settings store, not the enhancements store.
  useSettingsStore.subscribe((state, previous) => {
    if (
      state.values[PREAMP_SETTING_KEY] !==
        previous.values[PREAMP_SETTING_KEY] ||
      state.values[REPLAY_GAIN_SETTING_KEY] !==
        previous.values[REPLAY_GAIN_SETTING_KEY] ||
      state.values[BIT_PERFECT_SETTING_KEY] !==
        previous.values[BIT_PERFECT_SETTING_KEY]
    ) {
      syncAudioElementDsp();
    }
  });

  if (typeof window !== 'undefined') {
    window.setInterval(() => {
      const endAt = useMobileEnhancementsStore.getState().sleepEndAt;
      if (endAt && Date.now() >= endAt) {
        playbackManager.pause();
        useMobileEnhancementsStore.getState().setSleepEndAt(null);
        toast.info('sleep timer finished, playback paused');
      }
    }, 5000);
  }
};
