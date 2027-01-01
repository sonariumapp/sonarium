import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import { SoundProvider } from './SoundProvider';

const nativeSoundSpy = vi.fn();

vi.mock('./NativeSound', () => ({
  nativePlaybackAvailable: () => true,
  NativeSound: (props: Record<string, unknown>) => {
    nativeSoundSpy(props);
    return null;
  },
}));

vi.mock('@nuclearplayer/hifi', () => ({
  LoggerProvider: { init: vi.fn() },
  Sound: () => null,
  SoundError: class SoundError extends Error {
    code = 'test';
    details = '';
  },
}));

vi.mock('../services/playback', () => ({
  playbackManager: {
    observePlaybackDuration: vi.fn(),
    finishTrack: vi.fn(),
    sourceReady: vi.fn(),
    sourceFailed: vi.fn(),
  },
}));

vi.mock('../services/mobileEnhancements', () => ({
  disposeActiveDspGraph: vi.fn(),
  syncAudioElementDsp: vi.fn(),
}));

describe('SoundProvider', () => {
  beforeEach(() => {
    nativeSoundSpy.mockClear();
    useSoundStore.setState({
      src: { url: 'http://127.0.0.1:9100/stream' },
      status: 'playing',
      seek: 0,
      seekVersion: 0,
      srcItemId: 'item-1',
      duration: 100,
      position: 0,
      playbackError: null,
    });
    useSettingsStore.setState({
      definitions: {
        'core.playback.volume': {
          id: 'playback.volume',
          title: 'Volume',
          category: 'playback',
          kind: 'number',
          default: 1,
          hidden: true,
          source: { type: 'core' },
        },
        'core.playback.muted': {
          id: 'playback.muted',
          title: 'Muted',
          category: 'playback',
          kind: 'boolean',
          default: false,
          hidden: true,
          source: { type: 'core' },
        },
      },
      values: {},
      loaded: true,
    });
  });

  it('uses the stored volume on first render instead of defaulting to 100%', () => {
    useSettingsStore.setState((state) => ({
      values: {
        ...state.values,
        'core.playback.volume': 0.3,
        'core.playback.muted': false,
      },
    }));

    render(
      <SoundProvider>
        <div />
      </SoundProvider>,
    );

    expect(nativeSoundSpy).toHaveBeenCalled();
    const props = nativeSoundSpy.mock.calls[0][0] as { volume: number };
    expect(props.volume).toBe(30);
  });

  it('mutes when the muted setting is enabled', () => {
    useSettingsStore.setState((state) => ({
      values: {
        ...state.values,
        'core.playback.volume': 0.8,
        'core.playback.muted': true,
      },
    }));

    render(
      <SoundProvider>
        <div />
      </SoundProvider>,
    );

    const props = nativeSoundSpy.mock.calls[0][0] as { volume: number };
    expect(props.volume).toBe(0);
  });
});
