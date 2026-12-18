import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearCrashMarker,
  clearNativeFailures,
  formatDiagnosticsForExport,
  getDiagnosticsState,
  loadCrashMarkerFromNative,
  parseCrashMarker,
  recordNativeFailure,
  resetDiagnosticsForTesting,
  setCrashMarkerEnabled,
} from './diagnostics';

describe('diagnostics', () => {
  const originalAndroid = window.SonariumAndroid;

  beforeEach(() => {
    resetDiagnosticsForTesting();
    delete window.SonariumAndroid;
  });

  afterEach(() => {
    resetDiagnosticsForTesting();
    window.SonariumAndroid = originalAndroid;
  });

  it('parses local crash markers and redacts their details', () => {
    const marker = parseCrashMarker(
      JSON.stringify({
        kind: 'crash',
        atIso: '2026-12-18T10:00:00Z',
        detail: 'IllegalStateException: failed https://x.test/a?token=secret',
      }),
    );
    expect(marker).toEqual({
      kind: 'crash',
      atIso: '2026-12-18T10:00:00Z',
      detail: 'IllegalStateException: failed https://x.test/a?[REDACTED]',
    });
    expect(parseCrashMarker('')).toBeNull();
    expect(parseCrashMarker('{"kind":"other"}')).toBeNull();
    expect(parseCrashMarker('not json')).toBeNull();
  });

  it('loads and clears the Android marker through the bridge', () => {
    const bridge = {
      getCrashMarker: vi.fn(() =>
        JSON.stringify({
          kind: 'anr',
          atIso: '2026-12-18T10:00:00Z',
          detail: 'UI thread stopped responding for 5s',
        }),
      ),
      isCrashMarkerEnabled: vi.fn(() => true),
      clearCrashMarker: vi.fn(() => 'OK'),
      setCrashMarkerEnabled: vi.fn(() => 'OK'),
    };
    window.SonariumAndroid = bridge as unknown as Window['SonariumAndroid'];

    const marker = loadCrashMarkerFromNative();
    expect(marker?.kind).toBe('anr');
    expect(getDiagnosticsState()).toMatchObject({
      crashMarkerAvailable: true,
      crashMarkerEnabled: true,
      crashMarker: { kind: 'anr' },
    });

    clearCrashMarker();
    expect(bridge.clearCrashMarker).toHaveBeenCalledOnce();
    expect(getDiagnosticsState().crashMarker).toBeNull();

    loadCrashMarkerFromNative();
    setCrashMarkerEnabled(false);
    expect(bridge.setCrashMarkerEnabled).toHaveBeenCalledWith(false);
    expect(getDiagnosticsState()).toMatchObject({
      crashMarkerEnabled: false,
      crashMarker: null,
    });
  });

  it('stores only redacted native failures and keeps the newest five', () => {
    for (let i = 0; i < 6; i++) {
      recordNativeFailure({
        kind: 'playback',
        code: `ERROR_${i}`,
        message: `failed https://cdn.test/${i}?token=secret-${i}`,
      });
    }
    const failures = getDiagnosticsState().nativeFailures;
    expect(failures).toHaveLength(5);
    expect(failures[0]?.code).toBe('ERROR_5');
    expect(failures[0]?.message).toBe('failed https://cdn.test/5?[REDACTED]');
    expect(JSON.stringify(failures)).not.toContain('secret-');

    clearNativeFailures();
    expect(getDiagnosticsState().nativeFailures).toEqual([]);
  });

  it('formats diagnostics for export without secrets', () => {
    window.SonariumAndroid = {
      getCrashMarker: () =>
        JSON.stringify({
          kind: 'crash',
          atIso: '2026-12-18T10:00:00Z',
          detail: 'crash at https://x.test/a?token=marker-secret',
        }),
      isCrashMarkerEnabled: () => true,
    } as unknown as Window['SonariumAndroid'];
    loadCrashMarkerFromNative();
    recordNativeFailure({
      kind: 'service',
      code: 'background-start',
      message: 'SecurityException: https://x.test/start?token=failure-secret',
    });

    const lines = formatDiagnosticsForExport().join('\n');
    expect(lines).toContain(
      '# Last session marker: crash at 2026-12-18T10:00:00Z',
    );
    expect(lines).toContain('https://x.test/a?[REDACTED]');
    expect(lines).toContain('# Native playback failures:');
    expect(lines).toContain('service background-start');
    expect(lines).toContain('https://x.test/start?[REDACTED]');
    expect(lines).not.toContain('marker-secret');
    expect(lines).not.toContain('failure-secret');
  });
});
