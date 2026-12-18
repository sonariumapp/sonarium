import { useSyncExternalStore } from 'react';

import { Logger } from './logger';
import { redactSensitiveText } from './privacyRedaction';

const MAX_NATIVE_FAILURES = 5;
const MAX_DETAIL_CHARS = 400;

export type CrashMarkerKind = 'crash' | 'anr';

export type CrashMarker = {
  kind: CrashMarkerKind;
  atIso: string;
  detail: string;
};

export type NativeFailureKind = 'playback' | 'service';

export type NativeFailure = {
  id: string;
  atIso: string;
  kind: NativeFailureKind;
  code: string;
  message: string;
};

type DiagnosticsState = {
  crashMarker: CrashMarker | null;
  crashMarkerAvailable: boolean;
  crashMarkerEnabled: boolean;
  nativeFailures: NativeFailure[];
};

type Listener = () => void;

const INITIAL_STATE: DiagnosticsState = {
  crashMarker: null,
  crashMarkerAvailable: false,
  crashMarkerEnabled: true,
  nativeFailures: [],
};

let state: DiagnosticsState = INITIAL_STATE;
let failureSeq = 0;
let loggedMarkerKey = '';
const listeners = new Set<Listener>();

const emit = (): void => {
  listeners.forEach((listener) => listener());
};

const setState = (patch: Partial<DiagnosticsState>): void => {
  state = { ...state, ...patch };
  emit();
};

const truncate = (value: string, max = MAX_DETAIL_CHARS): string =>
  value.length > max ? `${value.slice(0, max)}...` : value;

export const parseCrashMarker = (raw: unknown): CrashMarker | null => {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 4096) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const kind = parsed.kind;
    if (kind !== 'crash' && kind !== 'anr') {
      return null;
    }
    const atIso = typeof parsed.atIso === 'string' ? parsed.atIso : '';
    const detail = typeof parsed.detail === 'string' ? parsed.detail : '';
    return {
      kind,
      atIso: truncate(atIso, 64),
      detail: truncate(redactSensitiveText(detail)),
    };
  } catch {
    return null;
  }
};

export const getDiagnosticsState = (): DiagnosticsState => state;

export const subscribeDiagnostics = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useDiagnosticsState = (): DiagnosticsState =>
  useSyncExternalStore(
    subscribeDiagnostics,
    getDiagnosticsState,
    getDiagnosticsState,
  );

const androidBridge = () =>
  typeof window !== 'undefined' ? window.SonariumAndroid : undefined;

/**
 * Read the local crash/ANR marker left by the previous Android session.
 * Desktop returns the bridge as unavailable and nothing is recorded.
 */
export const loadCrashMarkerFromNative = (): CrashMarker | null => {
  const bridge = androidBridge();
  if (!bridge) {
    if (state.crashMarkerAvailable) {
      setState({ crashMarkerAvailable: false });
    }
    return null;
  }
  const available = typeof bridge.getCrashMarker === 'function';
  let marker: CrashMarker | null = null;
  let enabled = state.crashMarkerEnabled;
  try {
    if (available) {
      marker = parseCrashMarker(bridge.getCrashMarker?.());
    }
    if (typeof bridge.isCrashMarkerEnabled === 'function') {
      enabled = bridge.isCrashMarkerEnabled?.() !== false;
    }
  } catch {
    marker = null;
  }
  setState({
    crashMarkerAvailable: available,
    crashMarkerEnabled: enabled,
    crashMarker: marker,
  });
  return marker;
};

export const clearCrashMarker = (): void => {
  try {
    androidBridge()?.clearCrashMarker?.();
  } catch {
    // Bridge unavailable; clear local state anyway.
  }
  setState({ crashMarker: null });
};

export const setCrashMarkerEnabled = (enabled: boolean): void => {
  try {
    androidBridge()?.setCrashMarkerEnabled?.(enabled);
  } catch {
    // Bridge unavailable; keep the local state in step.
  }
  setState({
    crashMarkerEnabled: enabled,
    crashMarker: enabled ? state.crashMarker : null,
  });
};

export const recordNativeFailure = (input: {
  kind: NativeFailureKind;
  code?: string;
  message?: string;
}): NativeFailure => {
  const code = truncate(redactSensitiveText(input.code?.trim() ?? ''), 80);
  const message = truncate(redactSensitiveText(input.message?.trim() ?? ''));
  const failure: NativeFailure = {
    id: `${Date.now()}-${++failureSeq}`,
    atIso: new Date().toISOString(),
    kind: input.kind,
    code:
      code || (input.kind === 'service' ? 'service-failed' : 'playback-failed'),
    message: message || code || 'Native playback failed',
  };
  setState({
    nativeFailures: [failure, ...state.nativeFailures].slice(
      0,
      MAX_NATIVE_FAILURES,
    ),
  });
  return failure;
};

export const clearNativeFailures = (): void => {
  if (state.nativeFailures.length === 0) {
    return;
  }
  setState({ nativeFailures: [] });
};

export const formatDiagnosticsForExport = (): string[] => {
  const lines: string[] = [];
  if (state.crashMarker) {
    lines.push(
      `# Last session marker: ${state.crashMarker.kind} at ${state.crashMarker.atIso}`,
    );
    lines.push(
      `# Marker detail: ${redactSensitiveText(state.crashMarker.detail)}`,
    );
  }
  if (state.nativeFailures.length > 0) {
    lines.push('# Native playback failures:');
    for (const failure of state.nativeFailures) {
      lines.push(
        `# [${failure.atIso}] ${failure.kind} ${redactSensitiveText(failure.code)}: ${redactSensitiveText(failure.message)}`,
      );
    }
  }
  return lines;
};

/**
 * Called once during app startup so a marker from the previous session is
 * surfaced in the local log; nothing leaves the device.
 */
export const initDiagnostics = (): void => {
  const marker = loadCrashMarkerFromNative();
  if (!marker) {
    return;
  }
  const key = `${marker.kind}|${marker.atIso}|${marker.detail}`;
  if (key === loggedMarkerKey) {
    return;
  }
  loggedMarkerKey = key;
  void Logger.app.warn(
    `Last session ${marker.kind} marker (${marker.atIso}): ${marker.detail}`,
  );
};

export const resetDiagnosticsForTesting = (): void => {
  state = INITIAL_STATE;
  failureSeq = 0;
  loggedMarkerKey = '';
  emit();
};
