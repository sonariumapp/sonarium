import {
  getSetting,
  setSetting,
  useSettingsStore,
} from '../stores/settingsStore';

const PERFORMANCE_SETTING_ID = 'core.appearance.performanceMode';

const isNativePowerSave = (): boolean => {
  try {
    return (
      window.SonariumAndroid?.isPowerSaveMode?.() === true ||
      document.documentElement.getAttribute('data-power-save') === 'true'
    );
  } catch {
    return false;
  }
};

const apply = (): void => {
  // Battery saver / power-save auto-enables performance mode behavior.
  const enabled =
    Boolean(getSetting(PERFORMANCE_SETTING_ID)) || isNativePowerSave();
  document.documentElement.dataset.performance = enabled ? 'true' : 'false';
};

const LOW_RAM_AUTO_KEY = 'sonarium.lowRam.performanceApplied.v1';

const markLowRamApplied = (): void => {
  try {
    localStorage.setItem(LOW_RAM_AUTO_KEY, '1');
  } catch {
    // storage unavailable
  }
};

export const initPerformanceMode = (): (() => void) => {
  // Auto-enable once on a low-RAM device. The user can turn it off afterwards
  // and the flag keeps it off on the next launch. Never override a setting the
  // user already persisted (for example after a backup restore or upgrade).
  try {
    let alreadyApplied = false;
    try {
      alreadyApplied = Boolean(localStorage.getItem(LOW_RAM_AUTO_KEY));
    } catch {
      alreadyApplied = false;
    }
    const hasExplicitValue =
      useSettingsStore.getState().values[PERFORMANCE_SETTING_ID] !== undefined;
    if (
      window.SonariumAndroid?.isLowRamDevice?.() === true &&
      !alreadyApplied
    ) {
      if (hasExplicitValue) {
        markLowRamApplied();
      } else {
        void setSetting(PERFORMANCE_SETTING_ID, true)
          .then(() => {
            markLowRamApplied();
            apply();
          })
          .catch(() => {});
      }
    }
  } catch {
    // The bridge can be unavailable in tests.
  }
  apply();
  const unsubSettings = useSettingsStore.subscribe(() => apply());

  // React to battery saver / power-save changes.
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    const observer = new MutationObserver(() => apply());
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-power-save'],
    });
    const onVisibility = () => apply();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    return () => {
      unsubSettings();
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
    };
  }
  return unsubSettings;
};
