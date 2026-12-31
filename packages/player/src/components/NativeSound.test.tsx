import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AudioSource } from '@nuclearplayer/hifi';

import {
  getDiagnosticsState,
  resetDiagnosticsForTesting,
} from '../services/diagnostics';
import { useMobileEnhancementsStore } from '../services/mobileEnhancements';
import { restoreNativePlaybackState } from '../services/nativePlaybackRestore';
import { playbackManager } from '../services/playback';
import { STRICT_OFFLINE_SETTING_ID } from '../services/privacyGuard';
import { useQueueStore } from '../stores/queue/queueStore';
import { setSetting, useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import { createQueueItem } from '../test/fixtures/queue';
import { NativeSound } from './NativeSound';

const currentSrc: AudioSource = {
  url: 'http://127.0.0.1:9100/stream/current',
  protocol: 'http',
};

const queueItemWithLocalStream = (
  id: string,
  url: string,
): ReturnType<typeof createQueueItem> => {
  const item = createQueueItem(id);
  return {
    ...item,
    id,
    status: 'success',
    track: {
      ...item.track,
      streamCandidates: [
        {
          id: `cand-${id}`,
          title: id,
          failed: false,
          source: { provider: 'test', id: `cand-${id}` },
          stream: {
            url,
            protocol: 'file',
            source: { provider: 'test', id: `cand-${id}` },
          },
        },
      ],
    },
  };
};

const Harness = ({
  onEnd,
  onError,
}: {
  onEnd?: () => void;
  onError?: (error: Error) => void;
}) => {
  const { src, status, seek, seekVersion } = useSoundStore();
  if (!src) {
    return null;
  }
  return (
    <NativeSound
      src={src}
      status={status}
      seek={seek}
      seekVersion={seekVersion}
      volume={100}
      onEnd={onEnd}
      onError={onError}
    />
  );
};

describe('NativeSound', () => {
  let bridge: {
    playbackSetQueue: ReturnType<typeof vi.fn>;
    playbackSetSource: ReturnType<typeof vi.fn>;
    playbackClearQueue: ReturnType<typeof vi.fn>;
    playbackPlay: ReturnType<typeof vi.fn>;
    playbackPause: ReturnType<typeof vi.fn>;
    playbackSeek: ReturnType<typeof vi.fn>;
    playbackSetVolume: ReturnType<typeof vi.fn>;
    playbackSetSpeed: ReturnType<typeof vi.fn>;
    playbackSetPreamp: ReturnType<typeof vi.fn>;
    playbackSetDsp: ReturnType<typeof vi.fn>;
    playbackSetReplayGain: ReturnType<typeof vi.fn>;
    playbackSetLimiter: ReturnType<typeof vi.fn>;
    playbackConfigureUsbExclusive: ReturnType<typeof vi.fn>;
    playbackIsPlaying: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    resetDiagnosticsForTesting();
    bridge = {
      playbackSetQueue: vi.fn(),
      playbackSetSource: vi.fn(),
      playbackClearQueue: vi.fn(),
      playbackPlay: vi.fn(),
      playbackPause: vi.fn(),
      playbackSeek: vi.fn(),
      playbackSetVolume: vi.fn(),
      playbackSetSpeed: vi.fn(),
      playbackSetPreamp: vi.fn(),
      playbackSetDsp: vi.fn(),
      playbackSetReplayGain: vi.fn(),
      playbackSetLimiter: vi.fn(),
      playbackConfigureUsbExclusive: vi.fn(),
      playbackIsPlaying: vi.fn(() => false),
    };
    window.SonariumAndroid = bridge as unknown as Window['SonariumAndroid'];
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
    useQueueStore.setState({
      items: [
        queueItemWithLocalStream('a', 'file:///music/a.flac'),
        queueItemWithLocalStream('b', 'file:///music/b.flac'),
      ],
      currentIndex: 0,
      playOrder: [],
      playCursor: 0,
      playNextTailId: null,
      isReady: true,
      isLoading: false,
    });
    useSoundStore.setState({
      src: currentSrc,
      status: 'playing',
      seek: 12,
      seekVersion: 0,
      seekTarget: undefined,
      seekTargetUrl: null,
      duration: 100,
    });
  });

  afterEach(async () => {
    delete window.SonariumAndroid;
    resetDiagnosticsForTesting();
    await setSetting(STRICT_OFFLINE_SETTING_ID, false);
  });

  it('rebuilds the native queue window when shuffle or repeat changes', () => {
    render(<Harness />);
    expect(bridge.playbackSetQueue).toHaveBeenCalledTimes(1);
    const initialItems = JSON.parse(
      bridge.playbackSetQueue.mock.calls[0][0] as string,
    ) as Array<{ id: string }>;
    expect(initialItems.map((item) => item.id)).toEqual(['a', 'b']);

    act(() => {
      useSettingsStore.setState({
        values: { 'core.playback.shuffle': true },
      });
    });

    expect(bridge.playbackSetQueue).toHaveBeenCalledTimes(2);
    const shuffledItems = JSON.parse(
      bridge.playbackSetQueue.mock.calls[1][0] as string,
    ) as Array<{ id: string }>;
    expect(shuffledItems.map((item) => item.id)).toEqual(['a']);
  });

  it('routes native auto-play events through the queue handler', () => {
    const playSpy = vi
      .spyOn(playbackManager, 'play')
      .mockImplementation(() => {});
    render(<Harness />);
    act(() => {
      window.__NUCLEAR_NATIVE_PLAYBACK__?.({
        type: 'auto-play',
        itemId: 'b',
        context: 'queue',
        positionMs: 0,
      });
    });
    expect(useQueueStore.getState().currentIndex).toBe(1);
    expect(playSpy).toHaveBeenCalledTimes(1);
    playSpy.mockRestore();
  });

  it('does not echo a native pause event back as a pause command', () => {
    render(<Harness />);
    expect(useSoundStore.getState().status).toBe('playing');
    bridge.playbackPause.mockClear();

    act(() => {
      window.__NUCLEAR_NATIVE_PLAYBACK__?.({
        type: 'state',
        playing: false,
        reason: 'user',
      });
    });

    expect(useSoundStore.getState().status).toBe('paused');
    expect(bridge.playbackPause).not.toHaveBeenCalled();
  });

  it('refuses to hand remote source urls to native playback in strict offline mode', async () => {
    await setSetting(STRICT_OFFLINE_SETTING_ID, true);
    const onError = vi.fn();
    useSoundStore.setState({
      src: { url: 'https://cdn.example/track.mp3', protocol: 'https' },
    });

    render(<Harness onError={onError} />);

    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(bridge.playbackSetQueue).not.toHaveBeenCalled();
    expect(bridge.playbackSetSource).not.toHaveBeenCalled();
    expect(bridge.playbackClearQueue).toHaveBeenCalled();
  });

  it('mirrors user pause and play actions to the native service', () => {
    render(<Harness />);
    bridge.playbackPause.mockClear();
    bridge.playbackPlay.mockClear();

    act(() => {
      useSoundStore.getState().pause();
    });
    expect(bridge.playbackPause).toHaveBeenCalledTimes(1);

    act(() => {
      useSoundStore.getState().play();
    });
    expect(bridge.playbackPlay).toHaveBeenCalledTimes(1);
  });

  it('mirrors native speed, pitch and preamp, and neutralises them in bit-perfect mode', () => {
    render(<Harness />);
    bridge.playbackSetSpeed.mockClear();
    bridge.playbackSetPreamp.mockClear();
    bridge.playbackSetDsp.mockClear();

    act(() => {
      useMobileEnhancementsStore.setState({
        playbackSpeed: 1.25,
        preservePitch: false,
        eqBands: [3, 2, 1, 0, -1],
      });
      useSettingsStore.setState({ values: { 'core.dsp.preampDb': 4 } });
    });

    expect(bridge.playbackSetSpeed).toHaveBeenLastCalledWith(1.25, false);
    expect(bridge.playbackSetPreamp).toHaveBeenLastCalledWith(4);
    expect(bridge.playbackSetDsp).toHaveBeenLastCalledWith(
      JSON.stringify([3, 2, 1, 0, -1]),
      0,
      0,
    );

    act(() => {
      useSettingsStore.setState({
        values: { 'core.playback.bitPerfect': true },
      });
    });

    expect(bridge.playbackSetSpeed).toHaveBeenLastCalledWith(1, false);
    expect(bridge.playbackSetPreamp).toHaveBeenLastCalledWith(0);
    expect(bridge.playbackSetDsp).toHaveBeenLastCalledWith(
      JSON.stringify([0, 0, 0, 0, 0]),
      0,
      0,
    );
    expect(bridge.playbackSetReplayGain).toHaveBeenLastCalledWith(1);
    expect(bridge.playbackSetLimiter).toHaveBeenLastCalledWith(false);
  });

  it('pushes the exclusive USB opt-in and preferred device id to native', () => {
    render(<Harness />);
    expect(bridge.playbackConfigureUsbExclusive).toHaveBeenCalledWith(false, 0);
    bridge.playbackConfigureUsbExclusive.mockClear();

    act(() => {
      useSettingsStore.setState({
        values: {
          'core.playback.usbExclusive': true,
          'core.playback.usbPreferredDevice': '12',
        },
      });
    });

    expect(bridge.playbackConfigureUsbExclusive).toHaveBeenLastCalledWith(
      true,
      12,
    );

    bridge.playbackConfigureUsbExclusive.mockClear();
    act(() => {
      useSettingsStore.setState({
        values: {
          'core.playback.usbExclusive': true,
          'core.playback.usbPreferredDevice': '12',
        },
      });
    });
    expect(bridge.playbackConfigureUsbExclusive).not.toHaveBeenCalled();
  });

  it('reverts optimistic playing when native never confirms the play request', () => {
    vi.useFakeTimers();
    try {
      bridge.playbackIsPlaying.mockReturnValue(false);
      render(<Harness />);
      expect(useSoundStore.getState().status).toBe('playing');
      bridge.playbackPause.mockClear();

      act(() => {
        vi.advanceTimersByTime(4_000);
      });

      expect(useSoundStore.getState().status).toBe('paused');
      expect(bridge.playbackPause).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps playing when native confirms via state event or playbackIsPlaying', () => {
    vi.useFakeTimers();
    try {
      bridge.playbackIsPlaying.mockReturnValue(true);
      render(<Harness />);
      act(() => {
        vi.advanceTimersByTime(4_000);
      });
      expect(useSoundStore.getState().status).toBe('playing');
      act(() => {
        useSoundStore.getState().pause();
        useSoundStore.getState().play();
      });
      bridge.playbackIsPlaying.mockReturnValue(false);
      act(() => {
        window.__NUCLEAR_NATIVE_PLAYBACK__?.({
          type: 'state',
          playing: true,
          reason: 'user',
        });
      });
      act(() => {
        vi.advanceTimersByTime(4_000);
      });
      expect(useSoundStore.getState().status).toBe('playing');
    } finally {
      vi.useRealTimers();
    }
  });

  it('treats a native background-start refusal as paused immediately', () => {
    render(<Harness />);
    act(() => {
      window.__NUCLEAR_NATIVE_PLAYBACK__?.({
        type: 'state',
        playing: false,
        reason: 'background-start',
      });
    });
    expect(useSoundStore.getState().status).toBe('paused');
  });

  it('records native service start failures with URLs redacted', () => {
    render(<Harness />);
    act(() => {
      window.__NUCLEAR_NATIVE_PLAYBACK__?.({
        type: 'state',
        playing: false,
        reason: 'background-start',
        message:
          'ForegroundServiceStartNotAllowedException: https://x.test/a?token=secret',
      });
    });
    const failures = getDiagnosticsState().nativeFailures;
    expect(failures[0]).toMatchObject({
      kind: 'service',
      code: 'background-start',
      message:
        'ForegroundServiceStartNotAllowedException: https://x.test/a?[REDACTED]',
    });
    expect(failures[0]?.message).not.toContain('secret');
  });

  it('records native playback failures with code and redacted message', () => {
    const onError = vi.fn();
    render(<Harness onError={onError} />);
    act(() => {
      window.__NUCLEAR_NATIVE_PLAYBACK__?.({
        type: 'error',
        code: 'ERROR_CODE_IO_BAD_HTTP_STATUS',
        message: 'failed https://stream.test/track?token=secret',
      });
    });
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'failed https://stream.test/track?token=secret',
      }),
    );
    const failure = getDiagnosticsState().nativeFailures[0];
    expect(failure).toMatchObject({
      kind: 'playback',
      code: 'ERROR_CODE_IO_BAD_HTTP_STATUS',
      message: 'failed https://stream.test/track?[REDACTED]',
    });
  });

  it('does not echo a pause command while adopting a restored paused session', () => {
    const getState = vi.fn(() =>
      JSON.stringify({
        nativeMode: true,
        playing: false,
        mediaId: 'a',
        url: currentSrc.url,
        positionMs: 12_000,
        durationMs: 100_000,
      }),
    );
    window.SonariumAndroid = {
      ...bridge,
      playbackGetState: getState,
    } as unknown as Window['SonariumAndroid'];

    expect(restoreNativePlaybackState()).toBe(true);
    expect(useSoundStore.getState().status).toBe('paused');
    bridge.playbackPause.mockClear();
    bridge.playbackPlay.mockClear();

    render(<Harness />);
    expect(bridge.playbackPause).not.toHaveBeenCalled();

    act(() => {
      useSoundStore.getState().play();
    });
    expect(bridge.playbackPlay).toHaveBeenCalled();

    act(() => {
      useSoundStore.getState().pause();
    });
    expect(bridge.playbackPause).toHaveBeenCalledTimes(1);
  });

  it('accepts a short track that reaches ready before ending', () => {
    vi.useFakeTimers();
    try {
      const onEnd = vi.fn();
      render(<Harness onEnd={onEnd} />);
      act(() => {
        window.__NUCLEAR_NATIVE_PLAYBACK__?.({ type: 'ready' });
        vi.advanceTimersByTime(1_000);
        window.__NUCLEAR_NATIVE_PLAYBACK__?.({ type: 'ended' });
      });
      expect(onEnd).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('resyncs adjacent queue items that resolve to the same url', () => {
    render(<Harness />);
    expect(bridge.playbackSetQueue).toHaveBeenCalledTimes(1);
    bridge.playbackSetQueue.mockClear();

    act(() => {
      useQueueStore.setState({ currentIndex: 1 });
      useSoundStore.setState({ src: { ...currentSrc } });
    });

    expect(bridge.playbackSetQueue).toHaveBeenCalledTimes(1);
    const items = JSON.parse(
      bridge.playbackSetQueue.mock.calls[0][0] as string,
    ) as Array<{ id: string }>;
    expect(items.map((item) => item.id)).toEqual(['b']);
  });

  it('does not rebuild or re-seek when the same source gets a new object', () => {
    render(<Harness />);
    expect(bridge.playbackSetQueue).toHaveBeenCalledTimes(1);
    bridge.playbackSetQueue.mockClear();
    bridge.playbackSeek.mockClear();
    bridge.playbackPlay.mockClear();

    act(() => {
      useSoundStore.setState({ src: { ...currentSrc } });
    });

    expect(bridge.playbackSetQueue).not.toHaveBeenCalled();
    expect(bridge.playbackSeek).not.toHaveBeenCalled();
    expect(bridge.playbackPlay).not.toHaveBeenCalled();
  });

  it('ignores a duplicate track-changed event without swallowing the next end', () => {
    const onEnd = vi.fn();
    render(<Harness onEnd={onEnd} />);
    act(() => {
      window.__NUCLEAR_NATIVE_PLAYBACK__?.({ type: 'ready' });
      window.__NUCLEAR_NATIVE_PLAYBACK__?.({
        type: 'track-changed',
        index: 0,
        mediaId: 'a',
        positionMs: 0,
      });
      window.__NUCLEAR_NATIVE_PLAYBACK__?.({ type: 'ended' });
    });
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('restarts native playback after a repeat-in-place end and seek', () => {
    render(
      <Harness
        onEnd={() => {
          useSoundStore.getState().seekTo(0);
          useSoundStore.getState().play();
        }}
      />,
    );
    bridge.playbackSeek.mockClear();
    bridge.playbackPlay.mockClear();

    act(() => {
      window.__NUCLEAR_NATIVE_PLAYBACK__?.({ type: 'ready' });
      window.__NUCLEAR_NATIVE_PLAYBACK__?.({ type: 'ended' });
    });

    expect(bridge.playbackSeek).toHaveBeenCalledWith(0);
    expect(bridge.playbackPlay).toHaveBeenCalledTimes(1);
  });

  it('does not reapply the saved start position on queue window resyncs', () => {
    useSoundStore.setState({
      src: { ...currentSrc, startPositionSeconds: 42 },
      seek: 42,
    });
    render(<Harness />);
    expect(bridge.playbackSeek).toHaveBeenLastCalledWith(42_000);
    bridge.playbackSetQueue.mockClear();
    bridge.playbackSeek.mockClear();

    act(() => {
      useQueueStore.setState((state) => ({
        items: state.items.map((item, index) =>
          index === 1
            ? {
                ...item,
                track: { ...item.track, streamCandidates: undefined },
              }
            : item,
        ),
      }));
    });

    expect(bridge.playbackSetQueue).toHaveBeenCalledTimes(1);
    expect(bridge.playbackSeek).not.toHaveBeenCalled();
  });

  it('ignores an immediate ended event after a native auto-advance', () => {
    vi.useFakeTimers();
    try {
      const onEnd = vi.fn();
      render(<Harness onEnd={onEnd} />);
      useQueueStore.setState({ currentIndex: 0 });
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      act(() => {
        window.__NUCLEAR_NATIVE_PLAYBACK__?.({
          type: 'track-changed',
          index: 1,
          mediaId: 'b',
          positionMs: 0,
        });
        window.__NUCLEAR_NATIVE_PLAYBACK__?.({
          type: 'ended',
        });
      });
      expect(onEnd).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
