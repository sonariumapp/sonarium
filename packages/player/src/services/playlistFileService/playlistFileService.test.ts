import { LazyStore } from '@tauri-apps/plugin-store';
import omit from 'lodash-es/omit';

import { PlaylistBuilder } from '../../test/builders/PlaylistBuilder';
import { PlaylistFolderBuilder } from '../../test/builders/PlaylistFolderBuilder';
import { resetInMemoryTauriStore } from '../../test/utils/inMemoryTauriStore';
import { mockUuid } from '../../test/utils/mockUuid';
import { PlaylistFileService } from './index';

describe('PlaylistFileService', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    mockUuid.reset();
    resetInMemoryTauriStore();
  });

  it('returns empty index when no playlists saved', async () => {
    expect(await new PlaylistFileService().loadIndex()).toEqual([]);
  });

  it('round-trips a playlist through save and load', async () => {
    const service = new PlaylistFileService();
    const playlist = new PlaylistBuilder().withTrackCount(1).build();
    await service.savePlaylist(playlist);
    expect(await service.loadPlaylist(playlist.id)).toEqual(playlist);
  });

  it('updates the index when saving a playlist', async () => {
    const service = new PlaylistFileService();
    const playlist = new PlaylistBuilder().withTrackCount(2).build();
    const index = await service.savePlaylist(playlist);
    expect(index).toMatchInlineSnapshot(`
      [
        {
          "artwork": undefined,
          "createdAtIso": "2026-01-01T00:00:00.000Z",
          "id": "mock-uuid-0",
          "isReadOnly": false,
          "itemCount": 2,
          "kind": "playlist",
          "lastModifiedIso": "2026-01-01T00:00:00.000Z",
          "name": "Test Playlist",
          "thumbnails": [],
          "totalDurationMs": 360000,
        },
      ]
    `);
  });

  it('removes playlist and updates index on delete', async () => {
    const service = new PlaylistFileService();
    const playlist = new PlaylistBuilder().build();
    await service.savePlaylist(playlist);
    const index = await service.deletePlaylist(playlist.id);

    expect(index).toHaveLength(0);
    expect(await service.loadPlaylist(playlist.id)).toBeNull();
  });

  it('returns null for nonexistent playlist', async () => {
    expect(
      await new PlaylistFileService().loadPlaylist('nonexistent'),
    ).toBeNull();
  });

  it('rejects unsafe playlist ids without touching other app files', async () => {
    const settings = new LazyStore('settings.json');
    await settings.set('core.privacy.strictOffline', true);
    await settings.save();

    const service = new PlaylistFileService();
    const unsafe = new PlaylistBuilder().withId('../settings').build();

    await expect(service.savePlaylist(unsafe)).rejects.toThrow(
      'Invalid playlist id',
    );
    expect(await service.loadPlaylist('../settings')).toBeNull();
    expect(await service.loadPlaylist('nested/name')).toBeNull();
    expect(await service.deletePlaylist('../settings')).toEqual([]);
    expect(await settings.get('core.privacy.strictOffline')).toBe(true);
  });

  it('returns null for corrupted playlist data', async () => {
    const store = new LazyStore('playlists/corrupt.json');
    await store.set('playlist', { garbage: true, notAPlaylist: 42 });
    await store.save();

    const service = new PlaylistFileService();
    expect(await service.loadPlaylist('corrupt')).toBeNull();
  });

  it('returns empty index for corrupted index data', async () => {
    const store = new LazyStore('playlists/index.json');
    await store.set('entries', 'not an array');
    await store.save();

    expect(await new PlaylistFileService().loadIndex()).toEqual([]);
  });

  it('migrates legacy playlist files and index entries', async () => {
    const legacyFile = new LazyStore('playlists/legacy-id.json');
    await legacyFile.set('playlist', {
      name: 'Old Mix',
      tracks: [
        {
          name: 'Old Song',
          artist: 'Old Artist',
          album: 'Old Album',
          thumbnail: 'https://example.com/cover.jpg',
          duration: 180,
          uuid: 'old-1',
        },
      ],
    });
    const currentShapeFile = new LazyStore('playlists/current-id.json');
    await currentShapeFile.set('playlist', {
      id: 'current-id',
      name: 'Current Shape',
      isReadOnly: false,
      items: [
        {
          track: {
            title: 'Track Without Timestamp',
            artists: [
              {
                name: 'Artist',
                source: { provider: 'spotify', id: 'artist-1' },
              },
            ],
            source: { provider: 'spotify', id: 'track-1' },
          },
        },
      ],
    });
    const indexStore = new LazyStore('playlists/index.json');
    await indexStore.set('entries', [
      {
        id: 'legacy-id',
        name: 'Old Mix',
        itemCount: 1,
        totalDurationMs: 180000,
      },
    ]);

    const service = new PlaylistFileService();
    const legacy = await service.loadPlaylist('legacy-id');
    expect(legacy?.id).toBe('legacy-id');
    expect(legacy?.isReadOnly).toBe(false);
    expect(legacy?.createdAtIso).toBe('1970-01-01T00:00:00.000Z');
    expect(legacy?.items).toHaveLength(1);
    expect(legacy?.items[0].track.title).toBe('Old Song');
    expect(legacy?.items[0].track.durationMs).toBe(180000);
    expect(legacy?.items[0].track.source).toEqual({
      provider: 'nuclear-legacy',
      id: 'old-1',
    });
    expect(legacy?.items[0].track.artists[0]).toMatchObject({
      name: 'Old Artist',
      roles: ['main'],
    });

    const currentShape = await service.loadPlaylist('current-id');
    expect(currentShape?.items).toHaveLength(1);
    expect(currentShape?.items[0].track.title).toBe('Track Without Timestamp');
    expect(currentShape?.items[0].track.artists[0].roles).toEqual([]);
    expect(currentShape?.items[0].addedAtIso).toBe('1970-01-01T00:00:00.000Z');

    expect(await service.loadIndex()).toEqual([
      expect.objectContaining({
        kind: 'playlist',
        id: 'legacy-id',
        name: 'Old Mix',
        isReadOnly: false,
        thumbnails: [],
        createdAtIso: '1970-01-01T00:00:00.000Z',
        lastModifiedIso: '1970-01-01T00:00:00.000Z',
      }),
    ]);
  });

  it('loads an index saved before folders existed', async () => {
    const playlist = new PlaylistBuilder().withName('Road Trip');
    const store = new LazyStore('playlists/index.json');
    await store.set('entries', [omit(playlist.buildIndexEntry(), 'kind')]);
    await store.save();

    expect(await new PlaylistFileService().loadIndex()).toEqual([
      playlist.buildIndexEntry(),
    ]);
  });

  it('keeps a playlist in its folder when the playlist is saved again', async () => {
    const service = new PlaylistFileService();
    const roadTrip = new PlaylistBuilder().withName('Road Trip');
    const beach = new PlaylistBuilder().withName('Beach');
    const summer = new PlaylistFolderBuilder()
      .withName('Summer')
      .withPlaylists(beach);
    await service.saveIndex([roadTrip.buildIndexEntry(), summer.build()]);

    const renamedBeach = beach.withName('Beach Party');
    const index = await service.savePlaylist(renamedBeach.build());

    expect(index).toEqual([
      roadTrip.buildIndexEntry(),
      summer.withPlaylists(renamedBeach).build(),
    ]);
  });

  it('removes a deleted playlist from its folder', async () => {
    const service = new PlaylistFileService();
    const beach = new PlaylistBuilder().withName('Beach');
    const pool = new PlaylistBuilder().withName('Pool');
    const summer = new PlaylistFolderBuilder()
      .withName('Summer')
      .withPlaylists(beach, pool);
    await service.saveIndex([summer.build()]);

    const index = await service.deletePlaylist(beach.build().id);

    expect(index).toEqual([summer.withPlaylists(pool).build()]);
  });

  it('returns empty index when entries contain invalid items', async () => {
    const store = new LazyStore('playlists/index.json');
    await store.set('entries', [{ id: 123, missing: 'required fields' }]);
    await store.save();

    expect(await new PlaylistFileService().loadIndex()).toEqual([]);
  });
});
