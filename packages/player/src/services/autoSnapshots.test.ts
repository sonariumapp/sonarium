import {
  createAutoSnapshot,
  restoreAutoSnapshotIfNeeded,
  startAutoSnapshots,
  stopAutoSnapshots,
} from './autoSnapshots';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

describe('autoSnapshots', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    stopAutoSnapshots();
  });

  afterEach(() => {
    stopAutoSnapshots();
  });

  it('asks the backend to restore a missing snapshot before stores load', async () => {
    invokeMock.mockResolvedValueOnce({
      restored: true,
      files: 4,
      bytes: 1200,
      snapshot: 'snapshot-1.snb',
    });

    const result = await restoreAutoSnapshotIfNeeded();

    expect(invokeMock).toHaveBeenCalledWith(
      'backup_snapshot_restore_if_needed',
    );
    expect(result).toEqual({
      restored: true,
      files: 4,
      bytes: 1200,
      snapshot: 'snapshot-1.snb',
    });
  });

  it('treats an unavailable backend as a no-op', async () => {
    invokeMock.mockRejectedValueOnce(new Error('no backend'));

    await expect(restoreAutoSnapshotIfNeeded()).resolves.toEqual({
      restored: false,
      files: 0,
      bytes: 0,
      snapshot: null,
    });
  });

  it('creates a snapshot through the backend', async () => {
    invokeMock.mockResolvedValueOnce({ files: 2, bytes: 100 });

    await createAutoSnapshot();

    expect(invokeMock).toHaveBeenCalledWith('backup_snapshot_create');
  });

  it('flushes a snapshot when the app page is hidden', async () => {
    invokeMock.mockResolvedValue({ files: 2, bytes: 100 });
    startAutoSnapshots();
    try {
      window.dispatchEvent(new Event('pagehide'));
      await vi.waitFor(() =>
        expect(invokeMock).toHaveBeenCalledWith('backup_snapshot_create'),
      );
    } finally {
      stopAutoSnapshots();
    }
  });
});
