export type VendorInfo = {
  manufacturer: string;
  brand: string;
  sdkInt: number;
  isXiaomi: boolean;
  isMiui: boolean;
  isHyperOs: boolean;
  miuiVersion: string;
  hyperOsVersion: string;
};

const asString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const asBool = (value: unknown): boolean => value === true;

const asNumber = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

export const parseVendorInfo = (raw: unknown): VendorInfo | null => {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) {
      return null;
    }
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const info: VendorInfo = {
    manufacturer: asString(record.manufacturer),
    brand: asString(record.brand),
    sdkInt: asNumber(record.sdkInt),
    isXiaomi: asBool(record.isXiaomi),
    isMiui: asBool(record.isMiui),
    isHyperOs: asBool(record.isHyperOs),
    miuiVersion: asString(record.miuiVersion),
    hyperOsVersion: asString(record.hyperOsVersion),
  };
  if (
    !info.manufacturer &&
    !info.brand &&
    !info.isXiaomi &&
    !info.isMiui &&
    !info.isHyperOs
  ) {
    return null;
  }
  return info;
};

export const readVendorInfo = (): VendorInfo | null => {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return parseVendorInfo(window.SonariumAndroid?.getVendorInfo?.());
  } catch {
    return null;
  }
};

export const isMiuiFamily = (info: VendorInfo | null | undefined): boolean =>
  Boolean(info && (info.isXiaomi || info.isMiui || info.isHyperOs));

export const formatMiuiVersion = (raw: string): string => {
  const trimmed = raw.trim();
  const match = /^V(\d+)$/i.exec(trimmed);
  if (!match) {
    return trimmed;
  }
  const digits = match[1];
  if (digits.length >= 3) {
    return `${digits.slice(0, -1)}.${digits.slice(-1)}`;
  }
  return digits;
};

export const formatHyperOsVersion = (raw: string): string =>
  raw.trim().replace(/^OS(?=\d)/i, '');

export const miuiLabel = (
  info: VendorInfo | null | undefined,
): string | null => {
  if (!info) {
    return null;
  }
  if (info.isHyperOs && info.hyperOsVersion) {
    return `HyperOS ${formatHyperOsVersion(info.hyperOsVersion)}`;
  }
  if (info.isMiui && info.miuiVersion) {
    return `MIUI ${formatMiuiVersion(info.miuiVersion)}`;
  }
  if (info.isHyperOs) {
    return 'HyperOS';
  }
  if (info.isMiui) {
    return 'MIUI';
  }
  if (info.isXiaomi) {
    return 'Xiaomi';
  }
  return null;
};

export const buildXiaomiFallbackGuideHtml = (): string =>
  [
    '<h3>Autostart</h3>',
    '<p>Open Settings > Apps > Manage apps > Sonarium and turn on Autostart so MIUI can start background playback again.</p>',
    '<h3>Battery saver</h3>',
    '<p>Set Battery saver to No restrictions for Sonarium. MIUI may still freeze background apps while battery saver is on.</p>',
    '<h3>Recent apps</h3>',
    '<p>Lock Sonarium in the recent apps switcher so clearing other apps does not stop playback.</p>',
  ].join('');
