import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router';
import { platform } from '@tauri-apps/plugin-os';
import {
  fireEvent,
  render,
  RenderResult,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';

import { i18n } from '@nuclearplayer/i18n';
import type { QueueItem, Track } from '@nuclearplayer/model';
import { Platform, PlatformProvider } from '@nuclearplayer/ui';

import { routeTree } from '../../routeTree.gen';
import { useQueueStore } from '../../stores/queue/queueStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { useSoundStore } from '../../stores/soundStore';
import { ConnectedPlayerBar } from './ConnectedPlayerBar';

const user = userEvent.setup();

const defaultTrack: Track = {
  title: 'Test Track',
  artists: [
    {
      name: 'Test Artist',
      roles: [],
      source: { provider: 'test', id: 'a1' },
    },
  ],
  source: { provider: 'test', id: 't1' },
};

class QueueItemBuilder {
  private item: QueueItem;

  constructor() {
    this.item = {
      id: 'qi-1',
      track: { ...defaultTrack },
      status: 'success',
      addedAtIso: new Date().toISOString(),
    };
  }

  withId(id: string) {
    this.item.id = id;
    return this;
  }

  withTrack(track: Track) {
    this.item.track = track;
    return this;
  }

  withTitle(title: string) {
    this.item.track.title = title;
    return this;
  }

  withArtist(name: string) {
    this.item.track.artists = [
      { name, roles: [], source: { provider: 'test', id: 'a1' } },
    ];
    return this;
  }

  withArtistSource(provider: string, id: string) {
    const [artist] = this.item.track.artists;
    this.item.track.artists = [{ ...artist, source: { provider, id } }];
    return this;
  }

  withoutArtistSource() {
    const [artist] = this.item.track.artists;
    this.item.track.artists = [{ name: artist.name, roles: artist.roles }];
    return this;
  }

  withAlbum(title: string, provider: string, id: string) {
    this.item.track.album = {
      title,
      source: { provider, id },
    };
    return this;
  }

  withArtwork(url: string) {
    this.item.track.artwork = {
      items: [{ url }],
    };
    return this;
  }

  withStatus(status: QueueItem['status']) {
    this.item.status = status;
    return this;
  }

  withError(error: string) {
    this.item.status = 'error';
    this.item.error = error;
    return this;
  }

  build(): QueueItem {
    return structuredClone(this.item);
  }
}

type MountResult = RenderResult & {
  router: ReturnType<typeof createRouter<typeof routeTree>>;
};

export const ConnectedPlayerBarWrapper = {
  QueueItemBuilder,

  // Explicit return type is required here to avoid the "The inferred type of 'ConnectedPlayerBarWrapper' cannot be named without a reference to" error
  async mount(): Promise<MountResult> {
    // The mobile-only strip (70ffa493) unmounted the desktop bar from the app
    // shell, so the suite mounts it directly with the providers it needs.
    // RouterContextProvider gives ConnectedNowPlaying's useNavigate a real
    // router without rendering the route tree around it.
    const history = createMemoryHistory({ initialEntries: ['/dashboard'] });
    const router = createRouter({ routeTree, history });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const component = render(
      <PlatformProvider platform={platform() as Platform}>
        <I18nextProvider i18n={i18n}>
          <QueryClientProvider client={queryClient}>
            <RouterContextProvider router={router}>
              <ConnectedPlayerBar />
            </RouterContextProvider>
          </QueryClientProvider>
        </I18nextProvider>
      </PlatformProvider>,
    );
    await screen.findByTestId('player-shuffle-button');
    return { ...component, router };
  },

  seedQueueItem(item: QueueItem) {
    useQueueStore.setState({
      items: [item],
      currentIndex: 0,
    });
  },

  setPlaybackPosition(seconds: number) {
    useSoundStore.setState({
      seek: seconds,
      status: 'paused',
      src: useSoundStore.getState().src ?? {
        url: '/track.mp3',
        protocol: 'http',
      },
      srcItemId: useQueueStore.getState().getCurrentItem()?.id ?? null,
    });
  },

  get playbackPosition() {
    return useSoundStore.getState().seek;
  },

  seedVolume(volume01: number) {
    useSettingsStore.setState({
      values: { 'core.playback.volume': volume01 },
    });
  },

  seedShuffle(enabled: boolean) {
    useSettingsStore.setState({
      values: {
        ...useSettingsStore.getState().values,
        'core.playback.shuffle': enabled,
      },
    });
  },

  seedRepeatMode(mode: 'off' | 'all' | 'one') {
    useSettingsStore.setState({
      values: {
        ...useSettingsStore.getState().values,
        'core.playback.repeat': mode,
      },
    });
  },

  nowPlaying: {
    title(text: string) {
      return within(screen.getByTestId('now-playing-title')).getByText(text);
    },
    artist(text: string) {
      return within(screen.getByTestId('player-now-playing-artist')).getByText(
        text,
      );
    },
    get thumbnail() {
      return screen.queryByTestId('player-now-playing-thumbnail');
    },
    get placeholder() {
      return screen.queryByTestId('player-now-playing-placeholder');
    },
    get resolving() {
      return screen.queryByTestId('player-now-playing-resolving');
    },
    get error() {
      return screen.queryByTestId('player-now-playing-error');
    },
    async clickRetry() {
      await user.click(screen.getByTestId('player-now-playing-retry'));
    },
    async clickTitle() {
      await user.click(screen.getByTestId('now-playing-title'));
    },
    async clickArtist() {
      await user.click(screen.getByTestId('player-now-playing-artist'));
    },
  },

  controls: {
    playButton: {
      get element() {
        return screen.getByTestId('player-play-button');
      },
      async click() {
        await user.click(this.element);
      },
    },
    nextButton: {
      get element() {
        return screen.getByTestId('player-next-button');
      },
      async click() {
        await user.click(this.element);
      },
    },
    shuffleButton: {
      get element() {
        return screen.getByTestId('player-shuffle-button');
      },
      async click() {
        await user.click(this.element);
      },
    },
    repeatButton: {
      get element() {
        return screen.getByTestId('player-repeat-button');
      },
      async click() {
        await user.click(this.element);
      },
    },
    discoveryButton: {
      get element() {
        return screen.getByTestId('player-discovery-button');
      },
      async click() {
        await user.click(this.element);
      },
    },
  },

  volume: {
    get slider() {
      return screen.getByTestId('player-volume-slider');
    },
    get rangeInput() {
      return within(this.slider).getByRole('slider');
    },
    async changeValue(value: number) {
      fireEvent.change(this.rangeInput, { target: { value: String(value) } });
    },
  },
};
