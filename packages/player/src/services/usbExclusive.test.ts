import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingsStore } from '../stores/settingsStore';
import { registerBuiltInCoreSettings } from './coreSettings';
import {
  configureNativeUsbExclusive,
  parseAudioOutputInfo,
  parseUsbAudioDevices,
  readUsbExclusiveSettings,
  USB_EXCLUSIVE_SETTING_KEY,
  USB_PREFERRED_DEVICE_SETTING_KEY,
  usbExclusiveAvailability,
  usbFallbackReasonKey,
} from './usbExclusive';

describe('usbExclusive settings and bridge gating', () => {
  beforeEach(() => {
    useSettingsStore.setState({ definitions: {}, values: {} });
    registerBuiltInCoreSettings();
  });

  it('registers the exclusive USB opt-in off by default and hidden from the generic settings list', () => {
    const definitions = useSettingsStore.getState().definitions;
    expect(definitions[USB_EXCLUSIVE_SETTING_KEY]).toMatchObject({
      kind: 'boolean',
      default: false,
      hidden: true,
    });
    expect(definitions[USB_PREFERRED_DEVICE_SETTING_KEY]).toMatchObject({
      kind: 'string',
      default: '',
      hidden: true,
    });
    expect(readUsbExclusiveSettings()).toEqual({
      enabled: false,
      preferredDeviceId: 0,
    });
  });

  it('reads the opt-in and preferred device id from settings', () => {
    useSettingsStore.setState({
      values: {
        [USB_EXCLUSIVE_SETTING_KEY]: true,
        [USB_PREFERRED_DEVICE_SETTING_KEY]: '42',
      },
    });
    expect(readUsbExclusiveSettings()).toEqual({
      enabled: true,
      preferredDeviceId: 42,
    });

    useSettingsStore.setState({
      values: {
        [USB_EXCLUSIVE_SETTING_KEY]: true,
        [USB_PREFERRED_DEVICE_SETTING_KEY]: 'not-a-device',
      },
    });
    expect(readUsbExclusiveSettings().preferredDeviceId).toBe(0);
  });

  it('only calls the native bridge when playbackConfigureUsbExclusive exists', () => {
    const configure = vi.fn();
    expect(
      configureNativeUsbExclusive(
        { playbackConfigureUsbExclusive: configure },
        { enabled: true, preferredDeviceId: 3 },
      ),
    ).toBe(true);
    expect(configure).toHaveBeenCalledWith(true, 3);

    expect(
      configureNativeUsbExclusive(undefined, {
        enabled: true,
        preferredDeviceId: 0,
      }),
    ).toBe(false);
    expect(
      configureNativeUsbExclusive({} as never, {
        enabled: false,
        preferredDeviceId: 0,
      }),
    ).toBe(false);
  });

  it('returns false instead of throwing when the bridge call fails', () => {
    const configure = vi.fn(() => {
      throw new Error('bridge gone');
    });
    expect(
      configureNativeUsbExclusive(
        { playbackConfigureUsbExclusive: configure },
        { enabled: true, preferredDeviceId: 0 },
      ),
    ).toBe(false);
  });
});

describe('usbExclusive output diagnostics parsing', () => {
  it('parses valid output info and rejects garbage', () => {
    expect(parseAudioOutputInfo(null)).toBeNull();
    expect(parseAudioOutputInfo('not json')).toBeNull();
    expect(parseAudioOutputInfo('[]')).toBeNull();
    expect(
      parseAudioOutputInfo(
        JSON.stringify({
          isUsbDac: true,
          apiLevel: 35,
          exclusiveActive: true,
          bitPerfectMixer: true,
        }),
      ),
    ).toMatchObject({ isUsbDac: true, apiLevel: 35, exclusiveActive: true });
  });

  it('parses Bluetooth route and LDAC-capable sample rate fields', () => {
    expect(
      parseAudioOutputInfo(
        JSON.stringify({
          deviceName: 'WH-1000XM5',
          deviceType: 'bluetooth',
          isBluetoothOutput: true,
          bluetoothProfile: 'A2DP',
          bluetoothMaxSampleRate: 96000,
          bluetoothSampleRates: '44100,48000,96000',
        }),
      ),
    ).toMatchObject({
      deviceType: 'bluetooth',
      isBluetoothOutput: true,
      bluetoothProfile: 'A2DP',
      bluetoothMaxSampleRate: 96000,
    });
  });

  it('parses and normalizes the usb device list', () => {
    expect(parseUsbAudioDevices(undefined)).toEqual([]);
    expect(parseUsbAudioDevices('{bad')).toEqual([]);
    expect(
      parseUsbAudioDevices(
        JSON.stringify([
          {
            id: 9,
            name: 'DragonFly',
            type: 'usb',
            sampleRates: [44100, 48000, 'bad'],
            bitPerfectMixerSupported: true,
            mixerFormatCount: 2,
          },
          { name: 'missing id' },
        ]),
      ),
    ).toEqual([
      {
        id: 9,
        name: 'DragonFly',
        type: 'usb',
        sampleRates: [44100, 48000],
        bitPerfectMixerSupported: true,
        mixerFormatCount: 2,
      },
    ]);
  });

  it('gates availability on USB DAC, Android 14 and mixer support', () => {
    expect(usbExclusiveAvailability(null)).toEqual({
      available: false,
      reason: 'unavailable',
    });
    expect(usbExclusiveAvailability({ isUsbDac: false })).toEqual({
      available: false,
      reason: 'no_dac',
    });
    expect(usbExclusiveAvailability({ isUsbDac: true, apiLevel: 33 })).toEqual({
      available: false,
      reason: 'requires_android_14',
    });
    expect(
      usbExclusiveAvailability({
        isUsbDac: true,
        apiLevel: 34,
        exclusiveUsbSupported: false,
      }),
    ).toEqual({ available: false, reason: 'mixer_unsupported' });
    expect(
      usbExclusiveAvailability({
        isUsbDac: true,
        apiLevel: 34,
        exclusiveUsbSupported: true,
      }),
    ).toEqual({ available: true, reason: 'ready' });
  });

  it('maps fallback reasons to known translation keys only', () => {
    expect(usbFallbackReasonKey('requires_android_14')).toBe(
      'requires_android_14',
    );
    expect(usbFallbackReasonKey('made_up')).toBe('unknown');
    expect(usbFallbackReasonKey(undefined)).toBe('unknown');
  });
});
