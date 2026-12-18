import type { QueueItem, StreamCandidate } from '@nuclearplayer/model';

import { eventBus } from '../services/eventBus';
import {
  applyNativeTrackChange,
  buildNativeQueueWindow,
  nativeQueueWindowSignature,
  playableNativeUrl,
  proxyOriginFor,
  proxyTokenFor,
  reconcileNativeTrackIndex,
} from '../services/nativeQueue';
import { playbackManager } from '../services/playback';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSoundStore } from '../stores/soundStore';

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

const queueItemWithCandidates = (
  id: string,
  candidates: StreamCandidate[],
): QueueItem => {
  const item = queueItem(id);
  return {
    ...item,
    track: { ...item.track, streamCandidates: candidates },
  };
};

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

  it('keeps the lookahead for repeat-all because the order stays linear', () => {
    const items = [queueItem('a'), queueItem('b', 'https://cdn.example/b.mp3')];

    expect(
      buildNativeQueueWindow(items, 0, currentUrl, {
        repeatMode: 'all',
      })?.items.map((item) => item.id),
    ).toEqual(['a', 'b']);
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

  it('starts the window at a non-zero current index', () => {
    const items = [
      queueItem('a'),
      queueItem('b', 'https://cdn.example/b.mp3'),
      queueItem('c', 'https://cdn.example/c.mp3'),
      queueItem('d', 'https://cdn.example/d.mp3'),
    ];

    const window = buildNativeQueueWindow(
      items,
      2,
      `${origin}/stream/${b64url('https://cdn.example/c.mp3')}`,
    );

    expect(window?.items.map((item) => item.id)).toEqual(['c', 'd']);
  });

  it('keeps only the current item at the end of the queue', () => {
    const items = [queueItem('a'), queueItem('b', 'https://cdn.example/b.mp3')];

    const window = buildNativeQueueWindow(
      items,
      1,
      `${origin}/stream/${b64url('https://cdn.example/b.mp3')}`,
    );

    expect(window?.items.map((item) => item.id)).toEqual(['b']);
  });

  it('skips failed and empty candidates when resolving the lookahead', () => {
    const next = queueItemWithCandidates('b', [
      candidate('empty', ''),
      { ...candidate('failed', 'https://cdn.example/bad.mp3'), failed: true },
      candidate('good', 'https://cdn.example/b.mp3'),
    ]);

    const window = buildNativeQueueWindow(
      [queueItem('a'), next],
      0,
      currentUrl,
    );

    expect(window?.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(window?.items[1].url).toBe(
      `${origin}/stream/${b64url('https://cdn.example/b.mp3')}`,
    );
  });

  it('uses a later candidate when the first resolved one is expired', () => {
    const fresh = 'https://cdn.example/b.mp3?expire=9999999999';
    const next = queueItemWithCandidates('b', [
      candidate('expired', 'https://cdn.example/b.mp3?expire=1'),
      candidate('fresh', fresh),
    ]);

    const window = buildNativeQueueWindow(
      [queueItem('a'), next],
      0,
      currentUrl,
    );

    expect(window?.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(window?.items[1].url).toBe(`${origin}/stream/${b64url(fresh)}`);
  });

  it('skips a monochrome lookahead candidate that does not match the track', () => {
    const source = { provider: 'sonarium-monochrome', id: 'b' };
    const monochromeCandidate = (
      id: string,
      title: string,
      url: string,
    ): StreamCandidate => ({
      ...candidate(id, url, { title }),
      source,
      stream: {
        url,
        protocol: 'https',
        source,
      },
    });
    const next = queueItemWithCandidates('b', [
      monochromeCandidate('wrong', 'Bleed', 'https://cdn.example/wrong.mp3'),
      monochromeCandidate('right', 'Demiurge', 'https://cdn.example/right.mp3'),
    ]);
    next.track = {
      ...next.track,
      title: 'Demiurge',
      durationMs: 442_000,
    };

    const window = buildNativeQueueWindow(
      [queueItem('a'), next],
      0,
      currentUrl,
    );

    expect(window?.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(window?.items[1].url).toBe(
      `${origin}/stream/${b64url('https://cdn.example/right.mp3')}`,
    );
  });

  it('includes a loopback stream-server lookahead without a proxy origin', () => {
    const local = 'http://127.0.0.1:9100/local/downloaded.flac';
    const items = [queueItem('a'), queueItem('b', local)];

    const window = buildNativeQueueWindow(
      items,
      0,
      'https://cdn.example/a.mp3',
    );

    expect(window?.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(window?.items[1].url).toBe(local);
  });

  it('keeps a single item for a direct HLS current url', () => {
    const items = [queueItem('a'), queueItem('b', 'https://cdn.example/b.mp3')];

    const window = buildNativeQueueWindow(
      items,
      0,
      'https://cdn.example/live.m3u8',
    );

    expect(window?.items.map((item) => item.id)).toEqual(['a']);
  });

  it('keeps a single item when maxAhead is zero', () => {
    const items = [queueItem('a'), queueItem('b', 'https://cdn.example/b.mp3')];

    const window = buildNativeQueueWindow(items, 0, currentUrl, {
      maxAhead: 0,
    });

    expect(window?.items.map((item) => item.id)).toEqual(['a']);
  });

  it('keeps the signature stable when the same window is rebuilt', () => {
    const build = () =>
      buildNativeQueueWindow(
        [queueItem('a'), queueItem('b', 'https://cdn.example/b.mp3')],
        0,
        currentUrl,
      );

    expect(nativeQueueWindowSignature(build())).toBe(
      nativeQueueWindowSignature(build()),
    );
  });

  it('changes the signature when the current url is re-resolved', () => {
    const items = [queueItem('a'), queueItem('b', 'https://cdn.example/b.mp3')];
    const reResolved = `${origin}/stream/${b64url(
      'https://cdn.example/a2.mp3',
    )}`;

    expect(
      nativeQueueWindowSignature(buildNativeQueueWindow(items, 0, currentUrl)),
    ).not.toBe(
      nativeQueueWindowSignature(buildNativeQueueWindow(items, 0, reResolved)),
    );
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
  const origin = 'http://127.0.0.1:9100';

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

  it('uses an already-proxied loopback url as-is', () => {
    const proxied = 'http://127.0.0.1:9100/stream/abc';
    const local = 'http://127.0.0.1:9100/local/downloaded.flac';

    expect(playableNativeUrl(proxied, undefined)).toBe(proxied);
    expect(playableNativeUrl(local, undefined)).toBe(local);
  });

  it('proxies a remote url through the current origin', () => {
    expect(
      playableNativeUrl('https://cdn.example/a.mp3', 'http://127.0.0.1:9100'),
    ).toBe(
      `http://127.0.0.1:9100/stream/${b64url('https://cdn.example/a.mp3')}`,
    );
  });

  it('includes the current loopback auth token on lookahead urls', () => {
    const proxied = `${origin}/stream/${b64url('https://cdn.example/a.mp3')}`;
    expect(proxyTokenFor(`${proxied}?token=cur-token`)).toBe('cur-token');
    expect(proxyTokenFor('https://cdn.example/a.mp3')).toBeUndefined();

    expect(
      playableNativeUrl(
        'https://cdn.example/a.mp3',
        'http://127.0.0.1:9100',
        'cur-token',
      ),
    ).toBe(
      `http://127.0.0.1:9100/stream/${b64url('https://cdn.example/a.mp3')}?token=cur-token`,
    );
    expect(
      playableNativeUrl(
        'http://127.0.0.1:9100/local/a.flac?token=stale',
        undefined,
        'cur-token',
      ),
    ).toBe('http://127.0.0.1:9100/local/a.flac?token=cur-token');
  });

  it('propagates the current token into native lookahead items', () => {
    const items = [
      queueItem('a'),
      queueItem('b', 'https://cdn.example/b.mp3'),
      queueItem('c', 'http://127.0.0.1:9100/local/c.flac?token=stale'),
    ];
    const window = buildNativeQueueWindow(
      items,
      0,
      `${origin}/stream/${b64url('https://cdn.example/a.mp3')}?token=cur-token`,
    );

    expect(window?.items[1].url).toBe(
      `${origin}/stream/${b64url('https://cdn.example/b.mp3')}?token=cur-token`,
    );
    expect(window?.items[2].url).toBe(
      'http://127.0.0.1:9100/local/c.flac?token=cur-token',
    );
  });

  it('rebases persisted loopback lookahead urls onto the current proxy port', () => {
    const items = [
      queueItem('a'),
      queueItem('b', 'http://127.0.0.1:9100/local/old.flac?token=old'),
    ];
    const window = buildNativeQueueWindow(
      items,
      0,
      'http://127.0.0.1:9200/stream/current?token=cur-token',
    );

    expect(window?.items[1].url).toBe(
      'http://127.0.0.1:9200/local/old.flac?token=cur-token',
    );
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

  it('offsets a fallback index by the native window start', () => {
    const four = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

    expect(reconcileNativeTrackIndex(four, 1, 'gone', 2)).toBe(3);
    expect(reconcileNativeTrackIndex(four, 2, 'gone', 2)).toBe(-1);
  });

  it('rejects non-integer, negative and out-of-range indexes', () => {
    expect(reconcileNativeTrackIndex(items, -1, undefined)).toBe(-1);
    expect(reconcileNativeTrackIndex(items, 1.5, undefined)).toBe(-1);
    expect(reconcileNativeTrackIndex(items, 2, undefined, 1)).toBe(-1);
  });

  it('prefers the occurrence the native index points at for duplicate ids', () => {
    const duplicate = [{ id: 'a' }, { id: 'b' }, { id: 'b' }, { id: 'c' }];

    expect(reconcileNativeTrackIndex(duplicate, 2, 'b')).toBe(2);
    expect(reconcileNativeTrackIndex(duplicate, 1, 'b')).toBe(1);
    expect(reconcileNativeTrackIndex(duplicate, 3, 'b')).toBe(1);
  });
});

describe('applyNativeTrackChange', () => {
  const items = [queueItem('a'), queueItem('b'), queueItem('c')];

  beforeEach(() => {
    useQueueStore.setState({ items, currentIndex: 0 });
    useSoundStore.setState({
      src: null,
      srcItemId: null,
      status: 'stopped',
      seek: 0,
      seekVersion: 0,
      seekTarget: undefined,
      seekTargetUrl: null,
      duration: 0,
    });
    vi.restoreAllMocks();
  });

  afterEach(() => {
    delete window.SonariumAndroid;
  });

  it('moves the sound store source identity and position with native auto-advance', () => {
    const previousSource = {
      url: 'http://127.0.0.1:9100/stream/a?token=abc',
      protocol: 'http' as const,
    };
    useSoundStore.setState({
      src: previousSource,
      srcItemId: 'a',
      status: 'playing',
      seek: 99,
      duration: 180,
    });
    window.SonariumAndroid = {
      playbackGetState: () =>
        JSON.stringify({
          nativeMode: true,
          playing: true,
          mediaId: 'b',
          url: 'http://127.0.0.1:9100/stream/b?token=abc',
          positionMs: 1_234,
          durationMs: 200_000,
        }),
    } as unknown as Window['SonariumAndroid'];

    expect(applyNativeTrackChange(1, 'b', 1_200)).toBe(true);

    const sound = useSoundStore.getState();
    expect(sound.src?.url).toBe('http://127.0.0.1:9100/stream/b?token=abc');
    expect(sound.srcItemId).toBe('b');
    expect(sound.seek).toBeCloseTo(1.234);
    expect(sound.duration).toBe(200);
    expect(sound.status).toBe('playing');
  });

  it('derives the next native url from the current proxy when no snapshot is available', () => {
    const target = queueItem('b', 'https://cdn.example/b.mp3');
    target.track.durationMs = 120_000;
    useQueueStore.setState({
      items: [queueItem('a'), target],
      currentIndex: 0,
    });
    useSoundStore.setState({
      src: {
        url: 'http://127.0.0.1:9100/stream/a?token=cur-token',
        protocol: 'http',
      },
      srcItemId: 'a',
      status: 'playing',
      seek: 40,
      duration: 100,
    });

    expect(applyNativeTrackChange(1, 'b', 2_500)).toBe(true);

    const sound = useSoundStore.getState();
    expect(sound.src?.url).toBe(
      `http://127.0.0.1:9100/stream/${b64url('https://cdn.example/b.mp3')}?token=cur-token`,
    );
    expect(sound.srcItemId).toBe('b');
    expect(sound.seek).toBe(2.5);
    expect(sound.duration).toBe(120);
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

  it('maps an unknown media id through the native window offset', () => {
    const four = [
      queueItem('a'),
      queueItem('b'),
      queueItem('c'),
      queueItem('d'),
    ];
    useQueueStore.setState({ items: four, currentIndex: 2 });
    const adopt = vi.spyOn(playbackManager, 'adoptNativeTrack');

    expect(applyNativeTrackChange(1, 'gone')).toBe(true);

    expect(useQueueStore.getState().currentIndex).toBe(3);
    expect(adopt).toHaveBeenCalledWith('d');
  });

  it('ignores a fallback index that runs past the queue end', () => {
    useQueueStore.setState({ items, currentIndex: 2 });

    expect(applyNativeTrackChange(1, 'gone')).toBe(false);
    expect(useQueueStore.getState().currentIndex).toBe(2);
  });

  it('ignores a transition that resolves to the current item at a non-zero index', () => {
    useQueueStore.setState({ items, currentIndex: 2 });

    expect(applyNativeTrackChange(0, 'c')).toBe(false);
    expect(useQueueStore.getState().currentIndex).toBe(2);
  });

  it('restores a non-success status after the loading tick', () => {
    const pending = { ...items[1], status: 'idle' as const };
    useQueueStore.setState({
      items: [items[0], pending, items[2]],
      currentIndex: 0,
    });

    expect(applyNativeTrackChange(1, 'b')).toBe(true);
    expect(useQueueStore.getState().items[1].status).toBe('idle');
  });
});
