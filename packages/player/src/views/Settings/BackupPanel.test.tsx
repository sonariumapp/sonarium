import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { BackupPanel } from './BackupPanel';

const { invokeMock, toastError, toastSuccess } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@tauri-apps/plugin-fs', () => ({
  mkdir: vi.fn(),
  writeFile: vi.fn(),
}));
vi.mock('sonner', () => ({
  toast: { error: toastError, success: toastSuccess },
}));

const openRestoreDialog = async () => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) {
    throw new Error('backup file input not rendered');
  }
  fireEvent.change(input, {
    target: {
      files: [
        new File(['encrypted bytes'], 'backup.snb', {
          type: 'application/octet-stream',
        }),
      ],
    },
  });
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByRole('heading', { name: 'Restore backup' });
  return dialog;
};

const submitPassphrase = async (dialog: HTMLElement, passphrase: string) => {
  await userEvent.type(
    within(dialog).getByPlaceholderText('passphrase'),
    passphrase,
  );
  await userEvent.click(
    within(dialog).getByRole('button', { name: 'Restore' }),
  );
};

describe('BackupPanel restore', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    toastError.mockClear();
    toastSuccess.mockClear();
  });

  it('shows the backend wrong-passphrase error and keeps the dialog open', async () => {
    invokeMock.mockRejectedValueOnce('wrong passphrase or corrupt backup');
    render(<BackupPanel />);
    const dialog = await openRestoreDialog();

    await submitPassphrase(dialog, 'not-the-passphrase');

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        'wrong passphrase or corrupt backup',
      );
    });
    expect(invokeMock).toHaveBeenCalledWith('backup_restore', {
      passphrase: 'not-the-passphrase',
      data: expect.any(String),
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'Restore' }),
    ).toBeEnabled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('reports a rejected restore without closing the dialog', async () => {
    invokeMock.mockRejectedValueOnce('unsafe path in archive: ../escape.json');
    render(<BackupPanel />);
    const dialog = await openRestoreDialog();

    await submitPassphrase(dialog, 'correct horse battery');

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        'unsafe path in archive: ../escape.json',
      );
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('reloads immediately after a successful restore and ignores duplicate submits', async () => {
    let resolveRestore:
      ((value: { files: number; bytes: number }) => void) | undefined;
    invokeMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRestore = resolve;
        }),
    );
    const reload = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload },
    });
    try {
      render(<BackupPanel />);
      const dialog = await openRestoreDialog();
      await submitPassphrase(dialog, 'correct horse battery');

      await waitFor(() => {
        expect(invokeMock).toHaveBeenCalledTimes(1);
      });
      const restoreButton = within(dialog).getByRole('button', {
        name: 'Restoring…',
      });
      expect(restoreButton).toBeDisabled();

      resolveRestore?.({ files: 2, bytes: 100 });
      await waitFor(() => {
        expect(reload).toHaveBeenCalledTimes(1);
      });
      expect(toastSuccess).toHaveBeenCalledWith('Restored 2 files. Reloading.');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(invokeMock).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  });

  it('stops native playback before reloading a successful restore', async () => {
    const clearQueue = vi.fn();
    const stop = vi.fn();
    const clearSession = vi.fn();
    const reload = vi.fn();
    const originalLocation = window.location;
    const originalAndroid = window.SonariumAndroid;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload },
    });
    window.SonariumAndroid = {
      playbackClearQueue: clearQueue,
      playbackStop: stop,
      clearMediaSession: clearSession,
    } as unknown as Window['SonariumAndroid'];
    invokeMock.mockResolvedValueOnce({ files: 3, bytes: 250 });
    try {
      render(<BackupPanel />);
      const dialog = await openRestoreDialog();
      await submitPassphrase(dialog, 'correct horse battery');

      await waitFor(() => {
        expect(reload).toHaveBeenCalledTimes(1);
      });
      expect(clearQueue).toHaveBeenCalledTimes(1);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(clearSession).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
      window.SonariumAndroid = originalAndroid;
    }
  });

  it('exports a portable copy without asking for a passphrase', async () => {
    invokeMock.mockResolvedValueOnce('UEsDBAAA');
    render(<BackupPanel />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Save portable copy' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save portable copy' }),
    );
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('backup_create_portable');
    });
  });

  it('restores a portable copy without a passphrase', async () => {
    invokeMock.mockRejectedValueOnce('bad portable archive');
    render(<BackupPanel />);
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) {
      throw new Error('backup file input not rendered');
    }
    fireEvent.change(input, {
      target: {
        files: [
          new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], 'portable.snb', {
            type: 'application/octet-stream',
          }),
        ],
      },
    });
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).queryByPlaceholderText('passphrase'),
    ).not.toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Restore' }),
    );
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('backup_restore_portable', {
        data: expect.any(String),
      });
    });
    expect(toastError).toHaveBeenCalledWith('bad portable archive');
  });

  it('restores the last local snapshot from the panel', async () => {
    invokeMock.mockRejectedValueOnce('no local snapshot available');
    render(<BackupPanel />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Restore last snapshot' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Restore snapshot' }),
    );
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('backup_snapshot_restore_last');
    });
    expect(toastError).toHaveBeenCalledWith('no local snapshot available');
  });

  it('does not stop native playback when restore fails', async () => {
    const clearSession = vi.fn();
    const originalAndroid = window.SonariumAndroid;
    window.SonariumAndroid = {
      playbackStop: vi.fn(),
      playbackClearQueue: vi.fn(),
      clearMediaSession: clearSession,
    } as unknown as Window['SonariumAndroid'];
    invokeMock.mockRejectedValueOnce('not a sonarium backup');
    try {
      render(<BackupPanel />);
      const dialog = await openRestoreDialog();
      await submitPassphrase(dialog, 'correct horse battery');
      await waitFor(() => {
        expect(toastError).toHaveBeenCalledWith('not a sonarium backup');
      });
      expect(clearSession).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    } finally {
      window.SonariumAndroid = originalAndroid;
    }
  });
});
