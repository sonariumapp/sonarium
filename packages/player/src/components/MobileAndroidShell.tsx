import { useLocation, useNavigate } from '@tanstack/react-router';
import { invoke } from '@tauri-apps/api/core';
import { BaseDirectory, writeFile } from '@tauri-apps/plugin-fs';
import {
  AlertCircle,
  BatteryWarning,
  BookOpen,
  Check,
  ChevronDown,
  Disc,
  Download,
  ExternalLink,
  FolderDown,
  FolderSearch,
  Heart,
  Home,
  ListMusic,
  Loader2,
  MicVocal,
  Moon,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';
import { parseBlob } from 'music-metadata';
import { FC, useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useTranslation } from '@nuclearplayer/i18n';
import {
  cleanTitle,
  pickArtwork,
  type RepeatMode,
  type Track,
} from '@nuclearplayer/model';
import { Button, Dialog, MarqueeText } from '@nuclearplayer/ui';

import { useCoreSetting } from '../hooks/useCoreSetting';
import { useCurrentQueueItem } from '../hooks/useCurrentQueueItem';
import { useLocalLibraryScan } from '../hooks/useLocalLibraryScan';
import { useQueue } from '../hooks/useQueue';
import { useTrackActions } from '../hooks/useTrackActions';
import { haptic } from '../services/androidMediaBridge';
import {
  deviceManufacturer,
  dkmaPageUrl,
  hasDontKillMyAppVendor,
  loadDontKillMyAppGuide,
  type DontKillMyAppGuide,
} from '../services/dontKillMyApp';
import {
  getActiveLyricLine,
  shuffleRemainingQueue,
  useMobileEnhancementsStore,
  type LrcLine,
} from '../services/mobileEnhancements';
import { monochromeHost } from '../services/monochromeHost';
import { playbackManager } from '../services/playback';
import { resolveAllProviderCandidates } from '../services/streamingHost';
import { isOfflineBypassed } from '../services/streamResolution/offlineBypass';
import { getTrackDownloadKey, useDownloadStore } from '../stores/downloadStore';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSoundStore } from '../stores/soundStore';
import { ensureDir } from '../utils/path';
import { AudioDspPanel } from './AudioDspPanel';
import { LiveLyricTicker } from './LiveLyricTicker';

const formatSeconds = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) {
    return '0:00';
  }
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const EqualizerBars: FC<{ playing: boolean }> = ({ playing }) => (
  <span className="inline-flex h-3 items-end gap-[2px]" aria-hidden="true">
    {[0, 0.2, 0.4].map((delay, i) => (
      <span
        key={i}
        className="nuclear-eq-bar w-[2.5px] rounded-full bg-current"
        style={{
          height: '100%',
          animationDelay: `${delay}s`,
          animationPlayState: playing ? 'running' : 'paused',
          transform: playing ? undefined : 'scaleY(0.35)',
        }}
      />
    ))}
  </span>
);

// Position-driven UI lives in its own subscribers so the shell itself does not
// re-render on every audio timeupdate (about 4 times per second).

const MiniPlayerProgress: FC = () => {
  const position = useSoundStore((s) => s.seek);
  const duration = useSoundStore((s) => s.duration);
  const progressPercent =
    duration > 0 ? Math.min(100, (position / duration) * 100) : 0;
  return (
    <div className="bg-foreground/10 absolute top-0 right-0 left-0 h-[2px]">
      <div
        className="bg-primary h-full transition-[width] duration-150"
        style={{ width: `${progressPercent}%` }}
      />
    </div>
  );
};

const SKIP_SECONDS = 10;

const NowPlayingSeekBar: FC<{ trackId?: string }> = ({ trackId }) => {
  const { t } = useTranslation('mobile');
  const position = useSoundStore((s) => s.seek);
  const duration = useSoundStore((s) => s.duration);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const pendingScrubRef = useRef<number | null>(null);

  const commitSeekScrub = useCallback(() => {
    const target = pendingScrubRef.current;
    if (target === null) {
      return;
    }
    pendingScrubRef.current = null;
    setScrubTime(null);
    useSoundStore.getState().seekTo(target);
  }, []);

  useEffect(() => {
    pendingScrubRef.current = null;
    setScrubTime(null);
  }, [trackId]);

  // Position is read from the store at press time because the subscribed value
  // can lag one render behind during playback. seekTo already clamps to
  // [0, duration].
  const handleSeekSkip = (deltaSeconds: number) => {
    haptic('light');
    const { seek: pos } = useSoundStore.getState();
    useSoundStore.getState().seekTo(pos + deltaSeconds);
  };

  return (
    // Seek Slider with 10s skip buttons flanking it. They sit next to the
    // timeline they act on so their purpose reads without labels, and the
    // transport row below stays five buttons: a seventh 44px target cannot
    // fit a 360px phone. 10s is the standard seek-skip step in music apps.
    // The after: pseudo widens each 36px button to a 48px touch field, the
    // same hit-area pattern as the transport row (R-03).
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <button
          className="relative flex size-9 shrink-0 items-center justify-center rounded-full text-current/80 transition after:absolute after:-inset-1.5 after:rounded-full after:content-[''] active:scale-90 active:bg-white/10"
          onClick={() => handleSeekSkip(-SKIP_SECONDS)}
          aria-label={t('common.skipBack', { seconds: SKIP_SECONDS })}
        >
          <span className="relative">
            <RotateCcw size={21} />
            <span className="absolute inset-0 flex items-center justify-center text-[8px] leading-none font-bold">
              {SKIP_SECONDS}
            </span>
          </span>
        </button>
        <input
          type="range"
          min={0}
          max={duration > 0 ? duration : 100}
          step={0.5}
          value={scrubTime ?? position}
          onChange={(e) => {
            const val = Number(e.target.value);
            pendingScrubRef.current = val;
            setScrubTime(val);
          }}
          onPointerUp={commitSeekScrub}
          onPointerCancel={commitSeekScrub}
          onMouseUp={commitSeekScrub}
          onTouchEnd={commitSeekScrub}
          onTouchCancel={commitSeekScrub}
          onKeyUp={commitSeekScrub}
          onBlur={commitSeekScrub}
          // The after: pseudo widens the touch field of this 4px track to
          // ~28px vertically; same hit-area pattern as the transport buttons,
          // which keeps the thin look while meeting a usable touch target
          // (R-03). The track, fill and thumb come from .seek-slider in
          // global.css; the component feeds the played percentage inline.
          className="seek-slider relative min-w-0 flex-1 cursor-pointer after:absolute after:inset-x-0 after:-inset-y-3 after:content-['']"
          style={
            {
              '--seek-progress': `${
                duration > 0 ? (position / duration) * 100 : 0
              }%`,
            } as React.CSSProperties
          }
        />
        <button
          className="relative flex size-9 shrink-0 items-center justify-center rounded-full text-current/80 transition after:absolute after:-inset-1.5 after:rounded-full after:content-[''] active:scale-90 active:bg-white/10"
          onClick={() => handleSeekSkip(SKIP_SECONDS)}
          aria-label={t('common.skipForward', { seconds: SKIP_SECONDS })}
        >
          <span className="relative">
            <RotateCw size={21} />
            <span className="absolute inset-0 flex items-center justify-center text-[8px] leading-none font-bold">
              {SKIP_SECONDS}
            </span>
          </span>
        </button>
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-current/60 tabular-nums">
        <span>{formatSeconds(scrubTime ?? position)}</span>
        <span>{formatSeconds(duration)}</span>
      </div>
    </div>
  );
};

const SyncedLyricsList: FC<{ lines: LrcLine[] }> = ({ lines }) => {
  // Subscribe to the derived active index rather than the raw playhead so the
  // line list only re-renders when the highlighted line actually changes.
  const activeLyricIndex = useSoundStore(
    (s) => getActiveLyricLine(lines, s.seek).index,
  );
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);

  // Modal lyrics are only mounted while the sheet and the lyrics tab are open,
  // so scrolling here matches the old shell-level guard without subscribing
  // the shell to playback position.
  useEffect(() => {
    if (activeLyricIndex >= 0) {
      activeLyricRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [activeLyricIndex]);

  return (
    <div className="space-y-5 py-10 pb-24">
      {lines.map((line, idx) => {
        const isActive = idx === activeLyricIndex;
        const isPast = idx < activeLyricIndex;
        return (
          <button
            key={`${line.timeSec}-${idx}`}
            ref={isActive ? activeLyricRef : undefined}
            onClick={() => {
              haptic('light');
              useSoundStore.getState().seekTo(line.timeSec);
              playbackManager.play();
            }}
            className={`flex min-h-[44px] w-full items-center px-2 text-left transition-all duration-300 ${
              isActive
                ? 'text-foreground text-[1.65rem] leading-snug font-extrabold opacity-100'
                : isPast
                  ? 'text-muted-foreground text-xl leading-snug font-semibold opacity-40'
                  : 'text-muted-foreground text-xl leading-snug font-semibold opacity-70 hover:opacity-100'
            }`}
          >
            {line.text}
          </button>
        );
      })}
    </div>
  );
};

const SOURCE_LABELS: Record<string, string> = {
  monochrome: 'Monochrome',
  'soundcloud-stream': 'SoundCloud',
  youtube: 'YouTube',
};

const sourceLabel = (
  provider: string | undefined,
  labels: { local: string; offline: string },
): string | undefined => {
  if (!provider) {
    return undefined;
  }
  const normalized = provider
    .replace(/^nuclear:/, '')
    .replace(/^sonarium-/, '');
  if (normalized === 'local') {
    return labels.local;
  }
  if (normalized === 'offline' || provider === 'offline') {
    return labels.offline;
  }
  return SOURCE_LABELS[provider] ?? SOURCE_LABELS[normalized] ?? normalized;
};

const isValidBackupTrack = (candidate: unknown): candidate is Track => {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }
  const track = candidate as Partial<Track>;
  return (
    typeof track.title === 'string' &&
    Array.isArray(track.artists) &&
    Boolean(track.source && typeof track.source === 'object')
  );
};

const backupTracksFromList = (value: unknown): Track[] | null => {
  if (!Array.isArray(value)) {
    return null;
  }
  return value
    .map((item) => {
      if (item && typeof item === 'object' && 'track' in item) {
        return (item as { track?: unknown }).track;
      }
      return item;
    })
    .filter(isValidBackupTrack);
};

export const MobileAndroidShell: FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const currentItem = useCurrentQueueItem();
  const { items: queueItems, currentIndex } = useQueue();
  const goToNext = useQueueStore((s) => s.goToNext);
  const goToPrevious = useQueueStore((s) => s.goToPrevious);
  const goToId = useQueueStore((s) => s.goToId);
  const clearQueue = useQueueStore((s) => s.clearQueue);

  const status = useSoundStore((s) => s.status);
  const isPlaying = status === 'playing';
  const { t } = useTranslation('mobile');
  const { t: tStreaming } = useTranslation('streaming');
  const isResolving = currentItem?.status === 'loading';
  const playbackError =
    currentItem?.status === 'error' && currentItem.error
      ? tStreaming(currentItem.error.replace(/^streaming:/, '') as never)
      : undefined;

  // The native Cloudflare challenge dialog is a separate WebView, so push the
  // active theme's colors to it whenever the app theme changes.
  useEffect(() => {
    const push = () => {
      const style = getComputedStyle(document.documentElement);
      const read = (name: string, fallback: string) =>
        style.getPropertyValue(name).trim() || fallback;
      void monochromeHost
        .setChallengeTheme({
          background: read('--popover', read('--card', '#1d1b1e')),
          foreground: read('--popover-foreground', '#f2f2f2'),
          muted: read('--muted-foreground', '#b7b7bf'),
          border: read('--border', '#3a3a42'),
          buttonBackground: read('--muted', 'transparent'),
          buttonForeground: read('--foreground', '#f2f2f2'),
        })
        .catch(() => {});
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(push, 150);
    };
    push();
    const observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    });
    observer.observe(document.head, { childList: true, subtree: true });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  const [shuffleEnabled, setShuffleEnabled] =
    useCoreSetting<boolean>('playback.shuffle');
  const [repeatMode, setRepeatMode] =
    useCoreSetting<RepeatMode>('playback.repeat');

  const trackActions = useTrackActions();
  const downloadedItems = useDownloadStore((s) => s.items);
  const downloadingKeys = useDownloadStore((s) => s.downloadingKeys);
  const downloadStates = useDownloadStore((s) => s.downloadStates);
  const batchProgress = useDownloadStore((s) => s.batchProgress);
  const downloadTrack = useDownloadStore((s) => s.downloadTrack);
  const downloadTracks = useDownloadStore((s) => s.downloadTracks);
  const retryDownload = useDownloadStore((s) => s.retryDownload);
  const cancelBatch = useDownloadStore((s) => s.cancelBatch);
  const dismissFailedDownload = useDownloadStore(
    (s) => s.dismissFailedDownload,
  );
  const removeDownload = useDownloadStore((s) => s.removeDownload);
  const clearAllDownloads = useDownloadStore((s) => s.clearAllDownloads);

  const activeDownloads = Object.values(downloadStates).filter(
    (state) => state.phase !== 'failed',
  );
  const failedDownloads = Object.values(downloadStates).filter(
    (state) => state.phase === 'failed',
  );
  const activePhase = activeDownloads.some(
    (state) => state.phase === 'verifying',
  )
    ? t('downloads.phaseVerifying')
    : t('downloads.phaseDownloading');
  const activeProgress = activeDownloads.find(
    (state) => state.progress != null,
  )?.progress;

  const {
    nowPlayingOpen,
    nowPlayingTab,
    sleepEndAt,
    oledBlackMode,
    playbackSpeed,
    syncedLyrics,
    plainLyrics,
    lyricsLoading,
    artworkPlayerTheme,
    dominantColor,
    setNowPlayingOpen,
    setArtworkPlayerTheme,
    setNowPlayingTab,
    cycleSleepTimer,
  } = useMobileEnhancementsStore();

  const offlineDrawerOpen = useMobileEnhancementsStore(
    (s) => s.offlineDrawerOpen,
  );
  const [batteryExempt, setBatteryExempt] = useState<boolean | null>(null);
  const [dkmaOpen, setDkmaOpen] = useState(false);
  const [dkmaLoading, setDkmaLoading] = useState(false);
  const [dkmaGuide, setDkmaGuide] = useState<DontKillMyAppGuide | null>(null);
  const [dkmaError, setDkmaError] = useState<string | null>(null);
  const [dkmaVendor] = useState(() => deviceManufacturer());
  const hasDkmaVendor = hasDontKillMyAppVendor(dkmaVendor);
  const dkmaVendorLabel =
    dkmaVendor.charAt(0).toUpperCase() + dkmaVendor.slice(1);
  const [clearDownloadsOpen, setClearDownloadsOpen] = useState(false);
  const setOfflineDrawerOpen = useMobileEnhancementsStore(
    (s) => s.setOfflineDrawerOpen,
  );
  const streamPickerOpen = useMobileEnhancementsStore(
    (s) => s.mobileStreamPickerOpen,
  );
  const setStreamPickerOpen = useMobileEnhancementsStore(
    (s) => s.setMobileStreamPickerOpen,
  );
  // The exemption changes while the app is in the background (the user grants
  // it in system settings). Re-read it when the drawer opens or the app comes
  // back, otherwise the "Fix background playback" row stays stale and looks
  // like a dead button.
  useEffect(() => {
    const refresh = () => {
      try {
        const value =
          window.SonariumAndroid?.isIgnoringBatteryOptimizations?.();
        setBatteryExempt(typeof value === 'boolean' ? value : true);
      } catch {
        setBatteryExempt(true);
      }
    };
    if (offlineDrawerOpen) {
      refresh();
    }
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [offlineDrawerOpen]);
  const [searchingAllStreams, setSearchingAllStreams] = useState(false);
  const [heartBurstKey, setHeartBurstKey] = useState(0);
  const [sleepRemainingMin, setSleepRemainingMin] = useState<number | null>(
    null,
  );
  const localAudioInputRef = useRef<HTMLInputElement | null>(null);
  const { scan: scanLocalLibrary, isScanning: isScanningLibrary } =
    useLocalLibraryScan();
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const lastArtTapRef = useRef<number>(0);
  const autoSearchedStreamItemRef = useRef<string | null>(null);
  const permissionsPromptShownRef = useRef(false);

  useEffect(() => {
    if (permissionsPromptShownRef.current) {
      return;
    }
    permissionsPromptShownRef.current = true;
    const key = 'nuclear.mobile.permissionsPrompted.v1';
    let alreadyPrompted: boolean;
    try {
      alreadyPrompted = localStorage.getItem(key) === '1';
    } catch {
      alreadyPrompted = false;
    }
    if (alreadyPrompted) {
      return;
    }
    const android = window.SonariumAndroid;
    if (!android) {
      return;
    }
    const markPrompted = () => {
      try {
        localStorage.setItem(key, '1');
      } catch {
        // Storage unavailable; the drawer row still offers the battery fix.
      }
    };
    let needsBattery: boolean;
    try {
      needsBattery = Boolean(
        android.isIgnoringBatteryOptimizations &&
        !android.isIgnoringBatteryOptimizations(),
      );
    } catch {
      needsBattery = false;
    }
    if (needsBattery) {
      toast(t('permissions.allowTitle'), {
        description: t('permissions.allowDescription'),
        action: {
          label: t('permissions.allowAction'),
          onClick: () => {
            markPrompted();
            try {
              android.requestIgnoreBatteryOptimizations?.();
            } catch {
              // Native bridge unavailable.
            }
          },
        },
        duration: 12000,
      });
    } else {
      // Only remember the info toast; a missing battery exemption stays
      // unmarked so the next launch still offers the permission action, and
      // the Downloads drawer always re-checks it.
      markPrompted();
      toast(t('permissions.infoTitle'), {
        description: t('permissions.infoDescription'),
        duration: 8000,
      });
    }
  }, [t]);

  useEffect(() => {
    // Android WebView applies the OS font scale (e.g. 1.3x) as text zoom,
    // which shows up in computed font sizes. Probe with a fixed 100px font
    // so the device scale below can compensate instead of compounding.
    const readSystemFontScale = (): number => {
      if (typeof document === 'undefined' || typeof window === 'undefined') {
        return 1;
      }
      try {
        const probe = document.createElement('span');
        probe.style.cssText =
          'position:absolute;visibility:hidden;white-space:pre;font-size:100px;line-height:0;';
        document.body.appendChild(probe);
        const size = parseFloat(window.getComputedStyle(probe).fontSize) || 100;
        probe.remove();
        return size / 100;
      } catch {
        return 1;
      }
    };
    const applyDeviceScale = () => {
      const w = Math.min(window.innerWidth, window.innerHeight);
      const h = Math.max(window.innerWidth, window.innerHeight);
      // Base 390x844 phone = 16px. Scale gently for small phones and tablets.
      const widthScale = Math.max(0.92, Math.min(1.18, w / 390));
      // Cap the combined text growth (device scale x system font scale) at
      // 1.3x so a large system font setting doesn't additionally inflate the
      // layout and overflow the top bar.
      const fontScale = Math.min(Math.max(1, readSystemFontScale()), 1.3);
      const scale = Math.max(0.85, Math.min(widthScale, 1.3 / fontScale));
      document.documentElement.style.fontSize = `${(16 * scale).toFixed(2)}px`;
      document.documentElement.style.setProperty(
        '--app-device-scale',
        String(scale),
      );
      document.documentElement.dataset.deviceClass =
        w >= 700 ? 'tablet' : h < 700 ? 'small-phone' : 'phone';
    };
    applyDeviceScale();
    window.addEventListener('resize', applyDeviceScale);
    window.addEventListener('orientationchange', applyDeviceScale);
    return () => {
      window.removeEventListener('resize', applyDeviceScale);
      window.removeEventListener('orientationchange', applyDeviceScale);
    };
  }, []);

  // Touch gesture state for Mini-Player & Full-Screen Sheet
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const sheetTouchStartRef = useRef<{ x: number; y: number } | null>(null);

  const track = currentItem?.track;
  const activeStreamProvider =
    track?.streamCandidates?.[0]?.source?.provider ?? track?.source?.provider;

  const coverUrl = track
    ? (pickArtwork(track.artwork, 'thumbnail', 512)?.url ??
      pickArtwork(track.album?.artwork, 'thumbnail', 512)?.url)
    : undefined;
  const miniCoverUrl = track
    ? (pickArtwork(track.artwork, 'thumbnail', 64)?.url ??
      pickArtwork(track.album?.artwork, 'thumbnail', 64)?.url ??
      coverUrl)
    : undefined;
  const artistName =
    track?.artists?.map((a) => a.name).join(', ') || 'Unknown Artist';
  const dlKey = track ? getTrackDownloadKey(track) : '';
  const isTrackDownloaded = Boolean(dlKey && downloadedItems[dlKey]);
  const isTrackDownloading = Boolean(dlKey && downloadingKeys[dlKey]);
  const isTrackFavorite = track ? trackActions.isFavorite(track) : false;

  const handleToggleShuffle = () => {
    haptic('light');
    setShuffleEnabled(!shuffleEnabled);
  };

  const handleToggleRepeat = () => {
    haptic('light');
    const modes: RepeatMode[] = ['off', 'all', 'one'];
    const idx = modes.indexOf(repeatMode ?? 'off');
    setRepeatMode(modes[(idx + 1) % modes.length]);
  };

  const handleCycleSleepTimer = () => {
    haptic('light');
    cycleSleepTimer();
  };

  useEffect(() => {
    if (!sleepEndAt) {
      setSleepRemainingMin(null);
      return;
    }
    const tick = () => {
      const leftMs = sleepEndAt - Date.now();
      setSleepRemainingMin(
        leftMs > 0 ? Math.max(1, Math.ceil(leftMs / 60_000)) : null,
      );
    };
    tick();
    const id = window.setInterval(tick, 10_000);
    return () => window.clearInterval(id);
  }, [sleepEndAt]);

  // Copy a picked file into app storage and serve it through the local stream
  // server. Blob URLs die with the WebView, so a restart used to leave local
  // tracks unplayable.
  const persistLocalFile = useCallback(
    async (file: File, suffix = ''): Promise<string | null> => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        const hash = Array.from(new Uint8Array(digest))
          .map((byte) => byte.toString(16).padStart(2, '0'))
          .join('')
          .slice(0, 20);
        const ext = (file.name.match(/\.[^.]+$/)?.[0] ?? '.bin').toLowerCase();
        const fileName = `local-${hash}${suffix}${ext}`;
        await ensureDir('downloads');
        await writeFile(`downloads/${fileName}`, bytes, {
          baseDir: BaseDirectory.AppData,
        });
        const port = await invoke<number>('stream_server_port');
        return `http://127.0.0.1:${port}/local/${encodeURIComponent(fileName)}`;
      } catch {
        return null;
      }
    },
    [],
  );

  // Import local device audio files (.mp3, .flac, .m4a, .wav, .ogg) directly into queue!
  const handleLocalAudioFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) {
      return;
    }
    const localTracks: Track[] = [];
    let failed = 0;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const blobUrl = URL.createObjectURL(file);
        // Fall back to the session-only blob if copying into app storage fails.
        const stableUrl = (await persistLocalFile(file)) ?? blobUrl;
        const baseName = file.name.replace(/\.[^.]+$/, '');
        let title = baseName;
        let artist = 'Local Audio';
        let album: string | undefined;
        let durationMs: number | undefined;
        let artworkUrl: string | undefined;
        let replayGain: Track['replayGain'];
        let audioFormat:
          | {
              bitrate?: number;
              codec?: string;
              container?: string;
              sampleRate?: number;
              numberOfChannels?: number;
            }
          | undefined;

        try {
          const metadata = await parseBlob(file);
          const common = metadata.common;
          audioFormat = metadata.format;
          title = common.title?.trim() || title;
          artist =
            common.artist?.trim() || common.artists?.[0]?.trim() || artist;
          album = common.album?.trim();
          if (metadata.format.duration) {
            durationMs = Math.round(metadata.format.duration * 1000);
          }
          const trackGainDb = common.replaygain_track_gain?.dB;
          const albumGainDb = common.replaygain_album_gain?.dB;
          const trackPeak = common.replaygain_track_peak?.ratio;
          const albumPeak = common.replaygain_album_peak?.ratio;
          if (trackGainDb != null || albumGainDb != null) {
            replayGain = { trackGainDb, albumGainDb, trackPeak, albumPeak };
          }
          const picture = common.picture?.[0];
          if (picture?.data) {
            const picBlob = new Blob([new Uint8Array(picture.data)], {
              type: picture.format || 'image/jpeg',
            });
            const picFile = new File(
              [picBlob],
              `cover.${picture.format?.includes('png') ? 'png' : 'jpg'}`,
              { type: picture.format || 'image/jpeg' },
            );
            artworkUrl =
              (await persistLocalFile(picFile, '-cover')) ??
              URL.createObjectURL(picBlob);
          }
        } catch {
          // Fall back to filename parsing
        }

        if (title === baseName && baseName.includes(' - ')) {
          const [artistPart, titlePart] = baseName.split(' - ', 2);
          artist = artist === 'Local Audio' ? artistPart.trim() : artist;
          title = titlePart.trim() || title;
        }

        localTracks.push({
          title: title.trim(),
          artists: [
            {
              name: artist.trim(),
              roles: [],
              source: { provider: 'local', id: `local-artist-${i}-${artist}` },
            },
          ],
          album: album
            ? {
                title: album,
                source: { provider: 'local', id: `local-album-${album}` },
              }
            : undefined,
          durationMs,
          replayGain,
          localFile: {
            fileUri: stableUrl,
            fileSize: file.size,
            format: audioFormat?.container ?? audioFormat?.codec,
            bitrateKbps: audioFormat?.bitrate
              ? Math.round(audioFormat.bitrate / 1000)
              : undefined,
            sampleRateHz: audioFormat?.sampleRate,
            channels: audioFormat?.numberOfChannels,
          },
          artwork: artworkUrl
            ? {
                items: [{ url: artworkUrl, purpose: 'cover' as const }],
              }
            : undefined,
          source: { provider: 'local', id: stableUrl },
          streamCandidates: [
            {
              id: stableUrl,
              title: title.trim(),
              durationMs,
              failed: false,
              lastResolvedAtIso: new Date(Date.now() + 86400000).toISOString(),
              source: { provider: 'local', id: stableUrl },
              stream: {
                url: stableUrl,
                protocol: stableUrl.startsWith('blob:') ? 'file' : 'http',
                durationMs,
                bitrateKbps: audioFormat?.bitrate
                  ? Math.round(audioFormat.bitrate / 1000)
                  : undefined,
                codec: audioFormat?.codec,
                container: audioFormat?.container,
                mimeType: file.type || undefined,
                contentLengthBytes: file.size,
                source: { provider: 'local', id: stableUrl },
              },
            },
          ],
        });
      } catch {
        failed += 1;
      }
    }
    if (localTracks.length === 0) {
      toast.error(t('local.importFailed'));
      return;
    }
    const before = useQueueStore.getState().items.length;
    useQueueStore.getState().addToQueue(localTracks);
    // addToQueue only appends. Without jumping to the first imported item the
    // player keeps the previous track, so "Play local files" looked like it
    // did nothing (and could retry a dead item instead of the new file).
    const firstImported = useQueueStore.getState().items[before];
    if (firstImported) {
      useQueueStore.getState().goToId(firstImported.id);
    }
    playbackManager.play();
    toast.success(t('local.added', { count: localTracks.length }));
    if (failed > 0) {
      toast.error(t('local.importPartial', { count: failed }));
    }
  };

  const handleScanLocalLibrary = async () => {
    try {
      const result = await scanLocalLibrary();
      if (result.tracks.length === 0) {
        return;
      }
      const queued = new Set(
        useQueueStore
          .getState()
          .items.map((item) => item.track.localFile?.fileUri)
          .filter((uri): uri is string => Boolean(uri)),
      );
      const fresh = result.tracks.filter(
        (track) =>
          !track.localFile?.fileUri || !queued.has(track.localFile.fileUri),
      );
      if (fresh.length === 0) {
        toast.info(t('local.alreadyQueued'));
        return;
      }
      const before = useQueueStore.getState().items.length;
      useQueueStore.getState().addToQueue(fresh);
      const first = useQueueStore.getState().items[before];
      if (first) {
        useQueueStore.getState().goToId(first.id);
      }
      playbackManager.play();
    } catch (error) {
      toast.error(t('local.scanFailed'), {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const handleImportBackup = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    try {
      const text = await file.text();
      const json: unknown = JSON.parse(text);
      if (!json || typeof json !== 'object') {
        throw new Error('invalid backup');
      }
      const record = json as { queue?: unknown; items?: unknown };
      const queueTracks =
        Array.isArray(record.queue) && record.queue.length > 0
          ? backupTracksFromList(record.queue)
          : null;
      if (queueTracks) {
        if (queueTracks.length === 0) {
          throw new Error('invalid backup');
        }
        useQueueStore.getState().addToQueue(queueTracks);
        toast.success(t('backup.importedQueue', { count: queueTracks.length }));
      } else if (Array.isArray(record.items)) {
        const itemTracks = backupTracksFromList(record.items) ?? [];
        if (itemTracks.length === 0 && record.items.length > 0) {
          throw new Error('invalid backup');
        }
        if (itemTracks.length > 0) {
          useQueueStore.getState().addToQueue(itemTracks);
        }
        toast.success(t('backup.importedItems', { count: itemTracks.length }));
      } else {
        toast.info(t('backup.fileRead'));
      }
    } catch {
      toast.error(t('backup.invalidJson'));
    }
  };

  const handleSearchAllStreams = async (silentEmpty = false) => {
    if (!track || !currentItem || searchingAllStreams) {
      return;
    }
    setSearchingAllStreams(true);
    try {
      const all = await resolveAllProviderCandidates(track);
      if (all.length === 0) {
        if (!silentEmpty) {
          toast.info(t('search.noStreams'));
        }
      } else {
        const existing = track.streamCandidates ?? [];
        const seen = new Set(
          existing.map((c) => `${c.source?.provider ?? 'default'}:${c.id}`),
        );
        const extras = all.filter(
          (c) => !seen.has(`${c.source?.provider ?? 'default'}:${c.id}`),
        );
        const combined = [...existing, ...extras];
        useQueueStore.getState().updateItemState(currentItem.id, {
          track: { ...track, streamCandidates: combined },
        });
        if (!silentEmpty) {
          toast.success(t('search.found', { count: combined.length }));
        }
      }
    } catch (error) {
      if (!silentEmpty) {
        toast.error(t('search.failed'), {
          description: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      setSearchingAllStreams(false);
    }
  };

  useEffect(() => {
    if (
      streamPickerOpen &&
      currentItem &&
      track &&
      (track.streamCandidates?.length ?? 0) <= 1 &&
      !searchingAllStreams &&
      autoSearchedStreamItemRef.current !== currentItem.id
    ) {
      autoSearchedStreamItemRef.current = currentItem.id;
      void handleSearchAllStreams(true);
    }
  }, [streamPickerOpen, currentItem?.id]);

  const handleArtTap = () => {
    const now = Date.now();
    if (now - lastArtTapRef.current < 320 && track) {
      lastArtTapRef.current = 0;
      haptic('medium');
      if (!isTrackFavorite) {
        trackActions.toggleFavorite(track);
      }
      setHeartBurstKey((k) => k + 1);
    } else {
      lastArtTapRef.current = now;
    }
  };

  const openDkmaGuide = (): void => {
    setDkmaOpen(true);
    if (dkmaGuide || dkmaLoading) {
      return;
    }
    setDkmaError(null);
    setDkmaLoading(true);
    loadDontKillMyAppGuide(dkmaVendor)
      .then((guide) => setDkmaGuide(guide))
      .catch((error) =>
        setDkmaError(
          error instanceof Error && error.message
            ? error.message
            : t('dkma.error'),
        ),
      )
      .finally(() => setDkmaLoading(false));
  };

  const openExternal = (url: string): void => {
    if (!/^https?:\/\//i.test(url)) {
      return;
    }
    window.SonariumAndroid?.openExternalUrl?.(url);
  };

  return (
    <>
      <input
        ref={localAudioInputRef}
        type="file"
        accept="audio/*,.mp3,.flac,.m4a,.wav,.ogg"
        multiple
        className="hidden"
        onChange={(e) => {
          const input = e.currentTarget;
          const files = input.files;
          input.value = '';
          void handleLocalAudioFiles(files);
        }}
      />
      <input
        ref={backupInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const input = e.currentTarget;
          const file = input.files?.[0];
          input.value = '';
          void handleImportBackup(file);
        }}
      />

      {/* Swipeable Android Mini-Player + Bottom Navigation Bar */}
      <div
        className="border-border z-20 flex w-full max-w-full min-w-0 shrink-0 flex-col overflow-hidden border-t"
        style={{
          backgroundColor: oledBlackMode ? '#000000' : 'var(--muted)',
        }}
      >
        <LiveLyricTicker variant="mobile" />
        {track && (
          <div
            className="relative flex cursor-pointer items-center gap-3 px-4 py-2.5 select-none"
            style={{
              backgroundColor: oledBlackMode ? '#000000' : 'var(--muted)',
            }}
            onTouchStart={(e) => {
              const t = e.touches[0];
              touchStartRef.current = { x: t.clientX, y: t.clientY };
            }}
            onTouchEnd={(e) => {
              if (!touchStartRef.current) {
                return;
              }
              const t = e.changedTouches[0];
              const dx = t.clientX - touchStartRef.current.x;
              const dy = t.clientY - touchStartRef.current.y;
              touchStartRef.current = null;
              if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)) {
                haptic('medium');
                if (dx < 0) {
                  goToNext();
                } else {
                  goToPrevious();
                }
              } else if (dy < -40) {
                haptic('light');
                setNowPlayingOpen(true);
              }
            }}
            onClick={() => {
              haptic('light');
              setNowPlayingOpen(true);
            }}
          >
            {/* Progress line along top of Mini-Player */}
            <MiniPlayerProgress />

            {/* No shadow on the mini cover: invisible at 44px, pure
                decoration, one less composited layer. */}
            <div className="bg-background/60 relative size-11 shrink-0 overflow-hidden rounded-[6px]">
              {miniCoverUrl ? (
                <img
                  src={miniCoverUrl}
                  alt=""
                  decoding="async"
                  className="size-full object-cover"
                />
              ) : (
                <div className="flex size-full items-center justify-center">
                  <Music2 size={18} className="opacity-60" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 py-0.5">
              <button
                className="block w-full min-w-0 text-left"
                onClick={(e) => {
                  e.stopPropagation();
                  const album = track.album;
                  if (
                    album?.source?.provider &&
                    album?.source?.id &&
                    album.source.provider !== 'local'
                  ) {
                    void navigate({
                      to: '/album/$providerId/$albumId',
                      params: {
                        providerId: album.source.provider,
                        albumId: album.source.id,
                      },
                    });
                  } else if (album?.title) {
                    void navigate({
                      to: '/search',
                      search: { q: album.title },
                    });
                  } else {
                    setNowPlayingOpen(true);
                  }
                }}
              >
                <MarqueeText
                  className="min-w-0 text-[13px] leading-tight font-semibold"
                  data-testid="mobile-mini-player-title"
                >
                  {cleanTitle(track.title)}
                </MarqueeText>
              </button>
              <div className="mt-0.5 flex items-center gap-1.5 text-[12px] leading-tight opacity-65">
                <button
                  className="min-w-0 truncate text-left hover:underline"
                  onClick={(e) => {
                    e.stopPropagation();
                    const artistSource = track.artists?.[0]?.source;
                    if (
                      artistSource?.provider &&
                      artistSource?.id &&
                      artistSource.provider !== 'local'
                    ) {
                      void navigate({
                        to: '/artist/$providerId/$artistId',
                        params: {
                          providerId: artistSource.provider,
                          artistId: artistSource.id,
                        },
                      });
                    } else if (artistName) {
                      void navigate({
                        to: '/search',
                        search: { q: artistName },
                      });
                    }
                  }}
                >
                  {artistName}
                </button>
                {isTrackDownloaded && (
                  <span className="shrink-0 text-[10px] font-medium text-emerald-400">
                    • {t('common.offline')}
                  </span>
                )}
              </div>
              {playbackError && (
                <div className="text-destructive truncate text-[10px] font-medium">
                  {playbackError}
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                className="relative flex size-10 items-center justify-center rounded-full transition-transform after:absolute after:-inset-1 after:rounded-full after:content-[''] active:scale-90"
                onClick={(e) => {
                  e.stopPropagation();
                  haptic('medium');
                  playbackManager.toggle();
                }}
                aria-label={t('common.playPause')}
                disabled={isResolving}
              >
                {isResolving ? (
                  <Loader2 size={22} className="animate-spin" />
                ) : isPlaying ? (
                  <Pause size={22} fill="currentColor" strokeWidth={0} />
                ) : (
                  <Play size={22} fill="currentColor" strokeWidth={0} />
                )}
              </button>

              <button
                className="relative flex size-10 items-center justify-center rounded-full opacity-80 transition-transform after:absolute after:-inset-1 after:rounded-full after:content-[''] active:scale-90"
                onClick={(e) => {
                  e.stopPropagation();
                  haptic('medium');
                  goToNext();
                }}
                aria-label={t('common.nextTrack')}
              >
                <SkipForward size={20} fill="currentColor" strokeWidth={0} />
              </button>
            </div>
          </div>
        )}

        {/* Bottom Navigation Bar */}
        <nav className="border-border/30 grid min-h-[56px] grid-cols-4 items-center border-t px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] text-[11px]">
          <button
            className={`flex min-h-[44px] flex-col items-center justify-center gap-1 transition-colors active:scale-95 ${
              location.pathname.startsWith('/dashboard')
                ? 'text-primary'
                : 'text-foreground/60'
            }`}
            onClick={() => {
              haptic('light');
              setNowPlayingOpen(false);
              setOfflineDrawerOpen(false);
              void navigate({ to: '/dashboard' });
            }}
          >
            <Home
              size={22}
              strokeWidth={location.pathname.startsWith('/dashboard') ? 2.4 : 2}
            />
            <span className="text-[11px] leading-none font-medium">
              {t('nav.home')}
            </span>
          </button>

          <button
            className={`flex min-h-[44px] flex-col items-center justify-center gap-1 transition-colors active:scale-95 ${
              location.pathname.startsWith('/playlists') &&
              !nowPlayingOpen &&
              !offlineDrawerOpen
                ? 'text-primary'
                : 'text-foreground/60'
            }`}
            onClick={() => {
              haptic('light');
              setNowPlayingOpen(false);
              setOfflineDrawerOpen(false);
              void navigate({ to: '/playlists' });
            }}
          >
            <ListMusic
              size={22}
              strokeWidth={
                location.pathname.startsWith('/playlists') &&
                !nowPlayingOpen &&
                !offlineDrawerOpen
                  ? 2.4
                  : 2
              }
            />
            <span className="text-[11px] leading-none font-medium">
              {t('nav.playlists')}
            </span>
          </button>

          <button
            className={`flex min-h-[44px] flex-col items-center justify-center gap-1 transition-colors active:scale-95 ${
              offlineDrawerOpen ? 'text-primary' : 'text-foreground/60'
            }`}
            onClick={() => {
              haptic('light');
              setNowPlayingOpen(false);
              setOfflineDrawerOpen(!offlineDrawerOpen);
            }}
          >
            <FolderDown size={22} strokeWidth={offlineDrawerOpen ? 2.4 : 2} />
            <span className="text-[11px] leading-none font-medium">
              {t('nav.downloads')}
            </span>
          </button>

          <button
            className={`flex min-h-[44px] flex-col items-center justify-center gap-1 transition-colors active:scale-95 ${
              nowPlayingOpen && nowPlayingTab === 'dsp'
                ? 'text-primary'
                : 'text-foreground/60'
            }`}
            onClick={() => {
              haptic('light');
              setOfflineDrawerOpen(false);
              setNowPlayingTab('dsp');
              setNowPlayingOpen(true);
            }}
          >
            <Sliders
              size={22}
              strokeWidth={nowPlayingOpen && nowPlayingTab === 'dsp' ? 2.4 : 2}
            />
            <span className="text-[11px] leading-none font-medium">
              {t('nav.eq')}
            </span>
          </button>
        </nav>
      </div>

      {/* Downloads / Offline Drawer */}
      {offlineDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('downloads.title')}
          className="animate-in slide-in-from-bottom-6 fixed inset-0 z-50 flex flex-col overflow-hidden pt-[max(0.5rem,env(safe-area-inset-top))] duration-200"
          style={{
            backgroundColor: oledBlackMode ? '#000000' : 'var(--background)',
            color: 'var(--foreground)',
          }}
        >
          <div className="border-border flex items-center justify-between border-b px-4 py-3">
            <div className="flex items-center gap-2">
              <FolderDown size={19} />
              <span className="text-base font-extrabold">
                {t('downloads.title')}
              </span>
            </div>
            <button
              className="flex min-h-[44px] items-center rounded-md border px-3 text-xs font-bold active:scale-95"
              onClick={() => {
                haptic('light');
                setOfflineDrawerOpen(false);
              }}
            >
              {t('common.close')}
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {batteryExempt === false && (
              <button
                onClick={() => {
                  haptic('medium');
                  window.SonariumAndroid?.requestIgnoreBatteryOptimizations?.();
                }}
                className="border-border surface-muted flex w-full items-center justify-between gap-2 rounded-md border-(length:--border-width) px-3.5 py-2.5 text-left text-xs transition active:scale-95"
              >
                <div>
                  <div className="font-extrabold">
                    {t('downloads.fixBackgroundTitle')}
                  </div>
                  <div className="text-[11px] opacity-85">
                    {t('downloads.fixBackgroundDescription')}
                  </div>
                </div>
                <BatteryWarning
                  size={18}
                  className="text-accent-orange shrink-0"
                />
              </button>
            )}

            {hasDkmaVendor && (
              <button
                onClick={() => {
                  haptic('light');
                  openDkmaGuide();
                }}
                className="border-border surface-muted flex w-full items-center justify-between gap-2 rounded-md border-(length:--border-width) px-3.5 py-2.5 text-left text-xs transition active:scale-95"
              >
                <div>
                  <div className="font-extrabold">
                    {t('downloads.keepAliveVendorTitle', {
                      vendor: dkmaVendorLabel,
                    })}
                  </div>
                  <div className="text-[11px] opacity-85">
                    {t('downloads.keepAliveVendorDescription')}
                  </div>
                </div>
                <BookOpen size={18} className="shrink-0" />
              </button>
            )}

            <div className="grid grid-cols-3 gap-2">
              <button
                className="border-border text-muted-foreground flex min-h-11 items-center justify-center gap-1.5 rounded-md border bg-transparent px-2 text-[11px] font-bold active:scale-95"
                onClick={() => localAudioInputRef.current?.click()}
              >
                <Disc size={15} />
                <span>{t('downloads.localFiles')}</span>
              </button>
              <button
                className="border-border text-muted-foreground flex min-h-11 items-center justify-center gap-1.5 rounded-md border bg-transparent px-2 text-[11px] font-bold active:scale-95"
                onClick={() =>
                  void downloadTracks(queueItems.map((i) => i.track))
                }
              >
                <Download size={15} />
                <span>{t('downloads.queue')}</span>
              </button>
              <button
                className="border-border text-muted-foreground flex min-h-11 items-center justify-center gap-1.5 rounded-md border bg-transparent px-2 text-[11px] font-bold active:scale-95 disabled:opacity-60"
                disabled={isScanningLibrary}
                onClick={() => void handleScanLocalLibrary()}
              >
                {isScanningLibrary ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <FolderSearch size={15} />
                )}
                <span>
                  {isScanningLibrary
                    ? t('downloads.scanning')
                    : t('downloads.scan')}
                </span>
              </button>
            </div>

            {/* Downloaded Songs List */}
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-base font-bold">
                  {t('downloads.downloadedSongs')}{' '}
                  <span className="text-muted-foreground font-mono text-[11px]">
                    {Object.keys(downloadedItems).length}
                  </span>
                </h3>
                {Object.keys(downloadedItems).length > 0 && (
                  <button
                    onClick={() => {
                      haptic('medium');
                      setClearDownloadsOpen(true);
                    }}
                    className="text-accent-red inline-flex min-h-11 shrink-0 items-center gap-1 text-[11px] font-bold active:scale-95"
                  >
                    <Trash2 size={12} /> {t('common.clearAll')}
                  </button>
                )}
              </div>

              {/* Download state is explicit: queued/downloading/verifying are
                  active, failures stay visible with a retry, and completed
                  items live in the downloaded list below. */}
              {activeDownloads.length > 0 && (
                <div className="border-border/60 mb-2 flex items-center gap-2 rounded-lg border px-3 py-2.5 text-[11px] font-semibold">
                  <Loader2 size={13} className="animate-spin" />
                  <div className="min-w-0 flex-1">
                    <div>
                      {activeProgress != null
                        ? t('downloads.phaseWithPercent', {
                            phase: activePhase,
                            percent: activeProgress,
                          })
                        : activePhase}{' '}
                      {batchProgress
                        ? `(${batchProgress.completed}/${batchProgress.total})`
                        : t('downloads.songCount', {
                            count: activeDownloads.length,
                          })}
                      ...
                    </div>
                    <div className="truncate font-normal opacity-60">
                      {activeDownloads
                        .slice(0, 2)
                        .map((state) => cleanTitle(state.track.title))
                        .join(' · ')}
                      {activeDownloads.length > 2
                        ? ` · +${activeDownloads.length - 2}`
                        : ''}
                    </div>
                  </div>
                  <button
                    onClick={() => void cancelBatch()}
                    className="border-border shrink-0 rounded-md border px-2 py-1 text-[10px] font-bold active:scale-95"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              )}

              {failedDownloads.length > 0 && (
                <div className="mb-3 space-y-1.5">
                  <h3 className="text-accent-red text-xs font-bold">
                    {t('downloads.needsAttention', {
                      count: failedDownloads.length,
                    })}
                  </h3>
                  {failedDownloads.map((state) => (
                    <div
                      key={getTrackDownloadKey(state.track)}
                      className="border-border surface-muted flex min-h-[56px] items-center gap-2 rounded-md border-(length:--border-width) px-3 py-2"
                    >
                      <AlertCircle
                        size={16}
                        className="text-accent-red shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-bold">
                          {cleanTitle(state.track.title)}
                        </div>
                        <div className="truncate text-[10px] opacity-60">
                          {state.error ?? t('downloads.downloadFailed')}
                        </div>
                      </div>
                      <button
                        onClick={() => void retryDownload(state.track)}
                        className="border-border inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-md border px-2 text-[10px] font-bold active:scale-95"
                      >
                        <RefreshCw size={12} /> {t('common.retry')}
                      </button>
                      <button
                        onClick={() => dismissFailedDownload(state.track)}
                        aria-label={t('common.dismissFailedDownload')}
                        className="flex size-9 shrink-0 items-center justify-center rounded-full opacity-60 active:scale-90"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {Object.values(downloadedItems).length === 0 ? (
                <div className="border-border flex flex-col items-center gap-2 rounded-xl border border-dashed p-6 text-center">
                  <FolderDown size={28} className="opacity-40" />
                  <div className="text-xs font-bold">
                    {t('downloads.nothingOfflineTitle')}
                  </div>
                  <p className="text-[11px] opacity-70">
                    {t('downloads.nothingOfflineDescription')}
                  </p>
                </div>
              ) : (
                <div className="border-border overflow-hidden rounded-md border-(length:--border-width)">
                  {Object.values(downloadedItems).map((item) => {
                    // The store keys downloads by first artist only, so the
                    // synthetic track must reproduce that (item.artist is the
                    // joined display string) or removeDownload computes a
                    // different key and silently does nothing.
                    const firstArtist =
                      item.artist.split(',')[0]?.trim() || item.artist;
                    const synthTrack: Track = {
                      title: item.title,
                      artists: [
                        {
                          name: firstArtist,
                          roles: [],
                          source: { provider: 'offline', id: item.key },
                        },
                      ],
                      durationMs: item.durationMs,
                      artwork: item.artworkUrl
                        ? {
                            items: [{ url: item.artworkUrl, purpose: 'cover' }],
                          }
                        : undefined,
                      source: { provider: 'offline', id: item.key },
                    };
                    return (
                      <div
                        key={item.key}
                        className="border-border flex min-h-[56px] items-center gap-3 border-b-(length:--border-width) px-3 py-2 last:border-b-0"
                      >
                        <div className="bg-muted flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-md">
                          {item.artworkUrl ? (
                            <img
                              src={item.artworkUrl}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              className="size-full object-cover"
                            />
                          ) : (
                            <Music2 size={18} className="opacity-60" />
                          )}
                        </div>
                        <button
                          className="min-w-0 flex-1 text-left"
                          onClick={() => {
                            haptic('light');
                            useQueueStore.getState().clearQueue();
                            useQueueStore.getState().addToQueue([synthTrack]);
                            playbackManager.play();
                            setOfflineDrawerOpen(false);
                          }}
                        >
                          <div className="truncate text-sm font-semibold">
                            {cleanTitle(item.title)}
                          </div>
                          <div className="text-muted-foreground/75 mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px]">
                            <span className="truncate">{item.artist}</span>
                            {item.container ? (
                              <>
                                <span className="opacity-40">·</span>
                                <span className="shrink-0">
                                  {item.container.toUpperCase()}
                                </span>
                              </>
                            ) : null}
                            {item.durationMs ? (
                              <>
                                <span className="opacity-40">·</span>
                                <span className="shrink-0 font-mono tabular-nums">
                                  {formatSeconds(item.durationMs / 1000)}
                                </span>
                              </>
                            ) : null}
                          </div>
                        </button>
                        <button
                          className="text-accent-red relative flex size-11 shrink-0 items-center justify-center rounded-full after:absolute after:-inset-1 after:rounded-full after:content-[''] active:scale-90"
                          onClick={() => void removeDownload(synthTrack)}
                          aria-label={t('common.removeDownload')}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Now Playing Sheet */}
      {nowPlayingOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('tabs.player')}
          className="animate-in slide-in-from-bottom-6 fixed inset-0 z-50 flex flex-col overflow-hidden pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(3.5rem,env(safe-area-inset-bottom))] duration-200 select-none"
          style={{
            backgroundImage:
              !oledBlackMode && artworkPlayerTheme
                ? `radial-gradient(circle at 50% 18%, ${dominantColor}66 0%, var(--background) 75%)`
                : undefined,
            backgroundColor: oledBlackMode ? '#000000' : 'var(--background)',
            color: oledBlackMode ? '#ffffff' : 'var(--foreground)',
          }}
        >
          {/* Drag Handle + Header */}
          <div
            className="flex flex-col items-center pt-2 pb-1"
            onTouchStart={(e) => {
              const t = e.touches[0];
              sheetTouchStartRef.current = { x: t.clientX, y: t.clientY };
            }}
            onTouchEnd={(e) => {
              if (!sheetTouchStartRef.current) {
                return;
              }
              const dy =
                e.changedTouches[0].clientY - sheetTouchStartRef.current.y;
              sheetTouchStartRef.current = null;
              if (dy > 45) {
                haptic('light');
                setNowPlayingOpen(false);
              }
            }}
          >
            <div className="h-1 w-9 rounded-full bg-current/25" />
          </div>

          <div className="mx-auto flex w-full max-w-[560px] items-center justify-between px-4 pb-3">
            <button
              className="relative flex size-10 items-center justify-center rounded-full text-current/80 transition after:absolute after:-inset-1 after:rounded-full after:content-[''] active:scale-90 active:bg-white/10"
              onClick={() => {
                haptic('light');
                setNowPlayingOpen(false);
              }}
              aria-label={t('common.dismissNowPlaying')}
            >
              <ChevronDown size={24} />
            </button>

            {/* No backdrop blur here: a persistent blur on the always-visible
                header pill is pure decoration (R-10 dose) and a constant GPU
                cost in Android WebView; the darker tint keeps contrast. */}
            {/* Segmented control: the container uses surface-muted (var(--muted)
                + var(--muted-foreground)) instead of the old bg-black/30, which
                turned into a dark slab under light palettes like sonarium-dawn
                and swallowed the near-black labels. flex-1 on the row gives the
                three segments equal, stable widths so the Queue count badge
                never reflows the strip. */}
            <div
              className="surface-muted mx-2 flex min-w-0 flex-1 items-center rounded-full p-1"
              role="tablist"
              aria-label={t('tabs.nowPlayingSections')}
            >
              {(
                [
                  ['player', t('tabs.player')],
                  ['lyrics', t('tabs.lyrics')],
                  ['queue', t('tabs.queue')],
                ] as const
              ).map(([tabKey, label]) => (
                <button
                  key={tabKey}
                  role="tab"
                  aria-selected={nowPlayingTab === tabKey}
                  className={`flex min-h-[44px] flex-1 cursor-pointer items-center justify-center rounded-full text-[13px] font-semibold transition ${
                    nowPlayingTab === tabKey
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : ''
                  }`}
                  onClick={() => {
                    haptic('light');
                    setNowPlayingTab(tabKey);
                  }}
                >
                  {label}
                  {tabKey === 'queue' && queueItems.length > 0 ? (
                    <span className="ml-1 text-[11px] opacity-70">
                      {queueItems.length}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>

            <button
              className={`relative flex h-10 min-w-10 items-center justify-center gap-1 rounded-full px-2 text-[12px] font-medium transition after:absolute after:-inset-1 after:rounded-full after:content-[''] active:scale-90 ${
                sleepRemainingMin
                  ? 'bg-primary/90 text-primary-foreground'
                  : 'text-current/80 active:bg-white/10'
              }`}
              onClick={handleCycleSleepTimer}
              title={t('common.sleepTimer')}
              aria-label={t('common.sleepTimer')}
            >
              <Moon size={18} />
              {sleepRemainingMin ? <span>{sleepRemainingMin}m</span> : null}
            </button>
          </div>

          {/* TAB 1: NOW PLAYING */}
          {nowPlayingTab === 'player' && (
            <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col justify-between overflow-y-auto px-[clamp(16px,5vw,28px)] py-3">
              {/* Album Art (Double-tap to favorite, Swipe left/right to skip, Swipe down to close) */}
              <div
                className="flex flex-col items-center pt-2"
                onTouchStart={(e) => {
                  const t = e.touches[0];
                  sheetTouchStartRef.current = { x: t.clientX, y: t.clientY };
                }}
                onTouchEnd={(e) => {
                  if (!sheetTouchStartRef.current) {
                    return;
                  }
                  const t = e.changedTouches[0];
                  const dx = t.clientX - sheetTouchStartRef.current.x;
                  const dy = t.clientY - sheetTouchStartRef.current.y;
                  sheetTouchStartRef.current = null;
                  if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy)) {
                    haptic('medium');
                    if (dx < 0) {
                      goToNext();
                    } else {
                      goToPrevious();
                    }
                  } else if (dy > 80 && Math.abs(dy) > Math.abs(dx)) {
                    haptic('light');
                    setNowPlayingOpen(false);
                  }
                }}
              >
                <div className="relative w-full max-w-[min(86vw,46vh,440px)] sm:max-w-[min(66vw,46vh,480px)]">
                  <div
                    onClick={handleArtTap}
                    className={`border-border shadow-shadow relative aspect-square w-full overflow-hidden rounded-md border-(length:--border-width) transition-transform duration-300 ${isPlaying ? 'scale-100' : 'scale-[0.97]'}`}
                  >
                    <div className="size-full">
                      {coverUrl ? (
                        <img
                          src={coverUrl}
                          alt=""
                          className="size-full object-cover"
                        />
                      ) : (
                        <div className="bg-muted flex size-full items-center justify-center">
                          <Music2 size={64} className="opacity-40" />
                        </div>
                      )}
                    </div>
                    {heartBurstKey > 0 && (
                      <div
                        key={heartBurstKey}
                        className="nuclear-heart-burst pointer-events-none absolute inset-0 flex items-center justify-center"
                      >
                        <Heart
                          size={76}
                          fill="currentColor"
                          className="text-accent-red drop-shadow-lg"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Title, Artist & Quick Actions */}
              <div className="mt-5 space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <button
                      className="block w-full text-left"
                      onClick={() => {
                        const album = track?.album;
                        if (album?.source?.provider && album?.source?.id) {
                          setNowPlayingOpen(false);
                          void navigate({
                            to: '/album/$providerId/$albumId',
                            params: {
                              providerId: album.source.provider,
                              albumId: album.source.id,
                            },
                          });
                        }
                      }}
                    >
                      <MarqueeText
                        as="h2"
                        className="text-[clamp(20px,5.2vw,26px)] leading-tight font-bold tracking-tight"
                        data-testid="mobile-now-playing-title"
                      >
                        {track?.title ?? t('player.noTrack')}
                      </MarqueeText>
                    </button>
                    <button
                      className="mt-1 block w-full truncate text-left text-[clamp(13px,3.6vw,15px)] text-current/70 hover:underline"
                      onClick={() => {
                        const artistSource = track?.artists?.[0]?.source;
                        if (artistSource?.provider && artistSource?.id) {
                          setNowPlayingOpen(false);
                          void navigate({
                            to: '/artist/$providerId/$artistId',
                            params: {
                              providerId: artistSource.provider,
                              artistId: artistSource.id,
                            },
                          });
                        } else if (artistName) {
                          setNowPlayingOpen(false);
                          void navigate({
                            to: '/search',
                            search: { q: artistName },
                          });
                        }
                      }}
                    >
                      {artistName}
                    </button>
                    {track && currentItem && (
                      <div className="mt-1 flex min-h-6 items-center gap-1.5 text-xs text-current/60">
                        {isTrackDownloaded &&
                        !isOfflineBypassed(currentItem.id) ? (
                          <span>{t('common.offline')}</span>
                        ) : (track.streamCandidates?.length ?? 0) > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              haptic('light');
                              setStreamPickerOpen(true);
                            }}
                            className="relative flex items-center gap-1 after:absolute after:-inset-x-2 after:-inset-y-3 after:content-['']"
                          >
                            {sourceLabel(activeStreamProvider, {
                              local: t('common.localFile'),
                              offline: t('common.offline'),
                            })}
                            <ChevronDown size={12} />
                          </button>
                        ) : (
                          <span>
                            {sourceLabel(activeStreamProvider, {
                              local: t('common.localFile'),
                              offline: t('common.offline'),
                            })}
                          </span>
                        )}
                        {playbackSpeed !== 1 && (
                          <>
                            <span className="opacity-40">·</span>
                            <span>{playbackSpeed}x</span>
                          </>
                        )}
                      </div>
                    )}
                    {playbackError && (
                      <button
                        type="button"
                        onClick={() => playbackManager.play()}
                        className="text-accent-red mt-1 max-w-full truncate text-left text-xs font-medium"
                      >
                        {t('player.tapToRetry', { error: playbackError })}
                      </button>
                    )}
                  </div>

                  {track && (
                    <div className="flex shrink-0 items-center gap-0 pt-0.5">
                      <button
                        className="flex size-11 items-center justify-center rounded-full transition active:scale-90 active:bg-white/10"
                        onClick={() => {
                          haptic('medium');
                          trackActions.toggleFavorite(track);
                          if (!isTrackFavorite) {
                            setHeartBurstKey((k) => k + 1);
                          }
                        }}
                        aria-label={t('common.favorite')}
                        aria-pressed={isTrackFavorite}
                      >
                        <Heart
                          size={20}
                          fill={isTrackFavorite ? 'currentColor' : 'none'}
                          className={
                            isTrackFavorite
                              ? 'text-accent-red'
                              : 'text-current/75'
                          }
                        />
                      </button>
                      {track.source.provider !== 'local' && (
                        <button
                          className="flex size-11 items-center justify-center rounded-full text-current/75 transition active:scale-90 active:bg-white/10"
                          onClick={() => {
                            haptic('light');
                            if (isTrackDownloading) {
                              return;
                            }
                            if (isTrackDownloaded) {
                              void removeDownload(track);
                            } else {
                              void downloadTrack(track);
                            }
                          }}
                          aria-label={
                            isTrackDownloaded
                              ? t('common.removeDownload')
                              : t('common.download')
                          }
                          aria-pressed={isTrackDownloaded}
                        >
                          {isTrackDownloading ? (
                            <Loader2 size={19} className="animate-spin" />
                          ) : isTrackDownloaded ? (
                            <Check size={19} className="text-accent-green" />
                          ) : (
                            <Download size={19} />
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <NowPlayingSeekBar trackId={currentItem?.id} />

                {/* Primary Playback Transport Controls */}
                <div className="flex items-center justify-between px-1 pb-1">
                  <button
                    className={`flex size-11 items-center justify-center rounded-full transition active:scale-90 ${
                      shuffleEnabled ? 'text-primary' : 'text-current/60'
                    }`}
                    onClick={handleToggleShuffle}
                    aria-label={t('common.shuffle')}
                  >
                    <Shuffle size={20} />
                  </button>

                  <button
                    className="flex size-11 items-center justify-center rounded-full text-current transition active:scale-90 min-[380px]:size-12"
                    onClick={() => {
                      haptic('medium');
                      if (useSoundStore.getState().seek > 3) {
                        useSoundStore.getState().seekTo(0);
                      } else {
                        goToPrevious();
                      }
                    }}
                    aria-label={t('common.previous')}
                  >
                    <SkipBack size={26} fill="currentColor" strokeWidth={2} />
                  </button>

                  <button
                    className="shadow-shadow flex size-[clamp(56px,16vw,68px)] items-center justify-center rounded-full bg-white text-black transition active:scale-95"
                    onClick={() => {
                      haptic('medium');
                      playbackManager.toggle();
                    }}
                    aria-label={t('common.playPause')}
                    disabled={isResolving}
                  >
                    {isResolving ? (
                      <Loader2
                        size={28}
                        className="animate-spin"
                        strokeWidth={2}
                      />
                    ) : isPlaying ? (
                      <Pause size={28} fill="currentColor" strokeWidth={0} />
                    ) : (
                      <Play
                        size={28}
                        fill="currentColor"
                        strokeWidth={0}
                        className="ml-0.5"
                      />
                    )}
                  </button>

                  <button
                    className="flex size-11 items-center justify-center rounded-full text-current transition active:scale-90 min-[380px]:size-12"
                    onClick={() => {
                      haptic('medium');
                      goToNext();
                    }}
                    aria-label={t('common.next')}
                  >
                    <SkipForward
                      size={26}
                      fill="currentColor"
                      strokeWidth={2}
                    />
                  </button>

                  <button
                    className={`flex size-11 items-center justify-center rounded-full transition active:scale-90 ${
                      repeatMode && repeatMode !== 'off'
                        ? 'text-primary'
                        : 'text-current/60'
                    }`}
                    onClick={handleToggleRepeat}
                    aria-label={t('common.repeat')}
                  >
                    {repeatMode === 'one' ? (
                      <Repeat1 size={20} />
                    ) : (
                      <Repeat size={20} />
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: SYNCED LYRICS (LRCLIB WITH TAP-TO-SEEK) */}
          {nowPlayingTab === 'lyrics' && (
            <div className="mx-auto w-full max-w-[560px] flex-1 overflow-y-auto px-[clamp(16px,5vw,24px)] py-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="text-[11px] opacity-65">
                  {t('player.tapLineToSeek')}
                </span>
              </div>
              {lyricsLoading ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 opacity-75">
                  <span className="text-sm">{t('player.fetchingLyrics')}</span>
                </div>
              ) : syncedLyrics.length > 0 ? (
                <SyncedLyricsList lines={syncedLyrics} />
              ) : plainLyrics ? (
                <pre className="font-sans text-lg leading-relaxed whitespace-pre-wrap opacity-90">
                  {plainLyrics}
                </pre>
              ) : (
                <div className="flex h-full flex-col items-center justify-center text-center opacity-70">
                  <MicVocal size={42} className="mb-2 opacity-50" />
                  <p className="text-sm font-bold">
                    {track
                      ? t('player.noLyricsForTrack')
                      : t('player.nothingPlaying')}
                  </p>
                  <p className="text-xs opacity-75">
                    {track
                      ? t('player.lyricsSourcesEmpty')
                      : t('player.playSongForLyrics')}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: EQUALIZER, SPEED/PITCH & DSP */}
          {nowPlayingTab === 'dsp' && (
            <div className="mx-auto w-full max-w-[560px] flex-1 overflow-y-auto px-[clamp(16px,5vw,24px)] py-3">
              <label className="mb-3 flex items-center justify-between rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs font-semibold">
                <span>{t('player.artworkColors')}</span>
                <input
                  type="checkbox"
                  checked={artworkPlayerTheme}
                  onChange={(e) => setArtworkPlayerTheme(e.target.checked)}
                />
              </label>
              <AudioDspPanel showMobileOnlyControls />
            </div>
          )}

          {/* TAB 4: UP NEXT QUEUE */}
          {nowPlayingTab === 'queue' && (
            <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col overflow-hidden px-[clamp(16px,5vw,24px)] py-2">
              <div className="mb-2 flex items-center justify-between gap-1.5">
                <button
                  className="flex h-11 items-center gap-1 rounded-lg bg-black/25 px-3 text-xs font-bold active:scale-95"
                  onClick={() => {
                    haptic('light');
                    shuffleRemainingQueue();
                  }}
                >
                  <Shuffle size={13} /> {t('common.shuffle')}
                </button>
                <button
                  className="flex h-11 items-center gap-1 rounded-lg bg-black/25 px-3 text-xs font-bold active:scale-95"
                  onClick={() =>
                    void downloadTracks(queueItems.map((i) => i.track))
                  }
                >
                  <Download size={13} />{' '}
                  {t('player.saveCount', { count: queueItems.length })}
                </button>
                <button
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-lg bg-black/25 px-3 text-xs font-bold active:scale-95"
                  onClick={clearQueue}
                  aria-label={t('common.clearQueue')}
                >
                  <Trash2 size={13} />
                </button>
              </div>

              <div className="flex-1 space-y-1.5 overflow-y-auto pb-4">
                {queueItems.map((item, idx) => {
                  const isCurrent = idx === currentIndex;
                  const key = getTrackDownloadKey(item.track);
                  const isDl = Boolean(downloadedItems[key]);
                  return (
                    <div
                      key={item.id}
                      onClick={() => {
                        goToId(item.id);
                        playbackManager.play();
                      }}
                      className={`flex min-h-[52px] cursor-pointer items-center justify-between rounded-xl px-3.5 py-2.5 transition-colors ${
                        isCurrent
                          ? 'bg-white/15 font-semibold'
                          : 'active:bg-white/5'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 truncate text-[14px]">
                          {isCurrent ? (
                            <span className="text-primary shrink-0">
                              <EqualizerBars playing={isPlaying} />
                            </span>
                          ) : (
                            <span className="w-4 shrink-0 text-center text-[12px] text-current/45 tabular-nums">
                              {idx + 1}
                            </span>
                          )}
                          <span
                            className={`truncate ${isCurrent ? 'text-primary' : ''}`}
                          >
                            {cleanTitle(item.track.title)}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate pl-6 text-[12px] text-current/60">
                          {item.track.artists?.map((a) => a.name).join(', ')}
                        </div>
                      </div>
                      <div className="ml-3 flex shrink-0 items-center gap-1.5 text-[11px]">
                        {isDl && (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                            {t('common.offline')}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Multi-Source Stream Switcher Sheet */}
      {streamPickerOpen && track && currentItem && (
        <div
          // Dim only, no backdrop blur: the blur re-renders every frame
          // while the sheet animates over it and adds nothing the 60% black
          // dim does not already do.
          className="fixed inset-0 z-[60] flex flex-col justify-end bg-black/60"
          onClick={() => setStreamPickerOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('streamPicker.title')}
            className="animate-in slide-in-from-bottom-6 border-border flex max-h-[75dvh] flex-col rounded-t-2xl border-t pb-[max(1rem,env(safe-area-inset-bottom))] duration-200"
            style={{
              backgroundColor: oledBlackMode ? '#09090b' : 'var(--background)',
              color: 'var(--foreground)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-border flex items-center justify-between border-b px-4 py-3">
              <div className="min-w-0 flex-1 pr-2">
                <div className="text-sm font-extrabold">
                  {t('streamPicker.title')}
                </div>
                <div className="truncate text-[11px] opacity-70">
                  {cleanTitle(track.title)} • {artistName}
                </div>
              </div>
              <button
                onClick={() => setStreamPickerOpen(false)}
                className="flex min-h-[44px] items-center rounded-md border px-3 text-xs font-bold active:scale-95"
              >
                {t('common.close')}
              </button>
            </div>

            <div className="px-4 pt-3">
              <button
                disabled={searchingAllStreams}
                onClick={() => {
                  haptic('medium');
                  void handleSearchAllStreams(false);
                }}
                className="bg-primary text-primary-foreground flex w-full items-center justify-center gap-2 rounded-xl py-2 text-xs font-extrabold shadow transition active:scale-95 disabled:opacity-60"
              >
                {searchingAllStreams ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <RefreshCw size={14} />
                )}
                <span>
                  {searchingAllStreams
                    ? t('streamPicker.searchingAll')
                    : t('streamPicker.searchAll')}
                </span>
              </button>
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto p-4">
              {isTrackDownloaded && !isOfflineBypassed(currentItem.id) && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/20 px-3 py-2.5 text-left">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-emerald-200">
                      {t('streamPicker.playingOfflineTitle')}
                    </div>
                    <div className="mt-0.5 text-[10px] text-emerald-100/80">
                      {t('streamPicker.playingOfflineDescription')}
                    </div>
                  </div>
                  <Check size={16} className="shrink-0 text-emerald-300" />
                </div>
              )}
              {(track.streamCandidates ?? []).length === 0 ? (
                <div className="rounded-xl border border-dashed p-6 text-center text-xs opacity-70">
                  {searchingAllStreams
                    ? t('streamPicker.searchingAll')
                    : t('streamPicker.noCandidates')}
                </div>
              ) : (
                (track.streamCandidates ?? []).map((cand, idx) => {
                  const isActive =
                    idx === 0 &&
                    !cand.failed &&
                    !(isTrackDownloaded && !isOfflineBypassed(currentItem.id));
                  const providerLabel =
                    sourceLabel(cand.source?.provider, {
                      local: t('common.localFile'),
                      offline: t('common.offline'),
                    }) ?? 'stream';
                  const mime = cand.stream?.mimeType?.toLowerCase() ?? '';
                  const lossless =
                    mime.includes('flac') ||
                    mime.includes('wav') ||
                    mime.includes('alac');
                  const qualityLabel = [
                    lossless
                      ? t('streamPicker.qualityLossless', {
                          container: cand.stream?.container
                            ? ` ${cand.stream.container.toUpperCase()}`
                            : '',
                        })
                      : cand.stream?.codec?.toUpperCase(),
                    cand.stream?.bitDepth
                      ? `${cand.stream.bitDepth}-bit`
                      : undefined,
                    cand.stream?.sampleRateHz
                      ? `${Math.round(cand.stream.sampleRateHz / 1000)} kHz`
                      : undefined,
                    cand.stream?.bitrateKbps
                      ? `${cand.stream.bitrateKbps} kbps`
                      : undefined,
                    cand.stream?.qualityLabel,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    // min-h-11 keeps single-line candidate rows at the 44px
                    // tap minimum (R-03).
                    <button
                      key={`${cand.source?.provider ?? 'p'}-${cand.id}-${idx}`}
                      onClick={() => {
                        haptic('medium');
                        useQueueStore
                          .getState()
                          .selectCandidate(currentItem.id, cand.id);
                        playbackManager.play();
                        setStreamPickerOpen(false);
                        toast.success(
                          t('streamPicker.switched', {
                            title: cleanTitle(cand.title) || cand.id,
                          }),
                        );
                      }}
                      className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.98] ${
                        isActive
                          ? 'bg-primary text-primary-foreground border-transparent font-bold shadow'
                          : 'border-border bg-black/15'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-bold">
                          {isActive ? '▶ ' : ''}
                          {cleanTitle(cand.title) || cand.id}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] opacity-75">
                          <span className="rounded bg-black/25 px-1.5 py-0.5 font-semibold">
                            {providerLabel}
                          </span>
                          {qualityLabel ? (
                            <span className="font-semibold">
                              {qualityLabel}
                            </span>
                          ) : null}
                          {cand.durationMs ? (
                            <span className="font-mono">
                              {formatSeconds(cand.durationMs / 1000)}
                            </span>
                          ) : null}
                          {cand.failed && (
                            <span className="text-rose-400">
                              • {t('streamPicker.failed')}
                            </span>
                          )}
                        </div>
                      </div>
                      {isActive && <Check size={16} className="shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      <Dialog.Root isOpen={dkmaOpen} onClose={() => setDkmaOpen(false)}>
        <Dialog.Title>{t('dkma.title')}</Dialog.Title>
        {dkmaLoading && (
          <Dialog.Description>
            {t('dkma.loading', { vendor: dkmaVendorLabel })}
          </Dialog.Description>
        )}
        {!dkmaLoading && dkmaError && (
          <Dialog.Description>{dkmaError}</Dialog.Description>
        )}
        {!dkmaLoading && dkmaGuide && (
          <>
            <Dialog.Description>
              {t('dkma.guideFrom', { name: dkmaGuide.name })}
            </Dialog.Description>
            <div
              className="text-muted-foreground [&_a]:text-primary [&_h3]:text-foreground mt-2 max-h-[45vh] overflow-y-auto text-xs leading-relaxed [&_a]:underline [&_h3]:mt-2 [&_h3]:font-bold [&_li]:ml-4 [&_li]:list-disc [&_p]:mt-1 [&_ul]:mt-1"
              onClick={(event) => {
                const link = (event.target as HTMLElement).closest('a');
                if (link?.href) {
                  event.preventDefault();
                  openExternal(link.href);
                }
              }}
              dangerouslySetInnerHTML={{ __html: dkmaGuide.userSolution }}
            />
          </>
        )}
        <Dialog.Actions>
          <Button
            variant="secondary"
            onClick={() => openExternal(dkmaPageUrl(dkmaGuide))}
          >
            <ExternalLink size={14} />
            <span className="ml-1">{t('dkma.site')}</span>
          </Button>
          <Dialog.Close>{t('common.close')}</Dialog.Close>
        </Dialog.Actions>
      </Dialog.Root>

      <Dialog.Root
        isOpen={clearDownloadsOpen}
        onClose={() => setClearDownloadsOpen(false)}
      >
        <Dialog.Title>{t('downloads.clearAllTitle')}</Dialog.Title>
        <Dialog.Description>
          {t('downloads.clearAllDescription')}
        </Dialog.Description>
        <Dialog.Actions>
          <Dialog.Close>{t('common.cancel')}</Dialog.Close>
          <Button
            intent="danger"
            onClick={() => {
              setClearDownloadsOpen(false);
              void clearAllDownloads();
            }}
          >
            {t('common.clearAll')}
          </Button>
        </Dialog.Actions>
      </Dialog.Root>
    </>
  );
};
