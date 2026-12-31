import {
  getSetting,
  setSetting,
  useSettingsStore,
} from '../stores/settingsStore';
import { getDeviceTierProfile } from './deviceTier';

export const PERFORMANCE_SETTING_ID = 'core.appearance.performanceMode';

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
  const next = enabled ? 'true' : 'false';
  const root = document.documentElement;
  if (root.dataset.performance !== next) {
    root.dataset.performance = next;
  }
  const tier = getDeviceTierProfile().tier;
  if (root.dataset.deviceTier !== tier) {
    root.dataset.deviceTier = tier;
  }
};

const LOW_RAM_AUTO_KEY = 'sonarium.lowRam.performanceApplied.v1';

const markLowRamApplied = (): void => {
  try {
    localStorage.setItem(LOW_RAM_AUTO_KEY, '1');
  } catch {
    // storage unavailable
  }
};

const isLowEndDeviceForAutoMode = (): boolean => {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (
      root.dataset.lowRam === 'true' ||
      root.dataset.kyf42 === 'true' ||
      root.dataset.keypad === 'true'
    ) {
      return true;
    }
  }
  return getDeviceTierProfile().tier === 'low';
};

export const initPerformanceMode = (): (() => void) => {
  // Auto-enable once on a low-end device (low-RAM, few cores, old Android or
  // armv7). The user can turn it off afterwards and the flag keeps it off on
  // the next launch. Never override a setting the user already persisted (for
  // example after a backup restore or upgrade).
  try {
    let alreadyApplied = false;
    try {
      alreadyApplied = Boolean(localStorage.getItem(LOW_RAM_AUTO_KEY));
    } catch {
      alreadyApplied = false;
    }
    const hasExplicitValue =
      useSettingsStore.getState().values[PERFORMANCE_SETTING_ID] !== undefined;
    if (isLowEndDeviceForAutoMode() && !alreadyApplied) {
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
  const readPerformanceSetting = (
    state: ReturnType<typeof useSettingsStore.getState>,
  ): boolean =>
    Boolean(
      state.values[PERFORMANCE_SETTING_ID] !== undefined
        ? state.values[PERFORMANCE_SETTING_ID]
        : state.definitions[PERFORMANCE_SETTING_ID]?.default,
    );

  const unsubSettings = useSettingsStore.subscribe((state, previous) => {
    if (readPerformanceSetting(state) !== readPerformanceSetting(previous)) {
      apply();
    }
  });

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
