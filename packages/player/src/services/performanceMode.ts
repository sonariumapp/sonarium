import {
  getSetting,
  setSetting,
  useSettingsStore,
} from '../stores/settingsStore';

const apply = (): void => {
  const enabled = Boolean(getSetting('appearance.performanceMode'));
  document.documentElement.dataset.performance = enabled ? 'true' : 'false';
};

const LOW_RAM_AUTO_KEY = 'sonarium.lowRam.performanceApplied.v1';

export const initPerformanceMode = (): (() => void) => {
  // Auto-enable once on a low-RAM device. The user can turn it off afterwards
  // and the flag keeps it off on the next launch.
  try {
    if (
      window.SonariumAndroid?.isLowRamDevice?.() === true &&
      !localStorage.getItem(LOW_RAM_AUTO_KEY)
    ) {
      localStorage.setItem(LOW_RAM_AUTO_KEY, '1');
      void setSetting('appearance.performanceMode', true);
    }
  } catch {
    // The bridge or storage can be unavailable in tests.
  }
  apply();
  return useSettingsStore.subscribe(() => apply());
};
