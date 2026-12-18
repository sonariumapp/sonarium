import type { RepeatMode } from '@nuclearplayer/model';

import type { ShuffleMode } from '../stores/queue/shuffleMode';
import {
  getSetting,
  setSetting,
  useSettingsStore,
} from '../stores/settingsStore';

const SHUFFLE = 'core.playback.shuffle';
const SHUFFLE_MODE = 'core.playback.shuffleMode';
const REPEAT = 'core.playback.repeat';
const VOLUME = 'core.playback.volume';
const MUTED = 'core.playback.muted';

const SHUFFLE_MODES: ShuffleMode[] = ['random', 'explore', 'balanced', 'smart'];
const REPEAT_MODES: RepeatMode[] = ['off', 'one', 'all'];

const isRepeatMode = (value: unknown): value is RepeatMode =>
  REPEAT_MODES.includes(value as RepeatMode);

class PlaybackSettings {
  get shuffleEnabled() {
    const value = getSetting(SHUFFLE);
    return typeof value === 'boolean' ? value : false;
  }

  get shuffleMode(): ShuffleMode {
    const value = getSetting(SHUFFLE_MODE);
    return SHUFFLE_MODES.includes(value as ShuffleMode)
      ? (value as ShuffleMode)
      : 'random';
  }

  get repeatMode(): RepeatMode {
    const value = getSetting(REPEAT);
    return isRepeatMode(value) ? value : 'off';
  }

  get volume() {
    return (getSetting(VOLUME) as number) ?? 1;
  }

  get muted() {
    return (getSetting(MUTED) as boolean) ?? false;
  }

  setShuffleEnabled(shuffleEnabled: boolean) {
    return setSetting(SHUFFLE, shuffleEnabled);
  }

  onShuffleModeChange(listener: (shuffleMode: ShuffleMode) => void) {
    this.onChange(() => this.shuffleMode, listener);
  }

  setRepeatMode(repeatMode: RepeatMode) {
    return setSetting(REPEAT, repeatMode);
  }

  setVolume(volume: number) {
    return setSetting(VOLUME, volume);
  }

  setMuted(muted: boolean) {
    return setSetting(MUTED, muted);
  }

  onShuffleChange(listener: (shuffleEnabled: boolean) => void) {
    this.onChange(() => this.shuffleEnabled, listener);
  }

  onRepeatModeChange(listener: (repeatMode: RepeatMode) => void) {
    this.onChange(() => this.repeatMode, listener);
  }

  onVolumeChange(listener: (volume: number) => void) {
    this.onChange(() => this.volume, listener);
  }

  private onChange<Value>(read: () => Value, listener: (value: Value) => void) {
    let previousValue = read();
    useSettingsStore.subscribe(() => {
      const value = read();
      if (value === previousValue) {
        return;
      }
      previousValue = value;
      listener(value);
    });
  }
}

export const playbackSettings = new PlaybackSettings();
