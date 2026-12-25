import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useMobileEnhancementsStore } from '../../services/mobileEnhancements';
import { playbackManager } from '../../services/playback';
import { STRICT_OFFLINE_SETTING_ID } from '../../services/privacyGuard';
import { providersHost } from '../../services/providersHost';
import { useQueueStore } from '../../stores/queue/queueStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { useSoundStore } from '../../stores/soundStore';
import { DiscoveryProviderBuilder } from '../../test/builders/DiscoveryProviderBuilder';
import { MetadataProviderBuilder } from '../../test/builders/MetadataProviderBuilder';
import { ConnectedPlayerBarWrapper as Wrapper } from './ConnectedPlayerBar.test-wrapper';

beforeEach(() => {
  providersHost.clear();
  useQueueStore.setState({
    items: [],
    currentIndex: 0,
  });
  useMobileEnhancementsStore.setState({
    desktopHubOpen: false,
    nowPlayingOpen: false,
    desktopStreamPickerOpen: false,
    sleepEndAt: null,
  });
  useSettingsStore.setState({
    definitions: {},
    values: {},
    loaded: true,
  });
  useSoundStore.setState({
    status: 'stopped',
    seek: 0,
    duration: 0,
  });
});

describe('ConnectedNowPlaying', () => {
  it('shows track title, artist, and thumbnail when a track is playing', async () => {
    const item = new Wrapper.QueueItemBuilder()
      .withTitle('Paranoid Android')
      .withArtwork('https://example.com/art.jpg')
      .withArtist('Radiohead')
      .build();
    Wrapper.seedQueueItem(item);
    await Wrapper.mount();

    expect(Wrapper.nowPlaying.title('Paranoid Android')).toBeInTheDocument();
    expect(Wrapper.nowPlaying.artist('Radiohead')).toBeInTheDocument();
    expect(Wrapper.nowPlaying.thumbnail).toBeInTheDocument();
    expect(Wrapper.nowPlaying.thumbnail).toHaveAttribute(
      'src',
      'https://example.com/art.jpg',
    );
  });

  it('shows placeholder when no track is playing', async () => {
    await Wrapper.mount();

    expect(Wrapper.nowPlaying.placeholder).toBeInTheDocument();
    expect(Wrapper.nowPlaying.thumbnail).not.toBeInTheDocument();
  });

  it('shows placeholder when track has no artwork', async () => {
    const item = new Wrapper.QueueItemBuilder().build();
    Wrapper.seedQueueItem(item);
    await Wrapper.mount();

    expect(Wrapper.nowPlaying.placeholder).toBeInTheDocument();
    expect(Wrapper.nowPlaying.thumbnail).not.toBeInTheDocument();
  });

  it('navigates to the artist page when the artist name is clicked', async () => {
    providersHost.register(
      MetadataProviderBuilder.albumDetailsProvider()
        .withId('test-provider')
        .build(),
    );
    const item = new Wrapper.QueueItemBuilder()
      .withArtist('Radiohead')
      .withArtistSource('test-provider', 'artist-123')
      .build();
    Wrapper.seedQueueItem(item);
    const { router } = await Wrapper.mount();

    await Wrapper.nowPlaying.clickArtist();

    expect(router.state.location.pathname).toBe(
      '/artist/test-provider/artist-123',
    );
  });

  it('navigates to the album page when the title is clicked', async () => {
    providersHost.register(
      MetadataProviderBuilder.albumDetailsProvider()
        .withId('test-provider')
        .build(),
    );
    const item = new Wrapper.QueueItemBuilder()
      .withAlbum('OK Computer', 'test-provider', 'album-456')
      .build();
    Wrapper.seedQueueItem(item);
    const { router } = await Wrapper.mount();

    await Wrapper.nowPlaying.clickTitle();

    expect(router.state.location.pathname).toBe(
      '/album/test-provider/album-456',
    );
  });

  it('navigates to search when clicking an artist without a source', async () => {
    const item = new Wrapper.QueueItemBuilder()
      .withArtist('Radiohead')
      .withoutArtistSource()
      .build();
    Wrapper.seedQueueItem(item);
    const { router } = await Wrapper.mount();

    await Wrapper.nowPlaying.clickArtist();

    expect(router.state.location.pathname).toBe('/search');
    expect(router.state.location.search).toEqual({ q: 'Radiohead' });
  });

  it('hides remote artwork while strict offline is on', async () => {
    const item = new Wrapper.QueueItemBuilder()
      .withTitle('Paranoid Android')
      .withArtwork('https://example.com/art.jpg')
      .build();
    Wrapper.seedQueueItem(item);
    await useSettingsStore.getState().setValue(STRICT_OFFLINE_SETTING_ID, true);

    await Wrapper.mount();

    expect(Wrapper.nowPlaying.thumbnail).not.toBeInTheDocument();
    expect(Wrapper.nowPlaying.placeholder).toBeInTheDocument();
  });

  it('shows a resolving status while the stream is loading', async () => {
    const item = new Wrapper.QueueItemBuilder()
      .withTitle('Paranoid Android')
      .withStatus('loading')
      .build();
    Wrapper.seedQueueItem(item);
    await Wrapper.mount();

    expect(Wrapper.nowPlaying.resolving).toHaveTextContent('Resolving stream');
  });

  it('shows the translated playback error and retries from the player bar', async () => {
    const item = new Wrapper.QueueItemBuilder()
      .withTitle('Paranoid Android')
      .withError('streaming:errors.noCandidatesFound')
      .build();
    Wrapper.seedQueueItem(item);
    const playSpy = vi
      .spyOn(playbackManager, 'play')
      .mockImplementation(() => {});
    try {
      await Wrapper.mount();

      expect(Wrapper.nowPlaying.error).toHaveTextContent(
        'Failed to find stream candidates',
      );
      await Wrapper.nowPlaying.clickRetry();
      expect(playSpy).toHaveBeenCalledTimes(1);
    } finally {
      playSpy.mockRestore();
    }
  });

  it('does not make the title clickable when the track has no album', async () => {
    const item = new Wrapper.QueueItemBuilder()
      .withTitle('Paranoid Android')
      .build();
    Wrapper.seedQueueItem(item);
    const { router } = await Wrapper.mount();

    expect(Wrapper.nowPlaying.title('Paranoid Android')).toBeInTheDocument();

    await Wrapper.nowPlaying.clickTitle();

    expect(router.state.location.pathname).toBe('/dashboard');
  });
});

describe('ConnectedControls', () => {
  it('clicking shuffle toggles shuffleEnabled in the settings store', async () => {
    Wrapper.seedShuffle(false);
    await Wrapper.mount();

    await Wrapper.controls.shuffleButton.click();
    expect(useSettingsStore.getState().values['core.playback.shuffle']).toBe(
      true,
    );

    await Wrapper.controls.shuffleButton.click();
    expect(useSettingsStore.getState().values['core.playback.shuffle']).toBe(
      false,
    );
  });

  it('clicking repeat cycles through modes: off -> all -> one -> off', async () => {
    Wrapper.seedRepeatMode('off');
    await Wrapper.mount();

    await Wrapper.controls.repeatButton.click();
    expect(useSettingsStore.getState().values['core.playback.repeat']).toBe(
      'all',
    );

    await Wrapper.controls.repeatButton.click();
    expect(useSettingsStore.getState().values['core.playback.repeat']).toBe(
      'one',
    );

    await Wrapper.controls.repeatButton.click();
    expect(useSettingsStore.getState().values['core.playback.repeat']).toBe(
      'off',
    );
  });

  it('clicking discovery toggles the discovery setting', async () => {
    providersHost.register(new DiscoveryProviderBuilder().build());
    await Wrapper.mount();

    await Wrapper.controls.discoveryButton.click();
    expect(useSettingsStore.getState().values['core.playback.discovery']).toBe(
      true,
    );

    await Wrapper.controls.discoveryButton.click();
    expect(useSettingsStore.getState().values['core.playback.discovery']).toBe(
      false,
    );
  });
});

describe('ConnectedVolume', () => {
  it('volume slider reflects the current volume from settings store', async () => {
    Wrapper.seedVolume(0.6);
    await Wrapper.mount();

    expect(Wrapper.volume.rangeInput).toHaveValue('60');
  });

  it('slider updates when the store volume changes after mount', async () => {
    Wrapper.seedVolume(0.5);
    await Wrapper.mount();

    expect(Wrapper.volume.rangeInput).toHaveValue('50');

    act(() => {
      useSettingsStore.setState({
        values: { 'core.playback.volume': 0.8 },
      });
    });

    expect(Wrapper.volume.rangeInput).toHaveValue('80');
  });

  it('changing the volume slider updates the settings store value', async () => {
    Wrapper.seedVolume(0.5);
    await Wrapper.mount();

    await Wrapper.volume.changeValue(75);

    const storedVolume = useSettingsStore.getState().values[
      'core.playback.volume'
    ] as number;
    expect(storedVolume).toBe(0.75);
  });
});

describe('Desktop Android-Parity Controls', () => {
  it('toggles sleep timer from player bar', async () => {
    await Wrapper.mount();
    await userEvent.click(screen.getByRole('button', { name: 'Sleep Timer' }));
    expect(useMobileEnhancementsStore.getState().sleepEndAt).not.toBeNull();
  });
});
