import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { STRICT_OFFLINE_SETTING_ID } from '../services/privacyGuard';
import { setSetting } from '../stores/settingsStore';
import { useAllowedArtworkUrl } from './useArtworkUrl';

const setStrictOffline = (value: boolean): Promise<void> =>
  setSetting(STRICT_OFFLINE_SETTING_ID, value);

describe('useAllowedArtworkUrl', () => {
  beforeEach(async () => {
    await setStrictOffline(false);
  });

  afterEach(async () => {
    await setStrictOffline(false);
  });

  it('reactively hides remote artwork when strict offline is toggled on', async () => {
    const { result } = renderHook(() =>
      useAllowedArtworkUrl('https://cdn.example.com/cover.jpg'),
    );

    expect(result.current).toBe('https://cdn.example.com/cover.jpg');

    await act(async () => {
      await setStrictOffline(true);
    });

    expect(result.current).toBeUndefined();

    await act(async () => {
      await setStrictOffline(false);
    });

    expect(result.current).toBe('https://cdn.example.com/cover.jpg');
  });

  it('never hides local artwork', async () => {
    await setStrictOffline(true);
    const { result } = renderHook(() =>
      useAllowedArtworkUrl('asset://localhost/cover.jpg'),
    );

    expect(result.current).toBe('asset://localhost/cover.jpg');
  });
});
