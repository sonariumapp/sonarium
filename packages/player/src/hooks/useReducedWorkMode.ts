import { useSyncExternalStore } from 'react';

import { isReducedWorkActive } from '../services/deviceTier';
import { PERFORMANCE_SETTING_ID } from '../services/performanceMode';
import { useSettingsStore } from '../stores/settingsStore';

const ATTRIBUTES = ['data-performance', 'data-power-save'];

// One shared observer for every consumer instead of one MutationObserver per
// mounted hook. The snapshot is a boolean, so React can compare it cheaply.
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  if (!observer && typeof document !== 'undefined') {
    observer = new MutationObserver(() => {
      listeners.forEach((notify) => notify());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ATTRIBUTES,
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && observer) {
      observer.disconnect();
      observer = null;
    }
  };
};

/**
 * True when the app should cut non-essential work (power-save, the user's
 * performance mode, or the auto-applied performance attribute on low-end
 * devices). Reads the performance setting reactively and tracks the
 * data-performance / data-power-save attributes that performanceMode and
 * usePowerSaveMode own.
 */
export const useReducedWorkMode = (): boolean => {
  const performanceMode = useSettingsStore((state) =>
    Boolean(state.getValue(PERFORMANCE_SETTING_ID)),
  );
  const attributeReduced = useSyncExternalStore(
    subscribe,
    isReducedWorkActive,
    () => false,
  );

  return performanceMode || attributeReduced;
};
