import { describe, expect, it } from 'vitest';

import {
  detectDeviceTier,
  LOW_TIER_MAX_ARTWORK_PX,
  parseAndroidVersion,
  parseBridgeCapabilities,
  parseWebViewMajor,
} from './deviceTier';

describe('device tier detection', () => {
  it('keeps a modern phone on the standard tier', () => {
    const profile = detectDeviceTier({
      android: true,
      androidVersion: 14,
      webViewMajor: 130,
      deviceMemoryGb: 8,
      hardwareConcurrency: 8,
      lowRamDevice: false,
    });
    expect(profile.tier).toBe('standard');
    expect(profile.reasons).toEqual([]);
    expect(profile.maxPluginConcurrency).toBe(3);
    expect(profile.maxArtworkTargetPx).toBeGreaterThanOrEqual(512);
    expect(profile.allowsStreamPrefetch).toBe(true);
  });

  it('marks a low-RAM device as low and caps work', () => {
    const profile = detectDeviceTier({
      android: true,
      androidVersion: 11,
      lowRamDevice: true,
    });
    expect(profile.tier).toBe('low');
    expect(profile.reasons).toContain('low-ram-device');
    expect(profile.maxPluginConcurrency).toBe(1);
    expect(profile.maxArtworkTargetPx).toBe(LOW_TIER_MAX_ARTWORK_PX);
    expect(profile.allowsStreamPrefetch).toBe(false);
  });

  it('marks armv7, old android and old webviews as low', () => {
    expect(
      detectDeviceTier({ android: true, androidVersion: 12, abi32: true })
        .reasons,
    ).toContain('abi-32');
    expect(
      detectDeviceTier({ android: true, androidVersion: 9, webViewMajor: 70 })
        .reasons,
    ).toEqual(expect.arrayContaining(['old-android', 'old-webview']));
  });

  it('marks 4 cores as low only without enough memory', () => {
    expect(
      detectDeviceTier({
        android: true,
        androidVersion: 12,
        hardwareConcurrency: 4,
        deviceMemoryGb: 4,
      }).tier,
    ).toBe('low');
    expect(
      detectDeviceTier({
        android: true,
        androidVersion: 12,
        hardwareConcurrency: 4,
        deviceMemoryGb: 8,
        totalRamMb: 8192,
      }).tier,
    ).toBe('standard');
    expect(
      detectDeviceTier({
        android: true,
        androidVersion: 11,
        hardwareConcurrency: 2,
        totalRamMb: 2048,
      }).reasons,
    ).toEqual(expect.arrayContaining(['few-cores', 'low-ram']));
  });

  it('does not apply android heuristics to non-android browsers', () => {
    const profile = detectDeviceTier({
      android: false,
      hardwareConcurrency: 2,
      deviceMemoryGb: 2,
    });
    expect(profile.tier).toBe('standard');
  });

  it('stops prefetch on save-data or 2g connections without flattening ui', () => {
    const saveData = detectDeviceTier({
      android: true,
      androidVersion: 14,
      hardwareConcurrency: 8,
      deviceMemoryGb: 8,
      saveData: true,
    });
    expect(saveData.tier).toBe('standard');
    expect(saveData.allowsStreamPrefetch).toBe(false);
    expect(
      detectDeviceTier({
        android: true,
        androidVersion: 14,
        hardwareConcurrency: 8,
        deviceMemoryGb: 8,
        effectiveType: '2g',
      }).allowsStreamPrefetch,
    ).toBe(false);
  });
});

describe('device signals parsing', () => {
  it('parses android and webview versions from the user agent', () => {
    expect(
      parseAndroidVersion(
        'Mozilla/5.0 (Linux; Android 8.1.0; KYF42) Chrome/66.0.0.0',
      ),
    ).toBe(8);
    expect(parseWebViewMajor('Chrome/66.0.3359.158 Mobile')).toBe(66);
    expect(parseAndroidVersion('Mozilla/5.0 (X11; Linux x86_64)')).toBe(
      undefined,
    );
  });

  it('maps android sdk levels to the right major version', () => {
    expect(parseBridgeCapabilities({ sdkInt: 27 })).toEqual({
      androidVersion: 8,
    });
    expect(parseBridgeCapabilities({ sdkInt: 29 })).toEqual({
      androidVersion: 10,
    });
    expect(parseBridgeCapabilities({ sdkInt: 30 })).toEqual({
      androidVersion: 11,
    });
    expect(parseBridgeCapabilities({ sdkInt: 33 })).toEqual({
      androidVersion: 13,
    });
    expect(parseBridgeCapabilities({ sdkInt: 36 })).toEqual({
      androidVersion: 16,
    });
  });

  it('parses bridge capabilities and ignores malformed payloads', () => {
    expect(
      parseBridgeCapabilities(
        JSON.stringify({
          sdkInt: 30,
          totalRamMb: 1024,
          cores: 4,
          webViewMajor: 83,
          abi32: true,
          lowRamDevice: true,
        }),
      ),
    ).toEqual({
      androidVersion: 11,
      totalRamMb: 1024,
      cores: 4,
      webViewMajor: 83,
      abi32: true,
      lowRamDevice: true,
    });
    expect(parseBridgeCapabilities('not json')).toEqual({});
    expect(parseBridgeCapabilities(null)).toEqual({});
  });
});
