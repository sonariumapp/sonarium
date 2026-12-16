import { useMemo } from 'react';

import type { Artwork, ArtworkPurpose, ArtworkSet } from '@nuclearplayer/model';

import { filterArtworkUrl, pickArtwork } from '../services/artwork';
import { STRICT_OFFLINE_SETTING_ID } from '../services/privacyGuard';
import { useSettingsStore } from '../stores/settingsStore';

export const useStrictOfflineEnabled = (): boolean =>
  useSettingsStore(
    (state) => state.getValue(STRICT_OFFLINE_SETTING_ID) === true,
  );

export const useAllowedArtworkUrl = (url?: string): string | undefined => {
  const strictOffline = useStrictOfflineEnabled();
  return useMemo(
    () => filterArtworkUrl(url, strictOffline),
    [url, strictOffline],
  );
};

export const useArtwork = (
  set: ArtworkSet | undefined,
  purpose: ArtworkPurpose,
  targetPx: number,
): Artwork | undefined => {
  const strictOffline = useStrictOfflineEnabled();
  return useMemo(
    () => pickArtwork(set, purpose, targetPx, strictOffline),
    [set, purpose, targetPx, strictOffline],
  );
};
