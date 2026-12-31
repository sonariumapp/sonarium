import { invoke } from '@tauri-apps/api/core';

import type {
  DiscordPresenceButton,
  DiscordPresenceHost,
  DiscordPresenceListeningStats,
  DiscordPresenceSnapshot,
  DiscordPresenceStatus,
} from '@nuclearplayer/plugin-sdk';

import { getSetting } from '../stores/settingsStore';
import { isMediaShieldEnabled } from './mediaPrivacyShield';

export const DEFAULT_DISCORD_APPLICATION_ID = '1038970224050962582';
export const DISCORD_APPLICATION_ID_SETTING =
  'core.integrations.discord.applicationId';

type NativeDiscordPresenceButton = {
  label: string;
  url: string;
};

type NativeDiscordPresenceActivity = {
  title: string;
  state: string;
  album?: string;
  artworkUrl?: string;
  detailsUrl?: string;
  startTimestamp?: number;
  endTimestamp?: number;
  buttons?: NativeDiscordPresenceButton[];
};

type NativeDiscordPresenceStatus = {
  available: boolean;
  installed?: boolean;
  reason?: string;
  endpoint?: string;
  applicationId?: string;
  connected?: boolean;
  signedIn?: boolean;
  lastError?: string;
};

export class DiscordPresenceHostError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DiscordPresenceHostError';
    this.code = code;
  }
}

const MAX_TEXT_LENGTH = 128;
const MAX_BUTTON_LABEL_LENGTH = 32;
const MAX_BUTTON_URL_LENGTH = 512;
const MAX_BUTTONS = 2;
const APPLICATION_ID_PATTERN = /^\d{17,20}$/;
const MAX_UINT64_TEXT = '18446744073709551615';
const MAX_CLOCK_SKEW_SECONDS = 60;

let ownerPluginId: string | null = null;
let lastError: string | undefined;

const errorMessage = (error: unknown, fallback: string): string => {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) {
      return message.trim();
    }
  }
  return fallback;
};

const sliceCodePoints = (value: string, maxLength: number): string =>
  Array.from(value).slice(0, maxLength).join('');

export const isValidDiscordApplicationId = (value: string): boolean => {
  if (!APPLICATION_ID_PATTERN.test(value)) {
    return false;
  }
  return value.length < 20 || value <= MAX_UINT64_TEXT;
};

const normalizeRequiredText = (value: unknown, field: string): string => {
  if (typeof value !== 'string') {
    throw new DiscordPresenceHostError(
      'discord-presence-invalid',
      `${field} must be a string`,
    );
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new DiscordPresenceHostError(
      'discord-presence-invalid',
      `${field} must not be empty`,
    );
  }
  return sliceCodePoints(trimmed, MAX_TEXT_LENGTH);
};

const normalizeOptionalText = (
  value: unknown,
  field: string,
  maxLength = MAX_TEXT_LENGTH,
): string | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new DiscordPresenceHostError(
      'discord-presence-invalid',
      `${field} must be a string`,
    );
  }
  const trimmed = value.trim();
  return trimmed ? sliceCodePoints(trimmed, maxLength) : undefined;
};

const normalizeHttpUrl = (
  value: unknown,
  field: string,
  maxLength: number,
): string | undefined => {
  const text = normalizeOptionalText(value, field, maxLength);
  if (!text) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new DiscordPresenceHostError(
      'discord-presence-invalid',
      `${field} must be a valid URL`,
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new DiscordPresenceHostError(
      'discord-presence-invalid',
      `${field} must be an http(s) URL`,
    );
  }
  return text;
};

const normalizeButtons = (
  value: unknown,
): NativeDiscordPresenceButton[] | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new DiscordPresenceHostError(
      'discord-presence-invalid',
      'buttons must be an array',
    );
  }
  if (value.length > MAX_BUTTONS) {
    throw new DiscordPresenceHostError(
      'discord-presence-invalid',
      `buttons supports at most ${MAX_BUTTONS} entries`,
    );
  }
  const buttons = value.map((entry, index) => {
    const button = entry as Partial<DiscordPresenceButton> | null;
    const label = normalizeOptionalText(
      button?.label,
      `buttons[${index}].label`,
      MAX_BUTTON_LABEL_LENGTH,
    );
    const url = normalizeHttpUrl(
      button?.url,
      `buttons[${index}].url`,
      MAX_BUTTON_URL_LENGTH,
    );
    if (!label || !url) {
      throw new DiscordPresenceHostError(
        'discord-presence-invalid',
        `buttons[${index}] needs a label and http(s) url`,
      );
    }
    return { label, url };
  });
  return buttons.length > 0 ? buttons : undefined;
};

const formatClock = (seconds: number): string => {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const remaining = minutes % 60;
    return `${hours}:${String(remaining).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
};

const formatStats = (
  stats: DiscordPresenceListeningStats | undefined,
): string | undefined => {
  if (!stats || typeof stats !== 'object') {
    return undefined;
  }
  const summary = normalizeOptionalText(
    stats.summary,
    'listeningStats.summary',
    64,
  );
  if (summary) {
    return summary;
  }
  const parts: string[] = [];
  if (
    typeof stats.totalPlays === 'number' &&
    Number.isFinite(stats.totalPlays)
  ) {
    const plays = Math.max(0, Math.floor(stats.totalPlays));
    parts.push(`${plays} ${plays === 1 ? 'play' : 'plays'}`);
  }
  if (
    typeof stats.artistPlays === 'number' &&
    Number.isFinite(stats.artistPlays)
  ) {
    const plays = Math.max(0, Math.floor(stats.artistPlays));
    parts.push(`${plays} artist ${plays === 1 ? 'play' : 'plays'}`);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
};

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;

export const normalizeDiscordPresenceSnapshot = (
  snapshot: DiscordPresenceSnapshot,
  nowSeconds = Math.floor(Date.now() / 1000),
): NativeDiscordPresenceActivity => {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new DiscordPresenceHostError(
      'discord-presence-invalid',
      'snapshot must be an object',
    );
  }
  const title = normalizeRequiredText(snapshot.title, 'title');
  const artist = normalizeRequiredText(snapshot.artist, 'artist');
  const album = normalizeOptionalText(snapshot.album, 'album');
  const artworkUrl = normalizeHttpUrl(snapshot.artworkUrl, 'artworkUrl', 512);
  const detailsUrl = normalizeHttpUrl(snapshot.trackUrl, 'trackUrl', 512);
  const buttons = normalizeButtons(snapshot.buttons);

  const positionSeconds = finiteNumber(snapshot.positionSeconds);
  const durationSeconds = finiteNumber(snapshot.durationSeconds);
  const startedAt = finiteNumber(snapshot.startedAt);
  if (
    startedAt !== undefined &&
    startedAt > nowSeconds + MAX_CLOCK_SKEW_SECONDS
  ) {
    throw new DiscordPresenceHostError(
      'discord-presence-invalid',
      'startedAt must not be in the future',
    );
  }

  const stateParts = [artist];
  if (!snapshot.isPlaying && positionSeconds !== undefined) {
    const position = formatClock(positionSeconds);
    stateParts.push(
      durationSeconds !== undefined && durationSeconds > 0
        ? `Paused · ${position} / ${formatClock(durationSeconds)}`
        : `Paused · ${position}`,
    );
  }
  const stats = formatStats(snapshot.listeningStats);
  if (stats) {
    stateParts.push(stats);
  }
  const state = sliceCodePoints(stateParts.join(' · '), MAX_TEXT_LENGTH);

  let startTimestamp: number | undefined;
  let endTimestamp: number | undefined;
  if (snapshot.isPlaying) {
    const computedStart =
      startedAt !== undefined
        ? startedAt
        : positionSeconds !== undefined
          ? Math.max(0, nowSeconds - Math.floor(positionSeconds))
          : undefined;
    if (computedStart !== undefined) {
      startTimestamp = Math.floor(computedStart);
      if (durationSeconds !== undefined && durationSeconds > 0) {
        endTimestamp = startTimestamp + Math.floor(durationSeconds);
      }
    }
  }

  return {
    title,
    state,
    ...(album ? { album } : {}),
    ...(artworkUrl ? { artworkUrl } : {}),
    ...(detailsUrl ? { detailsUrl } : {}),
    ...(startTimestamp !== undefined ? { startTimestamp } : {}),
    ...(endTimestamp !== undefined ? { endTimestamp } : {}),
    ...(buttons ? { buttons } : {}),
  };
};

const resolveApplicationId = (): string => {
  const configured = getSetting(DISCORD_APPLICATION_ID_SETTING);
  if (typeof configured === 'string') {
    const trimmed = configured.trim();
    if (isValidDiscordApplicationId(trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_DISCORD_APPLICATION_ID;
};

const DISCORD_PRESENCE_PLUGIN = 'sonarium-discord-presence';

const presenceInvoke = <T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> =>
  args === undefined
    ? invoke<T>(`plugin:${DISCORD_PRESENCE_PLUGIN}|${command}`)
    : invoke<T>(`plugin:${DISCORD_PRESENCE_PLUGIN}|${command}`, args);

const parseNativeStatus = (raw: unknown): NativeDiscordPresenceStatus => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      available: false,
      reason: 'Discord Rich Presence returned an invalid status',
    };
  }
  const record = raw as Record<string, unknown>;
  const readText = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;
  const readBoolean = (value: unknown): boolean | undefined =>
    typeof value === 'boolean' ? value : undefined;
  return {
    available: record.available === true,
    installed: readBoolean(record.installed),
    reason: readText(record.reason),
    endpoint: readText(record.endpoint),
    applicationId: readText(record.applicationId),
    connected: readBoolean(record.connected),
    signedIn: readBoolean(record.signedIn),
    lastError: readText(record.lastError),
  };
};

const nativeStatus = async (): Promise<NativeDiscordPresenceStatus> => {
  try {
    const status = await presenceInvoke<unknown>('get_status', {
      applicationId: resolveApplicationId(),
    });
    return parseNativeStatus(status);
  } catch (error) {
    return {
      available: false,
      reason: errorMessage(
        error,
        'Discord Rich Presence is not available in this build',
      ),
    };
  }
};

export const getDiscordPresenceHostStatus =
  async (): Promise<DiscordPresenceStatus> => {
    const status = await nativeStatus();
    const connected = status.connected === true;
    if (status.available && connected && !status.lastError) {
      lastError = undefined;
    }
    const fallbackError = connected ? undefined : lastError;
    return {
      available: Boolean(status.available),
      installed: status.installed,
      reason: status.reason ?? fallbackError,
      endpoint: status.endpoint,
      applicationId: status.applicationId ?? resolveApplicationId(),
      connected: status.connected,
      signedIn: status.signedIn,
      enabled: true,
      ownerPluginId,
      lastError: status.lastError ?? fallbackError,
    };
  };

const assertOwnerOrClaim = (pluginId: string): void => {
  // Presence is last-writer-wins so a second plugin can take over without
  // showing an ownership error. The previous owner's next update simply takes
  // ownership back.
  ownerPluginId = pluginId;
};

export const createPluginDiscordPresenceHost = (
  pluginId: string,
): DiscordPresenceHost => ({
  async setNowPlaying(snapshot: DiscordPresenceSnapshot) {
    if (isMediaShieldEnabled()) {
      const message =
        'Media privacy shield is on; turn it off to share playback with Discord';
      lastError = message;
      throw new DiscordPresenceHostError('discord-presence-blocked', message);
    }
    const applicationId = resolveApplicationId();
    const activity = normalizeDiscordPresenceSnapshot(snapshot);
    const status = await nativeStatus();
    if (!status.available) {
      lastError =
        status.reason ?? 'Discord Rich Presence is not available in this build';
      throw new DiscordPresenceHostError(
        'discord-presence-unavailable',
        lastError,
      );
    }
    try {
      await presenceInvoke('set_activity', {
        applicationId,
        activity,
      });
      assertOwnerOrClaim(pluginId);
      lastError = undefined;
    } catch (error) {
      const message = errorMessage(error, 'unknown');
      lastError = message;
      throw new DiscordPresenceHostError('discord-presence-failed', message);
    }
  },

  async clear() {
    if (ownerPluginId !== null && ownerPluginId !== pluginId) {
      return;
    }
    try {
      await presenceInvoke('clear_activity');
      if (ownerPluginId === pluginId) {
        ownerPluginId = null;
      }
      lastError = undefined;
    } catch (error) {
      const message = errorMessage(error, 'unknown');
      lastError = message;
      throw new DiscordPresenceHostError('discord-presence-failed', message);
    }
  },

  async getStatus() {
    return getDiscordPresenceHostStatus();
  },
});

export const releaseDiscordPresenceOwner = (pluginId: string): void => {
  if (ownerPluginId !== pluginId) {
    return;
  }
  ownerPluginId = null;
  void presenceInvoke('clear_activity').catch(() => undefined);
};

export const resetDiscordPresenceHostForTests = (): void => {
  ownerPluginId = null;
  lastError = undefined;
};
