import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Track } from '@nuclearplayer/model';

import { providersHost } from '../../services/providersHost';
import { useDownloadStore } from '../../stores/downloadStore';
import { useFavoritesStore } from '../../stores/favoritesStore';
import { usePlaylistStore } from '../../stores/playlistStore';
import { useQueueStore } from '../../stores/queue/queueStore';
import { MetadataProviderBuilder } from '../../test/builders/MetadataProviderBuilder';
import { SearchWrapper } from './Search.test-wrapper';

const setNavigatorOnline = (value: boolean | undefined) => {
  if (value === undefined) {
    Reflect.deleteProperty(navigator, 'onLine');
    return;
  }
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    get: () => value,
  });
};

const favoriteTrack: Track = {
  title: 'Dreams',
  artists: [{ name: 'Fleetwood Mac', roles: [] }],
  album: { title: 'Rumours', source: { provider: 'metadata', id: 'rumours' } },
  source: { provider: 'metadata', id: 'dreams' },
};

describe('Search offline fallback', () => {
  beforeEach(() => {
    providersHost.clear();
    useDownloadStore.setState({ items: {}, downloadingKeys: {} });
    useFavoritesStore.setState({
      tracks: [],
      albums: [],
      artists: [],
      loaded: true,
    });
    usePlaylistStore.setState({
      index: [],
      playlists: new Map(),
      loaded: true,
    });
    useQueueStore.setState({ items: [], currentIndex: 0 });
  });

  afterEach(() => {
    setNavigatorOnline(undefined);
    useDownloadStore.setState({ items: {}, downloadingKeys: {} });
    useFavoritesStore.setState({
      tracks: [],
      albums: [],
      artists: [],
      loaded: true,
    });
  });

  it('searches downloaded tracks, local files, favorites and playlists while offline', async () => {
    setNavigatorOnline(false);
    useFavoritesStore.setState({
      tracks: [{ ref: favoriteTrack, addedAtIso: '2026-01-01T00:00:00.000Z' }],
      albums: [],
      artists: [],
      loaded: true,
    });

    await SearchWrapper.mount('rumours');

    expect(await screen.findByTestId('search-offline')).toBeVisible();
    expect(screen.getByText('Dreams')).toBeVisible();
    expect(
      screen.getByText(
        'Searching downloads, local files, favorites and playlists.',
      ),
    ).toBeVisible();
  });

  it('shows an honest offline empty state when nothing local matches', async () => {
    setNavigatorOnline(false);

    await SearchWrapper.mount('nothing local');

    expect(await screen.findByTestId('search-offline-empty')).toBeVisible();
    expect(screen.getByText('No matches offline')).toBeVisible();
  });

  it('runs the online metadata search once connectivity returns', async () => {
    const search = vi.fn(async () => ({
      tracks: [
        {
          title: 'Online Result',
          artists: [{ name: 'Online Artist', roles: [] }],
          source: { provider: 'offline-retry-provider', id: 'online-1' },
        },
      ],
    }));
    providersHost.register(
      MetadataProviderBuilder.bioStyleProvider()
        .withId('offline-retry-provider')
        .withSearch(search)
        .build(),
    );
    setNavigatorOnline(false);
    useFavoritesStore.setState({
      tracks: [{ ref: favoriteTrack, addedAtIso: '2026-01-01T00:00:00.000Z' }],
      albums: [],
      artists: [],
      loaded: true,
    });

    await SearchWrapper.mount('dreams');
    expect(await screen.findByTestId('search-offline')).toBeVisible();
    expect(search).not.toHaveBeenCalled();

    setNavigatorOnline(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    expect(await screen.findByText('Online Result')).toBeVisible();
    expect(search).toHaveBeenCalledTimes(1);
  });
});
