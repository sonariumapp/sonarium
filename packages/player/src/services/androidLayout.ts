import { isAndroidRuntime } from '../utils/runtime';

export type AndroidNavMode =
  'gesture' | 'three-button' | 'two-button' | 'none' | 'unknown';

export type AndroidLayoutMetrics = {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
  navBottom?: number;
  navRight?: number;
  navLeft?: number;
  cutoutTop?: number;
  cutoutRight?: number;
  cutoutBottom?: number;
  cutoutLeft?: number;
  imeBottom?: number;
  navMode?: AndroidNavMode | string;
  orientation?: 'portrait' | 'landscape' | 'unknown';
  fontScale?: number;
  density?: number;
  width?: number;
  height?: number;
};

export type SafeAreaInsets = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

export type AndroidLayoutState = {
  scale: number;
  fontSizePx: number;
  deviceClass: 'phone' | 'small-phone' | 'tablet';
  orientation: 'portrait' | 'landscape';
  fontScale: number;
  navMode: AndroidNavMode;
  safeArea: SafeAreaInsets;
  navBottom: number;
  zoomed: boolean;
};

type LayoutBridge = {
  getLayoutMetrics?: () => string;
  resetWebViewZoom?: () => void;
};

declare global {
  interface Window {
    __SONARIUM_LAYOUT_METRICS__?: (metrics: unknown) => void;
  }
}

const ZERO_INSETS: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };

const finiteNonNegative = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : fallback;

const normalizeNavMode = (value: unknown): AndroidNavMode | undefined => {
  if (
    value === 'gesture' ||
    value === 'three-button' ||
    value === 'two-button' ||
    value === 'none' ||
    value === 'unknown'
  ) {
    return value;
  }
  return undefined;
};

export const parseAndroidLayoutMetrics = (
  raw: unknown,
): AndroidLayoutMetrics | null => {
  try {
    const parsed =
      typeof raw === 'string'
        ? raw.trim().startsWith('{')
          ? (JSON.parse(raw) as unknown)
          : null
        : raw;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const metric = (key: string): number | undefined =>
      key in record && typeof record[key] === 'number'
        ? finiteNonNegative(record[key])
        : undefined;
    const metrics: AndroidLayoutMetrics = {
      top: metric('top'),
      right: metric('right'),
      bottom: metric('bottom'),
      left: metric('left'),
      navBottom: metric('navBottom'),
      navRight: metric('navRight'),
      navLeft: metric('navLeft'),
      cutoutTop: metric('cutoutTop'),
      cutoutRight: metric('cutoutRight'),
      cutoutBottom: metric('cutoutBottom'),
      cutoutLeft: metric('cutoutLeft'),
      imeBottom: metric('imeBottom'),
      navMode: normalizeNavMode(record.navMode),
      orientation:
        record.orientation === 'landscape' || record.orientation === 'portrait'
          ? record.orientation
          : undefined,
      fontScale: metric('fontScale'),
      density: metric('density'),
      width: metric('width'),
      height: metric('height'),
    };
    return metrics;
  } catch {
    return null;
  }
};

export const readCssEnvInsets = (): SafeAreaInsets => {
  if (
    typeof document === 'undefined' ||
    typeof window === 'undefined' ||
    !document.body
  ) {
    return { ...ZERO_INSETS };
  }
  try {
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;visibility:hidden;pointer-events:none;top:env(safe-area-inset-top);right:env(safe-area-inset-right);bottom:env(safe-area-inset-bottom);left:env(safe-area-inset-left);';
    document.body.appendChild(probe);
    const style = window.getComputedStyle(probe);
    const px = (value: string): number => {
      const parsed = parseFloat(value);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    };
    const insets = {
      top: px(style.top),
      right: px(style.right),
      bottom: px(style.bottom),
      left: px(style.left),
    };
    probe.remove();
    return insets;
  } catch {
    return { ...ZERO_INSETS };
  }
};

export const readSystemFontScale = (
  fallback = 1,
  documentRef: Document | undefined = typeof document !== 'undefined'
    ? document
    : undefined,
): number => {
  if (
    !documentRef ||
    typeof window === 'undefined' ||
    !documentRef.body ||
    typeof documentRef.createElement !== 'function'
  ) {
    return Math.max(1, finiteNonNegative(fallback, 1));
  }
  try {
    const probe = documentRef.createElement('span');
    probe.style.cssText =
      'position:absolute;visibility:hidden;white-space:pre;font-size:100px;line-height:0;';
    documentRef.body.appendChild(probe);
    const size = parseFloat(window.getComputedStyle(probe).fontSize) || 100;
    probe.remove();
    const measured = size / 100;
    if (Number.isFinite(measured) && measured > 0) {
      return Math.max(1, measured);
    }
    return Math.max(1, finiteNonNegative(fallback, 1));
  } catch {
    return Math.max(1, finiteNonNegative(fallback, 1));
  }
};

export type AndroidLayoutInput = {
  width: number;
  height: number;
  fontScale?: number;
  native?: AndroidLayoutMetrics | null;
  env?: SafeAreaInsets | null;
  visualScale?: number;
};

export const computeAndroidLayoutState = ({
  width,
  height,
  fontScale = 1,
  native = null,
  env = null,
  visualScale = 1,
}: AndroidLayoutInput): AndroidLayoutState => {
  const safeWidth = finiteNonNegative(width, 390);
  const safeHeight = finiteNonNegative(height, 844);
  const shortSide = Math.min(safeWidth, safeHeight);
  const longSide = Math.max(safeWidth, safeHeight);
  // Base 390x844 phone = 16px. Scale gently for small phones and tablets,
  // but never below 1.0: shrinking rem boxes below 16px pulled every 44px
  // touch target under the R-03 minimum on 360-390dp phones.
  const widthScale = Math.max(1, Math.min(1.18, shortSide / 390));
  // Cap the combined text growth (device scale x system font scale) at 1.3x
  // so a large system font setting doesn't additionally inflate the layout
  // and overflow the top bar or mini player.
  const systemFontScale = Math.max(
    1,
    Math.min(1.3, finiteNonNegative(fontScale, 1)),
  );
  const scale = Math.max(1, Math.min(widthScale, 1.3 / systemFontScale));
  const envInsets = env ?? ZERO_INSETS;
  const safeArea: SafeAreaInsets = {
    top: Math.max(
      finiteNonNegative(envInsets.top),
      finiteNonNegative(native?.top),
      finiteNonNegative(native?.cutoutTop),
    ),
    right: Math.max(
      finiteNonNegative(envInsets.right),
      finiteNonNegative(native?.right),
      finiteNonNegative(native?.cutoutRight),
    ),
    bottom: Math.max(
      finiteNonNegative(envInsets.bottom),
      finiteNonNegative(native?.bottom),
      finiteNonNegative(native?.cutoutBottom),
    ),
    left: Math.max(
      finiteNonNegative(envInsets.left),
      finiteNonNegative(native?.left),
      finiteNonNegative(native?.cutoutLeft),
    ),
  };
  const navBottom = Math.max(
    safeArea.bottom,
    finiteNonNegative(native?.navBottom),
  );
  return {
    scale,
    fontSizePx: 16 * scale,
    deviceClass:
      shortSide >= 700 ? 'tablet' : longSide < 700 ? 'small-phone' : 'phone',
    orientation: safeWidth > safeHeight ? 'landscape' : 'portrait',
    fontScale: systemFontScale,
    navMode: normalizeNavMode(native?.navMode) ?? 'unknown',
    safeArea,
    navBottom,
    zoomed: finiteNonNegative(visualScale, 1) > 1.01,
  };
};

export const applyAndroidLayoutState = (
  state: AndroidLayoutState,
  root: HTMLElement | null = typeof document !== 'undefined'
    ? document.documentElement
    : null,
): void => {
  if (!root) {
    return;
  }
  root.style.fontSize = `${state.fontSizePx.toFixed(2)}px`;
  root.style.setProperty('--app-device-scale', String(state.scale));
  root.style.setProperty('--app-font-scale', String(state.fontScale));
  root.style.setProperty('--safe-area-inset-top', `${state.safeArea.top}px`);
  root.style.setProperty(
    '--safe-area-inset-right',
    `${state.safeArea.right}px`,
  );
  root.style.setProperty(
    '--safe-area-inset-bottom',
    `${state.safeArea.bottom}px`,
  );
  root.style.setProperty('--safe-area-inset-left', `${state.safeArea.left}px`);
  root.style.setProperty('--system-nav-inset-bottom', `${state.navBottom}px`);
  root.dataset.deviceClass = state.deviceClass;
  root.dataset.orientation = state.orientation;
  root.dataset.navMode = state.navMode;
};

const layoutBridge = (): LayoutBridge | undefined => {
  if (typeof window === 'undefined') {
    return undefined;
  }
  return (window as unknown as { SonariumAndroid?: LayoutBridge })
    .SonariumAndroid;
};

export const initAndroidLayout = (): (() => void) => {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !isAndroidRuntime()
  ) {
    return () => {};
  }
  let nativeMetrics: AndroidLayoutMetrics | null = null;
  let resetAttempted = false;

  const apply = () => {
    const bridge = layoutBridge();
    try {
      const raw = bridge?.getLayoutMetrics?.();
      const parsed = parseAndroidLayoutMetrics(raw);
      if (parsed) {
        nativeMetrics = parsed;
      }
    } catch {
      // Bridge unavailable; keep the last known metrics and CSS env fallback.
    }
    const visualScale =
      typeof window.visualViewport?.scale === 'number'
        ? window.visualViewport.scale
        : 1;
    if (visualScale > 1.01 && !resetAttempted) {
      resetAttempted = true;
      try {
        bridge?.resetWebViewZoom?.();
      } catch {
        // Older bridge without zoom reset.
      }
    }
    const state = computeAndroidLayoutState({
      width: window.innerWidth,
      height: window.innerHeight,
      fontScale: readSystemFontScale(nativeMetrics?.fontScale ?? 1),
      native: nativeMetrics,
      env: readCssEnvInsets(),
      visualScale,
    });
    applyAndroidLayoutState(state);
  };

  const onNativeMetrics = (raw: unknown) => {
    const parsed = parseAndroidLayoutMetrics(raw);
    if (parsed) {
      nativeMetrics = parsed;
    }
    resetAttempted = false;
    apply();
  };

  window.__SONARIUM_LAYOUT_METRICS__ = onNativeMetrics;

  const schedule = () => apply();
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  window.addEventListener('focus', schedule);
  document.addEventListener('visibilitychange', schedule);
  window.visualViewport?.addEventListener('resize', schedule);
  const screenOrientation = window.screen?.orientation;
  screenOrientation?.addEventListener?.('change', schedule);

  apply();

  return () => {
    delete window.__SONARIUM_LAYOUT_METRICS__;
    window.removeEventListener('resize', schedule);
    window.removeEventListener('orientationchange', schedule);
    window.removeEventListener('focus', schedule);
    document.removeEventListener('visibilitychange', schedule);
    window.visualViewport?.removeEventListener('resize', schedule);
    screenOrientation?.removeEventListener?.('change', schedule);
  };
};
