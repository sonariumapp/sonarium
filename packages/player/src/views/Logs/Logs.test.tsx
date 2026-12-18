import * as path from '@tauri-apps/api/path';
import * as dialog from '@tauri-apps/plugin-dialog';
import * as fs from '@tauri-apps/plugin-fs';
import * as opener from '@tauri-apps/plugin-opener';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
  recordNativeFailure,
  resetDiagnosticsForTesting,
} from '../../services/diagnostics';
import { LogsWrapper } from './Logs.test-wrapper';

vi.mock('@tauri-apps/api/core', async () => {
  const { defaultInvokeResult } =
    await import('../../test/utils/defaultInvokeResult');
  return {
    invoke: vi.fn((cmd: string) => defaultInvokeResult(cmd)),
  };
});

vi.mock('@tauri-apps/api/app', () => ({
  getVersion: vi.fn().mockResolvedValue('1.0.0'),
}));

vi.mock('@tauri-apps/plugin-log', () => ({
  attachLogger: vi.fn().mockResolvedValue(() => {}),
  warn: () => Promise.resolve(),
  debug: () => Promise.resolve(),
  trace: () => Promise.resolve(),
  info: () => Promise.resolve(),
  error: () => Promise.resolve(),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  save: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-fs', () => ({
  writeTextFile: vi.fn(),
}));

vi.mock('@tauri-apps/api/path', () => ({
  appLogDir: vi.fn().mockResolvedValue('/path/to/logs'),
}));

vi.mock('@tauri-apps/plugin-opener', () => ({
  revealItemInDir: vi.fn(),
}));

describe('Logs view', () => {
  const originalAndroid = window.SonariumAndroid;

  beforeEach(() => {
    vi.clearAllMocks();
    resetDiagnosticsForTesting();
    window.SonariumAndroid = originalAndroid;
  });

  afterEach(() => {
    resetDiagnosticsForTesting();
    window.SonariumAndroid = originalAndroid;
  });

  it('renders the Logs view with LogViewer', async () => {
    await LogsWrapper.mount();
    expect(LogsWrapper.searchInput).toBeInTheDocument();
  });

  it('exports logs to a file when export button is clicked', async () => {
    vi.mocked(dialog.save).mockResolvedValue('/path/to/logs.txt');
    vi.mocked(fs.writeTextFile).mockResolvedValue(undefined);

    await LogsWrapper.mount();
    await LogsWrapper.exportButton.click();

    expect(dialog.save).toHaveBeenCalled();
    expect(fs.writeTextFile).toHaveBeenCalledWith(
      '/path/to/logs.txt',
      expect.stringContaining('Sonarium'),
    );
  });

  it('does not write file if user cancels save dialog', async () => {
    vi.mocked(dialog.save).mockResolvedValue(null);

    await LogsWrapper.mount();
    await LogsWrapper.exportButton.click();

    expect(dialog.save).toHaveBeenCalled();
    expect(fs.writeTextFile).not.toHaveBeenCalled();
  });

  it('opens log folder when open log folder button is clicked', async () => {
    await LogsWrapper.mount();
    await LogsWrapper.openLogFolderButton.click();

    expect(path.appLogDir).toHaveBeenCalled();
    expect(opener.revealItemInDir).toHaveBeenCalledWith('/path/to/logs');
  });

  it('shares redacted logs through the Android share sheet', async () => {
    const shareText = vi.fn(() => 'OK');
    window.SonariumAndroid = {
      shareText,
    } as unknown as Window['SonariumAndroid'];

    await LogsWrapper.mount();
    await userEvent.click(
      screen.getByRole('button', { name: /share redacted logs/i }),
    );

    await waitFor(() => expect(shareText).toHaveBeenCalledOnce());
    const [title, text] = shareText.mock.calls[0] as [string, string];
    expect(title).toBe('Sonarium logs');
    expect(text).toContain('# Sonarium - Redacted Log Export');
  });

  it('shows the local crash marker with clear and disable controls', async () => {
    const getCrashMarker = vi.fn(() =>
      JSON.stringify({
        kind: 'crash',
        atIso: '2026-12-17T09:00:00Z',
        detail: 'fatal https://x.test/a?token=secret',
      }),
    );
    const clearCrashMarker = vi.fn(() => 'OK');
    const setCrashMarkerEnabled = vi.fn(() => 'OK');
    window.SonariumAndroid = {
      getCrashMarker,
      clearCrashMarker,
      setCrashMarkerEnabled,
      isCrashMarkerEnabled: vi.fn(() => true),
    } as unknown as Window['SonariumAndroid'];

    await LogsWrapper.mount();

    expect(
      await screen.findByText(/crash detected in the last session/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText('fatal https://x.test/a?[REDACTED]'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/token=secret/)).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: /clear marker/i }),
    );
    expect(clearCrashMarker).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(
        screen.queryByText(/crash detected in the last session/i),
      ).not.toBeInTheDocument(),
    );

    const checkbox = screen.getByRole('checkbox', {
      name: /record crash and ANR markers locally/i,
    });
    expect(checkbox).toBeChecked();
    await userEvent.click(checkbox);
    expect(setCrashMarkerEnabled).toHaveBeenCalledWith(false);
  });

  it('shows redacted native playback failures in diagnostics', async () => {
    recordNativeFailure({
      kind: 'playback',
      code: 'ERROR_CODE_IO_BAD_HTTP_STATUS',
      message: 'failed https://stream.test/track?token=secret',
    });

    await LogsWrapper.mount();

    expect(
      await screen.findByText(/native playback failures/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText('failed https://stream.test/track?[REDACTED]'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/token=secret/)).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: /clear failures/i }),
    );
    expect(
      screen.queryByText(/native playback failures/i),
    ).not.toBeInTheDocument();
  });
});
