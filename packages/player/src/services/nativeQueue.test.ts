import type { QueueItem, StreamCandidate } from '@nuclearplayer/model';

import { eventBus } from '../services/eventBus';
import {
  applyNativeTrackChange,
  buildNativeQueueWindow,
  nativeQueueWindowSignature,
  playableNativeUrl,
  proxyOriginFor,
  reconcileNativeTrackIndex,
} from '../services/nativeQueue';
import { playbackManager } from '../services/playback';
import { useQueueStore } from '../stores/queue/queueStore';

const candidate = (
  id: string,
  url: string,
  extra: Partial<StreamCandidate> = {},
): StreamCandidate => ({
  id,
  title: id,
  failed: false,
  source: { provider: 'test', id },
  stream: {
    url,
    protocol: 'https',
    source: { provider: 'test', id },
  },
  ...extra,
});

const queueItem = (
  id: string,
  streamUrl?: string,
  candidateOverride?: Partial<StreamCandidate>,
): QueueItem => ({
  id,
  status: 'success',
  addedAtIso: '2026-01-01T00:00:00.000Z',
  track: {
    title: id,
    artists: [{ name: 'Test Artist', roles: ['primary'] }],
    album: {
      title: 'Test Album',
      artists: [{ name: 'Test Artist' }],
      source: { provider: 'test', id: 'album' },
    },
    source: { provider: 'test', id },
    streamCandidates: streamUrl
      ? [candidate(`candidate-${id}`, streamUrl, candidateOverride)]
      : undefined,
  },
});

const b64url = (value: string): string =>
  btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

describe('buildNativeQueueWindow', () => {
  const origin = 'http://127.0.0.1:9100';
  const currentUrl = `${origin}/stream/${b64url('https://cdn.example/a.mp3')}`;

  it('includes the current item plus two resolved lookahead items', () => {
    const items = [
      queueItem('a'),
      queueItem('b', 'https://cdn.example/b.mp3'),
      queueItem('c', 'https://cdn.example/c.mp3'),
      queueItem('d', 'https://cdn.example/d.mp3'),
    ];

    const window = buildNativeQueueWindow(items, 0, currentUrl);

    expect(window?.startIndex).toBe(0);
    expect(window?.items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(window?.items[0].url).toBe(currentUrl);
    expect(window?.items[1].url).toBe(
      `${origin}/stream/${b64url('https://cdn.example/b.mp3')}`,
    );
    expect(window?.items[1]).toMatchObject({
      title: 'b',
      artist: 'Test Artist',
      album: 'Test Album',
    });
  });

  it('stops at the first item whose url is not resolved', () => {
    const items = [
      queueItem('a'),
      queueItem('b'),
      queueItem('c', 'https://cdn.example/c.mp3'),
    ];

    const window = buildNativeQueueWindow(items, 0, currentUrl);

    expect(window?.items.map((item) => item.id)).toEqual(['a']);
  });

  it('stops at an expired resolved url', () => {
    const items = [
      queueItem('a'),
      queueItem('b', 'https://cdn.example/b.mp3?expire=1'),
    ];

    const window = buildNativeQueueWindow(items, 0, currentUrl);

    expect(window?.items.map((item) => item.id)).toEqual(['a']);
  });

  it('returns null without a current url', () => {
    const items = [queueItem('a')];
    expect(buildNativeQueueWindow(items, 0, undefined)).toBeNull();
  });

  it('returns null for an invalid current index', () => {
    const items = [queueItem('a')];
    expect(buildNativeQueueWindow(items, 3, currentUrl)).toBeNull();
  });

  it('keeps a single item when shuffle or repeat-one owns the order', () => {
    const items = [queueItem('a'), queueItem('b', 'https://cdn.example/b.mp3')];

    expect(
      buildNativeQueueWindow(items, 0, currentUrl, {
        shuffleEnabled: true,
      })?.items.map((item) => item.id),
    ).toEqual(['a']);
    expect(
      buildNativeQueueWindow(items, 0, currentUrl, {
        repeatMode: 'one',
      })?.items.map((item) => item.id),
    ).toEqual(['a']);
  });

  it('does not guess a proxy for remote lookahead when the current url is direct', () => {
    const items = [queueItem('a'), queueItem('b', 'https://cdn.example/b.mp3')];

    const window = buildNativeQueueWindow(
      items,
      0,
      'https://cdn.example/a.mp3',
    );

    expect(window?.items.map((item) => item.id)).toEqual(['a']);
  });

  it('keeps local lookahead urls untouched without a proxy', () => {
    const items = [queueItem('a'), queueItem('b', 'file:///music/b.flac')];

    const window = buildNativeQueueWindow(items, 0, 'file:///music/a.flac');

    expect(window?.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(window?.items[1].url).toBe('file:///music/b.flac');
  });

  it('signature changes when the resolved lookahead changes', () => {
    const base = [queueItem('a'), queueItem('b', 'https://cdn.example/b1.mp3')];
    const changed = [
      queueItem('a'),
      queueItem('b', 'https://cdn.example/b2.mp3'),
    ];

    expect(
      nativeQueueWindowSignature(buildNativeQueueWindow(base, 0, currentUrl)),
    ).not.toBe(
      nativeQueueWindowSignature(
        buildNativeQueueWindow(changed, 0, currentUrl),
      ),
    );
  });
});

describe('playableNativeUrl', () => {
  it('derives the proxy origin only from loopback stream urls', () => {
    expect(proxyOriginFor('http://127.0.0.1:9100/stream/abc')).toBe(
      'http://127.0.0.1:9100',
    );
    expect(proxyOriginFor('http://localhost:9101/local/a.flac')).toBe(
      'http://localhost:9101',
    );
    expect(proxyOriginFor('https://cdn.example/a.mp3')).toBeUndefined();
  });

  it('uses local urls as-is', () => {
    expect(playableNativeUrl('blob:https://app/1', undefined)).toBe(
      'blob:https://app/1',
    );
  });

  it('refuses remote urls without a known proxy', () => {
    expect(
      playableNativeUrl('https://cdn.example/a.mp3', undefined),
    ).toBeUndefined();
  });
});

describe('reconcileNativeTrackIndex', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  it('prefers the stable media id over the native index', () => {
    expect(reconcileNativeTrackIndex(items, 0, 'c')).toBe(2);
  });

  it('falls back to a valid native index when the media id is unknown', () => {
    expect(reconcileNativeTrackIndex(items, 1, 'gone')).toBe(1);
  });

  it('returns -1 when neither the id nor the index resolves', () => {
    expect(reconcileNativeTrackIndex(items, 9, 'gone')).toBe(-1);
    expect(reconcileNativeTrackIndex(items, undefined, undefined)).toBe(-1);
  });
});

describe('applyNativeTrackChange', () => {
  const items = [queueItem('a'), queueItem('b'), queueItem('c')];

  beforeEach(() => {
    useQueueStore.setState({ items, currentIndex: 0 });
    vi.restoreAllMocks();
  });

  it('moves the queue index, restores item status and adopts the native track', () => {
    const adopt = vi.spyOn(playbackManager, 'adoptNativeTrack');
    const finished = vi.fn();
    const started = vi.fn();
    const offFinished = eventBus.on('trackFinished', finished);
    const offStarted = eventBus.on('trackStarted', started);

    expect(applyNativeTrackChange(1, 'b')).toBe(true);

    const state = useQueueStore.getState();
    expect(state.currentIndex).toBe(1);
    expect(state.items[1].status).toBe('success');
    expect(adopt).toHaveBeenCalledWith('b');
    expect(finished).toHaveBeenCalledWith(items[0].track);
    expect(started).toHaveBeenCalledWith(items[1].track);

    offFinished();
    offStarted();
  });

  it('ignores an unknown native item', () => {
    expect(applyNativeTrackChange(7, 'nope')).toBe(false);
    expect(useQueueStore.getState().currentIndex).toBe(0);
  });

  it('ignores a transition to the item that is already current', () => {
    expect(applyNativeTrackChange(0, 'a')).toBe(false);
    expect(useQueueStore.getState().currentIndex).toBe(0);
  });
});
