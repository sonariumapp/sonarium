export type DeviceTier = 'low' | 'standard';

export type DeviceTierSignals = {
  android: boolean;
  androidVersion?: number;
  webViewMajor?: number;
  deviceMemoryGb?: number;
  hardwareConcurrency?: number;
  lowRamDevice?: boolean;
  totalRamMb?: number;
  cores?: number;
  abi32?: boolean;
  saveData?: boolean;
  effectiveType?: string;
};

export type DeviceTierProfile = {
  tier: DeviceTier;
  reasons: string[];
  maxPluginConcurrency: number;
  maxArtworkTargetPx: number;
  allowsStreamPrefetch: boolean;
};

export const LOW_TIER_MAX_ARTWORK_PX = 300;
export const REDUCED_POSITION_TICK_MS = 250;

const STANDARD_MAX_ARTWORK_PX = 1024;

export const parseAndroidVersion = (userAgent?: string): number | undefined => {
  const match = /Android\s+(\d+(?:\.\d+)?)/i.exec(userAgent ?? '');
  if (!match) {
    return undefined;
  }
  const value = Number(match[1]);
  return Number.isFinite(value) ? Math.floor(value) : undefined;
};

export const parseWebViewMajor = (userAgent?: string): number | undefined => {
  const match = /Chrome\/(\d+)/i.exec(userAgent ?? '');
  if (!match) {
    return undefined;
  }
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : undefined;
};

const readNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

const ANDROID_VERSION_BY_SDK: Record<number, number> = {
  21: 5,
  22: 5,
  23: 6,
  24: 7,
  25: 7,
  26: 8,
  27: 8,
  28: 9,
  29: 10,
  30: 11,
  31: 12,
  32: 12,
  33: 13,
  34: 14,
  35: 15,
  36: 16,
  37: 17,
};

export const parseBridgeCapabilities = (
  raw: unknown,
): Partial<DeviceTierSignals> => {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const record = value as Record<string, unknown>;
  const capabilities: Partial<DeviceTierSignals> = {};
  const sdkInt = readNumber(record.sdkInt);
  if (sdkInt !== undefined && sdkInt >= 21) {
    capabilities.androidVersion = ANDROID_VERSION_BY_SDK[Math.floor(sdkInt)];
  }
  const totalRamMb = readNumber(record.totalRamMb);
  if (totalRamMb !== undefined && totalRamMb > 0) {
    capabilities.totalRamMb = totalRamMb;
  }
  const cores = readNumber(record.cores);
  if (cores !== undefined && cores > 0) {
    capabilities.cores = Math.floor(cores);
  }
  const webViewMajor = readNumber(record.webViewMajor);
  if (webViewMajor !== undefined && webViewMajor > 0) {
    capabilities.webViewMajor = Math.floor(webViewMajor);
  }
  if (record.lowRamDevice === true) {
    capabilities.lowRamDevice = true;
  }
  if (record.abi32 === true) {
    capabilities.abi32 = true;
  }
  return capabilities;
};

export const detectDeviceTier = (
  signals: DeviceTierSignals,
): DeviceTierProfile => {
  const reasons: string[] = [];
  if (signals.lowRamDevice === true) {
    reasons.push('low-ram-device');
  }
  if (signals.abi32 === true) {
    reasons.push('abi-32');
  }
  if (signals.android) {
    if (signals.androidVersion !== undefined && signals.androidVersion < 10) {
      reasons.push('old-android');
    }
    if (
      signals.webViewMajor !== undefined &&
      signals.webViewMajor > 0 &&
      signals.webViewMajor < 80
    ) {
      reasons.push('old-webview');
    }
    if (
      signals.deviceMemoryGb !== undefined &&
      signals.deviceMemoryGb > 0 &&
      signals.deviceMemoryGb <= 4
    ) {
      reasons.push('low-memory');
    }
    if (
      signals.totalRamMb !== undefined &&
      signals.totalRamMb > 0 &&
      signals.totalRamMb <= 4096
    ) {
      reasons.push('low-ram');
    }
    const cores = signals.cores ?? signals.hardwareConcurrency;
    if (cores !== undefined && cores > 0) {
      if (cores <= 2) {
        reasons.push('few-cores');
      } else if (
        cores <= 4 &&
        (signals.deviceMemoryGb === undefined || signals.deviceMemoryGb <= 4) &&
        (signals.totalRamMb === undefined || signals.totalRamMb <= 4096)
      ) {
        reasons.push('four-cores');
      }
    }
  }

  const low = reasons.length > 0;
  const constrainedNetwork =
    signals.saveData === true ||
    signals.effectiveType === '2g' ||
    signals.effectiveType === 'slow-2g';

  return {
    tier: low ? 'low' : 'standard',
    reasons,
    maxPluginConcurrency: low ? 1 : 3,
    maxArtworkTargetPx: low ? LOW_TIER_MAX_ARTWORK_PX : STANDARD_MAX_ARTWORK_PX,
    allowsStreamPrefetch: !low && !constrainedNetwork,
  };
};

type DeviceTierBridge = {
  isLowRamDevice?: () => boolean;
  getDeviceCapabilities?: () => string;
};

const readBridge = (): DeviceTierBridge | undefined => {
  if (typeof window === 'undefined') {
    return undefined;
  }
  return (window as unknown as { SonariumAndroid?: DeviceTierBridge })
    .SonariumAndroid;
};

export const readDeviceTierSignals = (): DeviceTierSignals => {
  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const android = /Android/i.test(userAgent);
  const signals: DeviceTierSignals = {
    android,
    androidVersion: parseAndroidVersion(userAgent),
    webViewMajor: parseWebViewMajor(userAgent),
  };
  if (typeof navigator !== 'undefined') {
    const extended = navigator as Navigator & {
      deviceMemory?: number;
      connection?: { saveData?: boolean; effectiveType?: string };
    };
    if (extended.deviceMemory !== undefined) {
      signals.deviceMemoryGb = extended.deviceMemory;
    }
    if (extended.hardwareConcurrency !== undefined) {
      signals.hardwareConcurrency = extended.hardwareConcurrency;
    }
    if (extended.connection?.saveData === true) {
      signals.saveData = true;
    }
    if (extended.connection?.effectiveType) {
      signals.effectiveType = extended.connection.effectiveType;
    }
  }
  try {
    const bridge = readBridge();
    if (bridge?.isLowRamDevice?.() === true) {
      signals.lowRamDevice = true;
    }
    if (typeof bridge?.getDeviceCapabilities === 'function') {
      Object.assign(
        signals,
        parseBridgeCapabilities(bridge.getDeviceCapabilities()),
      );
    }
  } catch {
    // Bridge can be unavailable during tests or early startup.
  }
  return signals;
};

let cachedProfile: DeviceTierProfile | undefined;

export const getDeviceTierProfile = (): DeviceTierProfile => {
  if (!cachedProfile) {
    cachedProfile = detectDeviceTier(readDeviceTierSignals());
  }
  return cachedProfile;
};

export const resetDeviceTierCache = (): void => {
  cachedProfile = undefined;
};

export const isLowEndDevice = (): boolean =>
  getDeviceTierProfile().tier === 'low';

export const isReducedWorkActive = (): boolean => {
  if (typeof document === 'undefined') {
    return false;
  }
  const root = document.documentElement;
  return (
    root.dataset.performance === 'true' ||
    root.getAttribute('data-power-save') === 'true'
  );
};
