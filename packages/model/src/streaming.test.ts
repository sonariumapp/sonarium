import type { StreamCandidate, Track } from './index';
import { stripResolutionState } from './streaming';

const source = { provider: 'local', id: 'local-track' };

const candidate = (url: string, provider = 'local'): StreamCandidate => ({
  id: url,
  title: 'Track',
  failed: false,
  source: { provider, id: url },
  stream: { url, protocol: 'file', source: { provider, id: url } },
});

const track = (streamCandidates: StreamCandidate[]): Track => ({
  title: 'Track',
  artists: [],
  source,
  streamCandidates,
});

describe('stripResolutionState', () => {
  it('drops remote candidates so they are resolved again', () => {
    const result = stripResolutionState(
      track([candidate('https://cdn.example/track.m4a', 'youtube')]),
    );

    expect(result.streamCandidates).toBeUndefined();
  });

  it('keeps local blob candidates so imported files stay playable', () => {
    const local = candidate('blob:http://tauri.localhost/abc');
    const remote = candidate('https://cdn.example/track.m4a', 'youtube');

    const result = stripResolutionState(track([local, remote]));

    expect(result.streamCandidates).toEqual([local]);
  });

  it('keeps local file candidates from m3u playlists', () => {
    const local = candidate('file:///music/song.flac');

    expect(stripResolutionState(track([local])).streamCandidates).toEqual([
      local,
    ]);
  });

  it('keeps loopback local-library and downloaded-file candidates', () => {
    const media = candidate(
      'http://127.0.0.1:9100/media/L3N0b3JhZ2UvYS5mbGFj?token=abc',
    );
    const local = candidate(
      'http://localhost:9100/local/downloaded.flac?token=abc',
    );
    const remoteProxy = candidate('http://127.0.0.1:9100/stream/aHR0cHM6');

    const result = stripResolutionState(track([media, local, remoteProxy]));

    expect(result.streamCandidates).toEqual([media, local]);
  });
});
