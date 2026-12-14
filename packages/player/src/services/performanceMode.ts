import {
  getSetting,
  setSetting,
  useSettingsStore,
} from '../stores/settingsStore';

const PERFORMANCE_SETTING_ID = 'core.appearance.performanceMode';

const apply = (): void => {
  const enabled = Boolean(getSetting(PERFORMANCE_SETTING_ID));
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
      void setSetting(PERFORMANCE_SETTING_ID, true)
        .then(() => {
          try {
            localStorage.setItem(LOW_RAM_AUTO_KEY, '1');
          } catch {
            // storage unavailable
          }
          apply();
        })
        .catch(() => {});
    }
  } catch {
    // The bridge or storage can be unavailable in tests.
  }
  apply();
  return useSettingsStore.subscribe(() => apply());
};
