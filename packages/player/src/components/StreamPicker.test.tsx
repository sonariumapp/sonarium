import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '@nuclearplayer/i18n';
import type { QueueItem } from '@nuclearplayer/model';

import { playbackManager } from '../services/playback';
import { providersHost } from '../services/providersHost';
import { clearStreamingHostCaches } from '../services/streamingHost';
import { useDownloadStore } from '../stores/downloadStore';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSoundStore } from '../stores/soundStore';
import {
  createMockCandidate,
  StreamingProviderBuilder,
} from '../test/builders/StreamingProviderBuilder';
import { createQueueItem } from '../test/fixtures/queue';
import { StreamPicker } from './StreamPicker';

vi.mock('sonner', () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const buildItem = (candidates = ['first', 'second']): QueueItem => {
  const item = createQueueItem('Picker Track');
  return {
    ...item,
    status: 'success',
    track: {
      ...item.track,
      streamCandidates: candidates.map((id) => ({
        ...createMockCandidate(id, `Source ${id}`),
        durationMs: 180_000,
        stream: {
          url: `https://example.com/${id}.mp3`,
          protocol: 'https',
          container: 'flac',
          mimeType: 'audio/flac',
          bitrateKbps: 900,
        } as never,
      })),
    },
  };
};

const renderPicker = (onClose = vi.fn()) =>
  render(
    <I18nextProvider i18n={i18n}>
      <StreamPicker open variant="dialog" onClose={onClose} />
    </I18nextProvider>,
  );

describe('StreamPicker', () => {
  beforeEach(() => {
    providersHost.clear();
    clearStreamingHostCaches();
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
    useDownloadStore.setState({
      items: {},
      downloadingKeys: {},
      downloadStates: {},
      cancelledKeys: {},
      batchCancelRequested: false,
      isBatchDownloading: false,
      batchProgress: null,
    });
    useSoundStore.setState({
      src: null,
      status: 'stopped',
      seek: 0,
      duration: 0,
    });
    useQueueStore.setState(useQueueStore.getInitialState());
    useQueueStore.setState({
      items: [buildItem()],
      currentIndex: 0,
      isReady: true,
      isLoading: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists candidates and switches to the selected source', async () => {
    const onClose = vi.fn();
    const playSpy = vi
      .spyOn(playbackManager, 'play')
      .mockImplementation(() => {});
    renderPicker(onClose);

    const rows = screen.getAllByTestId('stream-picker-candidate');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute('data-active', 'true');
    expect(screen.getByText(/Source second/)).toBeInTheDocument();
    expect(screen.getAllByText(/Lossless FLAC/)).toHaveLength(2);

    await userEvent.click(rows[1]);

    const updated = useQueueStore.getState().getCurrentItem();
    expect(updated?.track.streamCandidates?.[0]?.id).toBe('second');
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows a distinct resolving state while the stream is loading', () => {
    const item = buildItem();
    item.status = 'loading';
    useQueueStore.setState({ items: [item], currentIndex: 0 });
    renderPicker();

    expect(screen.getByTestId('stream-picker-resolving')).toHaveTextContent(
      'Resolving stream',
    );
    expect(screen.queryByTestId('stream-picker-error')).not.toBeInTheDocument();
  });

  it('shows the translated playback error and retries from the picker', async () => {
    const item = buildItem();
    item.status = 'error';
    item.error = 'streaming:errors.noCandidatesFound';
    useQueueStore.setState({ items: [item], currentIndex: 0 });
    const playSpy = vi
      .spyOn(playbackManager, 'play')
      .mockImplementation(() => {});
    renderPicker();

    const error = screen.getByTestId('stream-picker-error');
    expect(error).toHaveTextContent('Playback failed');
    expect(error).toHaveTextContent('Failed to find stream candidates');

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(playSpy).toHaveBeenCalledTimes(1);
  });

  it('removes a wrong non-Monochrome candidate locally so another platform can be picked', async () => {
    renderPicker();

    const wrongButtons = screen.getAllByRole('button', {
      name: 'Wrong version',
    });
    expect(wrongButtons).toHaveLength(2);
    await userEvent.click(wrongButtons[1]);

    await waitFor(() => {
      expect(
        useQueueStore
          .getState()
          .getCurrentItem()
          ?.track.streamCandidates?.map((c) => c.id),
      ).toEqual(['first']);
    });
  });

  it('searches all streaming providers and appends new candidates', async () => {
    providersHost.register(
      new StreamingProviderBuilder()
        .withSearchForTrack(async () => [
          createMockCandidate('extra', 'Extra source'),
        ])
        .build(),
    );
    renderPicker();

    await userEvent.click(
      screen.getByRole('button', { name: /Search All Streaming Sources/i }),
    );

    await waitFor(() => {
      expect(
        useQueueStore.getState().getCurrentItem()?.track.streamCandidates,
      ).toHaveLength(3);
    });
    expect(
      useQueueStore
        .getState()
        .getCurrentItem()
        ?.track.streamCandidates?.map((c) => c.id),
    ).toEqual(['first', 'second', 'extra']);
  });
});
