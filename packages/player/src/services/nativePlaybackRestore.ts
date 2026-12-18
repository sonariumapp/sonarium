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

export type ParsedNativePlaybackSnapshot = {
  playing: boolean;
  mediaId: string;
  url: string;
  positionSeconds: number;
  /** 0 when the service did not report a positive duration. */
  durationSeconds: number;
};

type NativeAndroidWithSnapshot = NonNullable<Window['SonariumAndroid']> & {
  playbackGetState?: () => string;
};

const MAX_SNAPSHOT_CHARS = 16_384;

let restoredPausedItemId: string | null = null;

/**
 * True once when the sound store mounts the paused session adopted by
 * restoreNativePlaybackState. NativeSound uses this to avoid echoing a pause
 * command that would cancel a pending focus-gain resume after a WebView reload.
 */
export const consumeRestoredPausedNativeSession = (
  itemId: string | null,
): boolean => {
  const matched = itemId !== null && restoredPausedItemId === itemId;
  restoredPausedItemId = null;
  return matched;
};

const finiteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export const nativeSnapshotAudioSource = (
  url: string,
): { url: string; protocol: 'http' | 'https' | 'file' } => ({
  url,
  protocol: url.toLowerCase().startsWith('https://')
    ? 'https'
    : url.toLowerCase().startsWith('file:')
      ? 'file'
      : 'http',
});

const parseSnapshot = (raw: unknown): ParsedNativePlaybackSnapshot | null => {
  if (
    typeof raw !== 'string' ||
    raw.length === 0 ||
    raw.length > MAX_SNAPSHOT_CHARS
  ) {
    return null;
  }
  let parsed: NativePlaybackSnapshot | null;
  try {
    parsed = JSON.parse(raw) as NativePlaybackSnapshot | null;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || parsed.nativeMode !== true) {
    return null;
  }
  const mediaId =
    typeof parsed.mediaId === 'string' ? parsed.mediaId.trim() : '';
  const url = typeof parsed.url === 'string' ? parsed.url.trim() : '';
  if (
    !mediaId ||
    mediaId.length > 512 ||
    !/^(?:https?:\/\/|file:)/i.test(url) ||
    url.length > 8_192
  ) {
    return null;
  }
  return {
    playing: parsed.playing === true,
    mediaId,
    url,
    positionSeconds: finiteNonNegative(parsed.positionMs)
      ? parsed.positionMs / 1000
      : 0,
    durationSeconds:
      finiteNonNegative(parsed.durationMs) && parsed.durationMs > 0
        ? parsed.durationMs / 1000
        : 0,
  };
};

/**
 * Read the live native playback snapshot from the synchronous bridge. Returns
 * null when the bridge is unavailable, throws, or owns no valid session.
 */
export const readNativePlaybackSnapshot =
  (): ParsedNativePlaybackSnapshot | null => {
    const bridge = window.SonariumAndroid as
      NativeAndroidWithSnapshot | undefined;
    if (typeof bridge?.playbackGetState !== 'function') {
      return null;
    }
    try {
      return parseSnapshot(bridge.playbackGetState());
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
  restoredPausedItemId = null;
  const snapshot = readNativePlaybackSnapshot();
  if (!snapshot) {
    return false;
  }
  const { mediaId, url } = snapshot;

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
    snapshot.durationSeconds > 0
      ? snapshot.durationSeconds
      : (item.track.durationMs ?? 0) / 1000;
  const rawPosition = snapshot.positionSeconds;
  const positionSeconds =
    durationSeconds > 0 ? Math.min(rawPosition, durationSeconds) : rawPosition;

  if (item.status !== 'success') {
    queue.updateItemState(item.id, { status: 'success' });
  }
  playbackManager.adoptNativeTrack(item.id);
  restoredPausedItemId = snapshot.playing ? null : item.id;
  useSoundStore.setState({
    src: nativeSnapshotAudioSource(url),
    srcItemId: item.id,
    status: snapshot.playing ? 'playing' : 'paused',
    seek: positionSeconds,
    seekTarget: undefined,
    seekTargetUrl: null,
    duration: durationSeconds,
  });
  Logger.playback.debug(
    `Restored live native playback for item ${item.id} (${snapshot.playing ? 'playing' : 'paused'})`,
  );
  return true;
};
