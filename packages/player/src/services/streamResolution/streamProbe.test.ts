import { describe, expect, it } from 'vitest';

import { isClearlyShortDuration, parseHlsDurationMs } from './streamProbe';

describe('streamProbe', () => {
  it('sums EXTINF segment durations from an HLS playlist', () => {
    const playlist = [
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:6',
      '#EXTINF:6.0,',
      'segment-1.ts',
      '#EXTINF:5.5,',
      'segment-2.ts',
    ].join('\n');

    expect(parseHlsDurationMs(playlist)).toBe(11_500);
  });

  it('returns undefined when the playlist has no segment durations', () => {
    expect(parseHlsDurationMs('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1')).toBe(
      undefined,
    );
  });

  it('flags short previews against a full-length track', () => {
    expect(isClearlyShortDuration(252_000, 29_000)).toBe(true);
    expect(isClearlyShortDuration(252_000, 251_000)).toBe(false);
    expect(isClearlyShortDuration(60_000, 29_000)).toBe(false);
  });
});
