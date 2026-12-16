import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useQueueStore } from '../stores/queue/queueStore';
import { useSoundStore } from '../stores/soundStore';
import { createQueueItem } from '../test/fixtures/queue';
import { restoreNativePlaybackState } from './nativePlaybackRestore';

const snapshot = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    nativeMode: true,
    playing: true,
    mediaId: 'item-b',
    url: 'http://127.0.0.1:9100/stream/track?token=abc',
    positionMs: 12_500,
    durationMs: 180_000,
    ...overrides,
  });

describe('restoreNativePlaybackState', () => {
  const getState = vi.fn<() => string>();

  beforeEach(() => {
    getState.mockReset();
    window.SonariumAndroid = {
      playbackGetState: getState,
    } as unknown as Window['SonariumAndroid'];
    useQueueStore.setState({
      items: [createQueueItem('a'), createQueueItem('b'), createQueueItem('c')],
      currentIndex: 0,
      playOrder: [],
      playCursor: 0,
      playNextTailId: null,
      isReady: true,
      isLoading: false,
    });
    useSoundStore.setState({
      src: null,
      srcItemId: null,
      status: 'stopped',
      seek: 0,
      seekVersion: 0,
      seekTarget: undefined,
      seekTargetUrl: null,
      duration: 0,
      crossfadeMs: 0,
      preload: 'auto',
      crossOrigin: '',
    });
  });

  afterEach(() => {
    delete window.SonariumAndroid;
  });

  it('adopts a live native session and selects its queue item', () => {
    getState.mockReturnValue(snapshot());

    expect(restoreNativePlaybackState()).toBe(true);

    const sound = useSoundStore.getState();
    expect(sound.src?.url).toBe('http://127.0.0.1:9100/stream/track?token=abc');
    expect(sound.srcItemId).toBe('item-b');
    expect(sound.status).toBe('playing');
    expect(sound.seek).toBe(12.5);
    expect(sound.duration).toBe(180);
    expect(useQueueStore.getState().getCurrentItem()?.id).toBe('item-b');
  });

  it('restores a paused live session without starting playback', () => {
    getState.mockReturnValue(snapshot({ playing: false }));

    expect(restoreNativePlaybackState()).toBe(true);
    expect(useSoundStore.getState().status).toBe('paused');
    expect(useSoundStore.getState().seek).toBe(12.5);
  });

  it('clamps position to duration and rejects a mismatched media id', () => {
    getState.mockReturnValue(snapshot({ positionMs: 999_000 }));
    expect(restoreNativePlaybackState()).toBe(true);
    expect(useSoundStore.getState().seek).toBe(180);

    useSoundStore.setState({ src: null, status: 'stopped' });
    getState.mockReturnValue(snapshot({ mediaId: 'missing' }));
    expect(restoreNativePlaybackState()).toBe(false);
    expect(useSoundStore.getState().src).toBeNull();
  });

  it('ignores invalid, non-native or unsafe snapshots', () => {
    for (const raw of [
      'null',
      '',
      'not-json',
      JSON.stringify({
        nativeMode: false,
        mediaId: 'item-b',
        url: 'https://x',
      }),
      snapshot({ url: 'javascript:alert(1)' }),
      snapshot({ mediaId: '' }),
    ]) {
      getState.mockReturnValue(raw);
      expect(restoreNativePlaybackState()).toBe(false);
    }
    getState.mockImplementation(() => {
      throw new Error('bridge gone');
    });
    expect(restoreNativePlaybackState()).toBe(false);
    expect(useSoundStore.getState().src).toBeNull();
  });
});
