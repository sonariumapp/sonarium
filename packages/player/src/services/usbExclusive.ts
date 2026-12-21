import { useSettingsStore } from '../stores/settingsStore';

export const USB_EXCLUSIVE_SETTING_KEY = 'core.playback.usbExclusive';
export const USB_PREFERRED_DEVICE_SETTING_KEY =
  'core.playback.usbPreferredDevice';

export type AudioOutputInfo = {
  deviceName?: string;
  deviceType?: string;
  isRemoteOutput?: boolean;
  isBluetoothOutput?: boolean;
  bluetoothDeviceCount?: number;
  bluetoothDeviceName?: string;
  bluetoothProfile?: string;
  bluetoothMaxSampleRate?: number;
  bluetoothSampleRates?: string;
  isUsbDac?: boolean;
  usbDeviceCount?: number;
  sampleRate?: number;
  framesPerBuffer?: number;
  supportedSampleRates?: string;
  error?: string;
  apiLevel?: number;
  exclusiveUsbSupported?: boolean;
  exclusiveRequested?: boolean;
  exclusiveMode?: string;
  exclusiveActive?: boolean;
  bitPerfectMixer?: boolean;
  exclusiveDeviceId?: number;
  exclusiveDeviceName?: string;
  exclusiveFallbackReason?: string;
  exclusiveSampleRate?: number;
  exclusiveEncoding?: string;
  exclusiveChannels?: number;
  exclusiveSampleRateMatched?: boolean;
  exclusiveDspBypassed?: boolean;
  exclusiveVolumeScale?: number;
  exclusiveRoutedDeviceType?: string;
  exclusiveDsdSource?: boolean;
  dsdSupported?: boolean;
};

export type UsbAudioDevice = {
  id: number;
  name: string;
  type: string;
  sampleRates: number[];
  bitPerfectMixerSupported: boolean;
  mixerFormatCount?: number;
};

export type UsbExclusiveSettings = {
  enabled: boolean;
  preferredDeviceId: number;
};

export type UsbExclusiveAvailabilityReason =
  | 'ready'
  | 'no_dac'
  | 'requires_android_14'
  | 'mixer_unsupported'
  | 'unavailable';

type UsbExclusiveBridge = {
  playbackConfigureUsbExclusive?: (
    enabled: boolean,
    preferredDeviceId: number,
  ) => void;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

export const parseAudioOutputInfo = (
  raw: string | null | undefined,
): AudioOutputInfo | null => {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return null;
    }
    return parsed as AudioOutputInfo;
  } catch {
    return null;
  }
};

export const parseUsbAudioDevices = (
  raw: string | null | undefined,
): UsbAudioDevice[] => {
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const devices: UsbAudioDevice[] = [];
    for (const item of parsed) {
      if (!isRecord(item)) {
        continue;
      }
      const id = finiteNumber(item.id);
      if (id === undefined) {
        continue;
      }
      const sampleRates = Array.isArray(item.sampleRates)
        ? item.sampleRates
            .map((rate) => finiteNumber(rate))
            .filter((rate): rate is number => rate !== undefined)
        : [];
      const mixerFormatCount = finiteNumber(item.mixerFormatCount);
      devices.push({
        id: Math.trunc(id),
        name:
          typeof item.name === 'string' && item.name.trim()
            ? item.name
            : 'USB DAC',
        type: typeof item.type === 'string' ? item.type : 'usb',
        sampleRates,
        bitPerfectMixerSupported: item.bitPerfectMixerSupported === true,
        ...(mixerFormatCount !== undefined
          ? { mixerFormatCount: Math.trunc(mixerFormatCount) }
          : {}),
      });
    }
    return devices;
  } catch {
    return [];
  }
};

export const readUsbExclusiveSettings = (): UsbExclusiveSettings => {
  const values = useSettingsStore.getState().values;
  const enabled = values[USB_EXCLUSIVE_SETTING_KEY] === true;
  const rawPreferred = values[USB_PREFERRED_DEVICE_SETTING_KEY];
  const parsedPreferred =
    typeof rawPreferred === 'number'
      ? Math.trunc(rawPreferred)
      : typeof rawPreferred === 'string'
        ? Number.parseInt(rawPreferred, 10)
        : Number.NaN;
  return {
    enabled,
    preferredDeviceId:
      Number.isFinite(parsedPreferred) && parsedPreferred > 0
        ? parsedPreferred
        : 0,
  };
};

/**
 * Sends the opt-in setting to the native service. Returns false on desktop,
 * old bridges, or bridge failures so the WebView path is never disturbed.
 */
export const configureNativeUsbExclusive = (
  bridge: UsbExclusiveBridge | null | undefined,
  settings: UsbExclusiveSettings,
): boolean => {
  const configure = bridge?.playbackConfigureUsbExclusive;
  if (typeof configure !== 'function') {
    return false;
  }
  try {
    configure.call(
      bridge,
      Boolean(settings.enabled),
      settings.preferredDeviceId,
    );
    return true;
  } catch {
    return false;
  }
};

export const usbExclusiveAvailability = (
  info: AudioOutputInfo | null,
): { available: boolean; reason: UsbExclusiveAvailabilityReason } => {
  if (!info || info.error) {
    return { available: false, reason: 'unavailable' };
  }
  const hasUsb = info.isUsbDac === true || (info.usbDeviceCount ?? 0) > 0;
  if (!hasUsb) {
    return { available: false, reason: 'no_dac' };
  }
  if (typeof info.apiLevel === 'number' && info.apiLevel < 34) {
    return { available: false, reason: 'requires_android_14' };
  }
  if (info.exclusiveUsbSupported !== true) {
    return { available: false, reason: 'mixer_unsupported' };
  }
  return { available: true, reason: 'ready' };
};

const KNOWN_FALLBACK_REASONS = new Set([
  'none',
  'disabled',
  'no_usb_dac',
  'requires_android_14',
  'mixer_format_unsupported',
  'dsd_unsupported',
  'passthrough_unsupported',
  'mixer_attributes_rejected',
  'preferred_device_rejected',
  'sample_rate_mismatch',
  'audio_track_failed',
]);

export const usbFallbackReasonKey = (reason: string | undefined): string => {
  if (!reason || !KNOWN_FALLBACK_REASONS.has(reason)) {
    return 'unknown';
  }
  return reason;
};
