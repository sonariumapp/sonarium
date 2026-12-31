import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  readLocalAudioPermission,
  readNotificationPermission,
  requestLocalAudioPermission,
  requestNotificationPermission,
  type AndroidPermissionBridge,
} from './androidPermissions';

describe('androidPermissions', () => {
  afterEach(() => {
    delete window.SonariumAndroid;
  });

  it('reads permission state and tolerates missing or throwing bridge methods', () => {
    expect(readNotificationPermission({})).toBeNull();
    expect(readLocalAudioPermission({})).toBeNull();
    expect(
      readNotificationPermission({ hasNotificationPermission: () => true }),
    ).toBe(true);
    expect(
      readLocalAudioPermission({ hasLocalAudioPermission: () => false }),
    ).toBe(false);
    expect(
      readNotificationPermission({
        hasNotificationPermission: () => {
          throw new Error('bridge down');
        },
      }),
    ).toBeNull();
  });

  it('requests notification permission only when missing', () => {
    const request = vi.fn(() => true);
    const openSettings = vi.fn(() => true);
    const bridge: AndroidPermissionBridge = {
      hasNotificationPermission: () => false,
      requestNotificationPermission: request,
      openNotificationSettings: openSettings,
    };
    expect(requestNotificationPermission(bridge)).toBe('requested');
    expect(request).toHaveBeenCalledTimes(1);
    expect(openSettings).not.toHaveBeenCalled();

    expect(
      requestNotificationPermission({
        hasNotificationPermission: () => true,
        requestNotificationPermission: request,
      }),
    ).toBe('granted');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('opens notification settings after denial or when retrying', () => {
    const openSettings = vi.fn(() => true);
    const bridge: AndroidPermissionBridge = {
      hasNotificationPermission: () => false,
      requestNotificationPermission: () => false,
      openNotificationSettings: openSettings,
    };
    expect(requestNotificationPermission(bridge)).toBe('settings');
    expect(openSettings).toHaveBeenCalledTimes(1);

    const retryBridge: AndroidPermissionBridge = {
      hasNotificationPermission: () => false,
      requestNotificationPermission: vi.fn(() => true),
      openNotificationSettings: openSettings,
    };
    expect(requestNotificationPermission(retryBridge, true)).toBe('settings');
    expect(retryBridge.requestNotificationPermission).not.toHaveBeenCalled();
  });

  it('returns unavailable when the bridge cannot open settings', () => {
    expect(requestNotificationPermission({})).toBe('unavailable');
    expect(
      requestNotificationPermission({
        hasNotificationPermission: () => false,
        requestNotificationPermission: () => false,
      }),
    ).toBe('unavailable');
  });

  it('requests local audio permission and falls back to app settings', () => {
    const request = vi.fn(() => true);
    expect(
      requestLocalAudioPermission({
        hasLocalAudioPermission: () => false,
        requestLocalAudioPermission: request,
      }),
    ).toBe('requested');
    expect(request).toHaveBeenCalledTimes(1);

    const openAppSettings = vi.fn(() => true);
    expect(
      requestLocalAudioPermission({
        hasLocalAudioPermission: () => false,
        requestLocalAudioPermission: () => false,
        openAppSettings,
      }),
    ).toBe('settings');
    expect(openAppSettings).toHaveBeenCalledTimes(1);

    expect(
      requestLocalAudioPermission({
        hasLocalAudioPermission: () => true,
      }),
    ).toBe('granted');
    expect(requestLocalAudioPermission({})).toBe('unavailable');
  });

  it('uses window.SonariumAndroid when no bridge is passed', () => {
    window.SonariumAndroid = {
      hasNotificationPermission: () => false,
      requestNotificationPermission: () => true,
    };
    expect(requestNotificationPermission()).toBe('requested');
  });
});
