import { useEffect, useState } from 'react';

import { useSettingsStore } from '../stores/settingsStore';

const readPowerSave = (): boolean =>
  typeof document !== 'undefined' &&
  document.documentElement.getAttribute('data-power-save') === 'true';

/**
 * True when the app should cut non-essential work (power-save or the user's
 * performance mode). Reads the performance setting reactively and tracks the
 * data-power-save attribute that usePowerSaveMode() owns.
 */
export const useReducedWorkMode = (): boolean => {
  const performanceMode = useSettingsStore((state) =>
    Boolean(state.getValue('core.appearance.performanceMode')),
  );
  const [powerSave, setPowerSave] = useState(readPowerSave);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const root = document.documentElement;
    const sync = () => setPowerSave(readPowerSave());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-power-save'],
    });
    return () => observer.disconnect();
  }, []);

  return performanceMode || powerSave;
};
