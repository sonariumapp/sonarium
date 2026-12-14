import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingsStore } from '../stores/settingsStore';
import { initPerformanceMode } from './performanceMode';

const SETTING_ID = 'core.appearance.performanceMode';
const FLAG = 'sonarium.lowRam.performanceApplied.v1';

describe('initPerformanceMode', () => {
  const originalAndroid = window.SonariumAndroid;

  beforeEach(() => {
    localStorage.clear();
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
    delete document.documentElement.dataset.performance;
  });

  it('auto-enables once on a low-RAM device without an explicit setting', async () => {
    const unsubscribe = initPerformanceMode();
    await vi.waitFor(() => {
      expect(localStorage.getItem(FLAG)).toBe('1');
    });
    expect(useSettingsStore.getState().values[SETTING_ID]).toBe(true);
    expect(document.documentElement.dataset.performance).toBe('true');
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
});
