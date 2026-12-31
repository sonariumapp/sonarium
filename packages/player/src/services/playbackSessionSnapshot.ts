import type { SoundStatus } from '@nuclearplayer/hifi';
import type { RepeatMode } from '@nuclearplayer/model';

import type { ShuffleMode } from '../stores/queue/shuffleMode';

export const PLAYBACK_SESSION_KEY = 'playback.session';
export const LEGACY_ITEM_ID_KEY = 'playback.itemId';
export const LEGACY_POSITION_KEY = 'playback.positionSeconds';
export const LEGACY_DURATION_KEY = 'playback.durationSeconds';

export const PLAYBACK_SESSION_VERSION = 1;

const MAX_ID_CHARS = 512;
const MAX_PROVIDER_CHARS = 128;
const MAX_PROVIDERS = 32;

const REPEAT_MODES: RepeatMode[] = ['off', 'one', 'all'];
const SHUFFLE_MODES: ShuffleMode[] = ['random', 'explore', 'balanced', 'smart'];
const SOUND_STATUSES: SoundStatus[] = ['playing', 'paused', 'stopped'];

export type PlaybackSessionSnapshot = {
  version: typeof PLAYBACK_SESSION_VERSION;
  itemId: string;
  positionSeconds: number;
  durationSeconds: number | null;
  status: SoundStatus;
  repeatMode: RepeatMode;
  shuffleEnabled: boolean;
  shuffleMode: ShuffleMode;
  activeProviders: Record<string, string>;
};

export type LegacyPlaybackPosition = {
  itemId: unknown;
  positionSeconds: unknown;
  durationSeconds: unknown;
};

export type PlaybackSessionDefaults = Pick<
  PlaybackSessionSnapshot,
  'status' | 'repeatMode' | 'shuffleEnabled' | 'shuffleMode' | 'activeProviders'
>;

export const finiteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isRepeatMode = (value: unknown): value is RepeatMode =>
  REPEAT_MODES.includes(value as RepeatMode);

export const isShuffleMode = (value: unknown): value is ShuffleMode =>
  SHUFFLE_MODES.includes(value as ShuffleMode);

const isSoundStatus = (value: unknown): value is SoundStatus =>
  SOUND_STATUSES.includes(value as SoundStatus);

export const sanitizeActiveProviders = (
  value: unknown,
): Record<string, string> => {
  if (!isPlainRecord(value)) {
    return {};
  }
  const sanitized: Record<string, string> = {};
  let count = 0;
  for (const [kind, providerId] of Object.entries(value)) {
    if (count >= MAX_PROVIDERS) {
      break;
    }
    const cleanKind = kind.trim();
    const cleanId = typeof providerId === 'string' ? providerId.trim() : '';
    if (
      !cleanKind ||
      !cleanId ||
      cleanKind.length > MAX_PROVIDER_CHARS ||
      cleanId.length > MAX_PROVIDER_CHARS
    ) {
      continue;
    }
    sanitized[cleanKind] = cleanId;
    count += 1;
  }
  return sanitized;
};

const sanitizeItemId = (value: unknown): string => {
  const itemId = typeof value === 'string' ? value.trim() : '';
  return itemId && itemId.length <= MAX_ID_CHARS ? itemId : '';
};

const sanitizeDuration = (value: unknown): number | null =>
  finiteNonNegative(value) && value > 0 ? value : null;

/**
 * Validate a stored v1 session snapshot. Missing or invalid preference fields
 * fall back to the current session defaults so a partial snapshot still
 * restores position and item identity.
 */
export const parsePlaybackSessionSnapshot = (
  raw: unknown,
  defaults: PlaybackSessionDefaults,
): PlaybackSessionSnapshot | null => {
  if (!isPlainRecord(raw) || raw.version !== PLAYBACK_SESSION_VERSION) {
    return null;
  }
  const itemId = sanitizeItemId(raw.itemId);
  if (!itemId || !finiteNonNegative(raw.positionSeconds)) {
    return null;
  }
  return {
    version: PLAYBACK_SESSION_VERSION,
    itemId,
    positionSeconds: raw.positionSeconds,
    durationSeconds: sanitizeDuration(raw.durationSeconds),
    status: isSoundStatus(raw.status) ? raw.status : defaults.status,
    repeatMode: isRepeatMode(raw.repeatMode)
      ? raw.repeatMode
      : defaults.repeatMode,
    shuffleEnabled:
      typeof raw.shuffleEnabled === 'boolean'
        ? raw.shuffleEnabled
        : defaults.shuffleEnabled,
    shuffleMode: isShuffleMode(raw.shuffleMode)
      ? raw.shuffleMode
      : defaults.shuffleMode,
    activeProviders: isPlainRecord(raw.activeProviders)
      ? sanitizeActiveProviders(raw.activeProviders)
      : defaults.activeProviders,
  };
};

/**
 * Older builds stored only playback.itemId/positionSeconds/durationSeconds.
 * Migrate them into a paused v1 session so the same restore path handles both.
 */
export const migrateLegacyPlaybackSession = (
  legacy: LegacyPlaybackPosition,
  defaults: PlaybackSessionDefaults,
): PlaybackSessionSnapshot | null => {
  const itemId = sanitizeItemId(legacy.itemId);
  if (!itemId || !finiteNonNegative(legacy.positionSeconds)) {
    return null;
  }
  return {
    version: PLAYBACK_SESSION_VERSION,
    itemId,
    positionSeconds: legacy.positionSeconds,
    durationSeconds: sanitizeDuration(legacy.durationSeconds),
    status: 'paused',
    repeatMode: defaults.repeatMode,
    shuffleEnabled: defaults.shuffleEnabled,
    shuffleMode: defaults.shuffleMode,
    activeProviders: defaults.activeProviders,
  };
};
