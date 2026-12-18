import { afterEach, describe, expect, it } from 'vitest';

import { useSettingsStore } from '../stores/settingsStore';
import { playbackSettings } from './playbackSettings';

describe('playbackSettings', () => {
  afterEach(() => {
    useSettingsStore.setState({ values: {} });
  });

  it('validates persisted repeat, shuffle and shuffle mode values', () => {
    useSettingsStore.setState({
      values: {
        'core.playback.repeat': 'invalid',
        'core.playback.shuffle': 'true',
        'core.playback.shuffleMode': 'unknown',
      },
    });

    expect(playbackSettings.repeatMode).toBe('off');
    expect(playbackSettings.shuffleEnabled).toBe(false);
    expect(playbackSettings.shuffleMode).toBe('random');

    useSettingsStore.setState({
      values: {
        'core.playback.repeat': 'all',
        'core.playback.shuffle': true,
        'core.playback.shuffleMode': 'balanced',
      },
    });
    expect(playbackSettings.repeatMode).toBe('all');
    expect(playbackSettings.shuffleEnabled).toBe(true);
    expect(playbackSettings.shuffleMode).toBe('balanced');
  });
});
