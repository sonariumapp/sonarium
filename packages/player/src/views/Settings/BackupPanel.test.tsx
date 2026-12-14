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
});
