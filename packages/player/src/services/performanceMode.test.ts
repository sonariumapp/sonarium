import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingsStore } from '../stores/settingsStore';
import { resetDeviceTierCache } from './deviceTier';
import { initPerformanceMode } from './performanceMode';

const SETTING_ID = 'core.appearance.performanceMode';
const FLAG = 'sonarium.lowRam.performanceApplied.v1';

describe('initPerformanceMode', () => {
  const originalAndroid = window.SonariumAndroid;

  beforeEach(() => {
    localStorage.clear();
    resetDeviceTierCache();
    useSettingsStore.setState({
      definitions: {
        [SETTING_ID]: {
          id: 'appearance.performanceMode',
          title: 'Performance mode',
          category: 'appearance',
          kind: 'boolean',
          default: false,
        },
      },
      values: {},
      loaded: true,
    });
    window.SonariumAndroid = {
      ...originalAndroid,
      isLowRamDevice: () => true,
    };
  });

  afterEach(() => {
    window.SonariumAndroid = originalAndroid;
    resetDeviceTierCache();
    delete document.documentElement.dataset.performance;
    delete document.documentElement.dataset.deviceTier;
  });

  it('auto-enables once on a low-RAM device without an explicit setting', async () => {
    const unsubscribe = initPerformanceMode();
    await vi.waitFor(() => {
      expect(localStorage.getItem(FLAG)).toBe('1');
    });
    expect(useSettingsStore.getState().values[SETTING_ID]).toBe(true);
    expect(document.documentElement.dataset.performance).toBe('true');
    expect(document.documentElement.dataset.deviceTier).toBe('low');
    unsubscribe();
  });

  it('does not override an explicitly saved choice', async () => {
    useSettingsStore.setState({
      values: { [SETTING_ID]: false },
    });

    const unsubscribe = initPerformanceMode();
    await Promise.resolve();

    expect(useSettingsStore.getState().values[SETTING_ID]).toBe(false);
    expect(localStorage.getItem(FLAG)).toBe('1');
    expect(document.documentElement.dataset.performance).toBe('false');
    unsubscribe();
  });

  it('does not re-enable after the low-RAM flag is set', async () => {
    localStorage.setItem(FLAG, '1');
    useSettingsStore.setState({ values: { [SETTING_ID]: false } });

    const unsubscribe = initPerformanceMode();
    await Promise.resolve();

    expect(useSettingsStore.getState().values[SETTING_ID]).toBe(false);
    unsubscribe();
  });

  it('reacts when the performance mode setting changes', () => {
    localStorage.setItem(FLAG, '1');
    useSettingsStore.setState({ values: { [SETTING_ID]: false } });

    const unsubscribe = initPerformanceMode();
    expect(document.documentElement.dataset.performance).toBe('false');

    useSettingsStore.setState({ values: { [SETTING_ID]: true } });
    expect(document.documentElement.dataset.performance).toBe('true');

    useSettingsStore.setState({ values: { [SETTING_ID]: false } });
    expect(document.documentElement.dataset.performance).toBe('false');
    unsubscribe();
  });

  it('leaves standard devices alone and marks them standard', async () => {
    window.SonariumAndroid = { ...originalAndroid };
    resetDeviceTierCache();
    useSettingsStore.setState({ values: {} });

    const unsubscribe = initPerformanceMode();
    await Promise.resolve();

    expect(useSettingsStore.getState().values[SETTING_ID]).toBeUndefined();
    expect(document.documentElement.dataset.performance).toBe('false');
    expect(document.documentElement.dataset.deviceTier).toBe('standard');
    unsubscribe();
  });
});
