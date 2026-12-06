import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import { httpHost } from '../../services/httpHost';
import { usePersonalizedFeedStore } from '../../services/personalizedFeed';
import { commands } from '../../services/tauri/bindings';
import { useFavoritesStore } from '../../stores/favoritesStore';
import { usePlaylistStore } from '../../stores/playlistStore';
import { useQueueStore } from '../../stores/queue/queueStore';
import { useStartupStore } from '../../stores/startupStore';
import { DashboardWrapper } from './Dashboard.test-wrapper';

describe('Dashboard view (100% Personalized)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(commands, 'historyTopTracks').mockResolvedValue([]);
    vi.spyOn(commands, 'historyTopArtists').mockResolvedValue([]);
    DashboardWrapper.reset();
    usePersonalizedFeedStore.getState().clearFeed();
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
  });

  it('shows a skeleton during startup instead of personalized content', async () => {
    act(() => {
      useStartupStore.getState().startStartup();
    });

    await DashboardWrapper.mount();

    expect(DashboardWrapper.skeleton).toBeInTheDocument();
    expect(
      screen.queryByTestId('personalized-empty-state'),
    ).not.toBeInTheDocument();
  });

  it('shows personalized empty state with no listening history and navigates to search', async () => {
    const { router } = await DashboardWrapper.mount();

    expect(screen.getByTestId('personalized-empty-state')).toBeInTheDocument();
    expect(
      screen.getByText('Start listening to build your feed'),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('personalized-empty-search'));
    expect(router.state.location.pathname).toBe('/search');
  });

  it('never renders generic global chart widgets even when a dashboard provider is registered', async () => {
    DashboardWrapper.seedProvider(
      DashboardWrapper.fixtures.topTracksAndArtistsProvider(),
    );
    DashboardWrapper.seedProvider(
      DashboardWrapper.fixtures.newReleasesProvider(),
    );
    DashboardWrapper.seedProvider(
      DashboardWrapper.fixtures.topAlbumsProvider(),
    );
    DashboardWrapper.seedProvider(
      DashboardWrapper.fixtures.editorialPlaylistsProvider(),
    );

    await DashboardWrapper.mount();

    expect(DashboardWrapper.topTracks.table).not.toBeInTheDocument();
    expect(DashboardWrapper.newReleases.heading).not.toBeInTheDocument();
    expect(DashboardWrapper.topAlbums.heading).not.toBeInTheDocument();
    expect(DashboardWrapper.editorialPlaylists.heading).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('dashboard-top-artists'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('personalized-empty-state')).toBeInTheDocument();
  });

  it('renders personalized shelves when listening history and personalized feed are populated', async () => {
    vi.mocked(commands.historyTopTracks).mockResolvedValue([
      {
        title: 'Sudno',
        artists: ['Molchat Doma'],
        artworkUrl: null,
        plays: 6,
        msPlayed: 1200000,
      },
    ]);
    vi.mocked(commands.historyTopArtists).mockResolvedValue([
      {
        name: 'Molchat Doma',
        artworkUrl: null,
        plays: 6,
        msPlayed: 1200000,
      },
    ]);

    const recTrack = {
      title: 'Zakaz',
      artists: [
        {
          name: 'Ploho',
          roles: [],
          source: { provider: 'deezer-rec', id: 'ploho' },
        },
      ],
      source: { provider: 'deezer-rec', id: 'deezer:2' },
    };

    usePersonalizedFeedStore.setState({
      feed: {
        seedArtists: ['Molchat Doma'],
        recommendedTracks: [
          {
            track: recTrack,
            reason: 'Inspired by Molchat Doma',
            seedArtist: 'Molchat Doma',
          },
        ],
        artistShelves: [
          {
            seedArtist: 'Molchat Doma',
            tracks: [recTrack],
          },
        ],
        similarArtists: [
          {
            id: '123',
            name: 'Ploho',
            reason: 'Similar to Molchat Doma',
          },
        ],
        albums: [
          {
            id: '501',
            title: 'Belaya Polosa',
            artistName: 'Molchat Doma',
            releaseDate: '2024-09-06',
          },
        ],
        mixes: [
          {
            id: '901',
            title: '100% Molchat Doma',
            trackCount: 25,
            seedArtist: 'Molchat Doma',
          },
        ],
        updatedAtMs: Date.now(),
      },
      lastSignature: 'molchat doma',
      loading: false,
    });

    await DashboardWrapper.mount();

    expect(
      screen.getByRole('heading', { name: 'Made for You' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        name: 'Because You Listen to Molchat Doma',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Similar Artists' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'New Releases' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Mixes' })).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: 'Jump Back In' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Your Top Artists' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Sudno')).toBeInTheDocument();

    const playArtistBtn = screen.getByRole('button', { name: 'Play Ploho' });
    expect(playArtistBtn.parentElement).not.toHaveClass('overflow-hidden');
    expect(playArtistBtn.parentElement).not.toHaveClass('rounded-full');

    vi.spyOn(httpHost, 'fetch').mockResolvedValueOnce({
      status: 200,
      headers: {},
      body: JSON.stringify({
        data: [
          {
            id: 999,
            title: 'Molodost',
            duration: 185,
            artist: { id: 123, name: 'Ploho' },
          },
        ],
      }),
    });

    await userEvent.click(playArtistBtn);
    expect(useQueueStore.getState().items[0]?.track.title).toBe('Molodost');
  });
});
