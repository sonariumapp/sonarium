import { useQueueStore } from '../stores/queue/queueStore';
import { useSoundStore } from '../stores/soundStore';
import { Logger } from './logger';
import { playbackManager } from './playback';

type NativePlaybackSnapshot = {
  nativeMode?: boolean;
  playing?: boolean;
  mediaId?: string;
  url?: string;
  positionMs?: number;
  durationMs?: number;
};

type NativeAndroidWithSnapshot = NonNullable<Window['SonariumAndroid']> & {
  playbackGetState?: () => string;
};

const MAX_SNAPSHOT_CHARS = 16_384;

const finiteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const parseSnapshot = (raw: unknown): NativePlaybackSnapshot | null => {
  if (
    typeof raw !== 'string' ||
    raw.length === 0 ||
    raw.length > MAX_SNAPSHOT_CHARS
  ) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as NativePlaybackSnapshot | null;
    if (!parsed || typeof parsed !== 'object' || parsed.nativeMode !== true) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

/**
 * Adopt a live native Media3 session after the WebView/activity is recreated.
 *
 * Normally the queue restores paused from disk. If the native service is still
 * alive in the same process it already owns playback; rebuilding a second
 * source from disk would either show a false paused/empty UI or restart the
 * track. The native snapshot is scoped to the queue item id and never starts
 * playback on its own.
 */
export const restoreNativePlaybackState = (): boolean => {
  const bridge = window.SonariumAndroid as
    NativeAndroidWithSnapshot | undefined;
  if (typeof bridge?.playbackGetState !== 'function') {
    return false;
  }

  let raw: unknown;
  try {
    raw = bridge.playbackGetState();
  } catch {
    return false;
  }
  const snapshot = parseSnapshot(raw);
  if (!snapshot) {
    return false;
  }

  const mediaId =
    typeof snapshot.mediaId === 'string' ? snapshot.mediaId.trim() : '';
  const url = typeof snapshot.url === 'string' ? snapshot.url.trim() : '';
  if (
    !mediaId ||
    mediaId.length > 512 ||
    !/^https?:\/\//i.test(url) ||
    url.length > 8_192
  ) {
    return false;
  }

  let queue = useQueueStore.getState();
  let item = queue.getCurrentItem();
  if (!item || item.id !== mediaId) {
    if (!queue.items.some((candidate) => candidate.id === mediaId)) {
      return false;
    }
    queue.goToId(mediaId);
    queue = useQueueStore.getState();
    item = queue.getCurrentItem();
    if (!item || item.id !== mediaId) {
      return false;
    }
  }

  const durationSeconds =
    finiteNonNegative(snapshot.durationMs) && snapshot.durationMs > 0
      ? snapshot.durationMs / 1000
      : (item.track.durationMs ?? 0) / 1000;
  const rawPosition = finiteNonNegative(snapshot.positionMs)
    ? snapshot.positionMs / 1000
    : 0;
  const positionSeconds =
    durationSeconds > 0 ? Math.min(rawPosition, durationSeconds) : rawPosition;

  if (item.status !== 'success') {
    queue.updateItemState(item.id, { status: 'success' });
  }
  playbackManager.adoptNativeTrack(item.id);
  useSoundStore.setState({
    src: {
      url,
      protocol: url.toLowerCase().startsWith('https://') ? 'https' : 'http',
    },
    srcItemId: item.id,
    status: snapshot.playing === true ? 'playing' : 'paused',
    seek: positionSeconds,
    seekTarget: undefined,
    seekTargetUrl: null,
    duration: durationSeconds,
  });
  Logger.playback.debug(
    `Restored live native playback for item ${item.id} (${snapshot.playing === true ? 'playing' : 'paused'})`,
  );
  return true;
};
