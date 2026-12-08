import { invoke } from '@tauri-apps/api/core';
import { appDataDir, join } from '@tauri-apps/api/path';
import { mkdir, writeFile } from '@tauri-apps/plugin-fs';
import { ChangeEvent, FC, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button, Dialog } from '@nuclearplayer/ui';

import { isAndroidRuntime } from '../../utils/runtime';

type BackupInfo = { files: number; bytes: number };

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
};

const fromBase64 = (value: string): Uint8Array =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

const readFileAsBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const buffer = reader.result;
      resolve(
        buffer instanceof ArrayBuffer ? toBase64(new Uint8Array(buffer)) : '',
      );
    };
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsArrayBuffer(file);
  });

export const BackupPanel: FC = () => {
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingImport, setPendingImport] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const close = () => {
    setExportOpen(false);
    setImportOpen(false);
    setPassphrase('');
    setConfirm('');
    setBusy(false);
    setPendingImport(null);
  };

  const exportBackup = async () => {
    if (passphrase.length < 8) {
      toast.error('Use at least 8 characters.');
      return;
    }
    if (passphrase !== confirm) {
      toast.error('The passphrases do not match.');
      return;
    }
    setBusy(true);
    try {
      const data = await invoke<string>('backup_create', { passphrase });
      const name = `sonarium-backup-${new Date().toISOString().slice(0, 10)}.snb`;
      if (isAndroidRuntime()) {
        const result = window.SonariumAndroid?.exportBackup?.(data, name);
        if (!result || result.startsWith('ERROR')) {
          toast.error(result ?? 'Backup export is unavailable.');
          return;
        }
        toast.success('Backup saved to Downloads/Sonarium.');
      } else {
        const dir = await join(await appDataDir(), 'backups');
        await mkdir(dir, { recursive: true });
        const path = await join(dir, name);
        await writeFile(path, fromBase64(data));
        toast.success(`Backup saved to ${path}`);
      }
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const pickImport = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    void readFileAsBase64(file)
      .then((data) => {
        setPendingImport(data);
        setImportOpen(true);
      })
      .catch(() => toast.error('Could not read that file.'));
  };

  const importBackup = async () => {
    if (!pendingImport) {
      return;
    }
    setBusy(true);
    try {
      const info = await invoke<BackupInfo>('backup_restore', {
        passphrase,
        data: pendingImport,
      });
      toast.success(
        `Restored ${info.files} file${info.files === 1 ? '' : 's'}. Reloading.`,
      );
      close();
      // Reload immediately so in-memory stores cannot flush over the restored
      // files.
      window.setTimeout(() => window.location.reload(), 800);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-border bg-muted/40 mt-6 rounded-lg border px-4 py-4 text-sm">
      <div className="mb-1 font-bold">encrypted backup</div>
      <p className="text-muted-foreground mb-4">
        settings, playlists, queue, favorites, downloads metadata and history.
        audio files and plugin code stay out. argon2id + aes-256-gcm.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setExportOpen(true)}>
          Export backup
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => fileRef.current?.click()}
        >
          Restore backup
        </Button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".snb,application/octet-stream"
        className="hidden"
        onChange={pickImport}
      />

      <Dialog.Root isOpen={exportOpen} onClose={close}>
        <Dialog.Title>Export backup</Dialog.Title>
        <Dialog.Description>
          Pick a passphrase. It is never stored; without it the backup cannot be
          restored.
        </Dialog.Description>
        <div className="mt-3 flex flex-col gap-2">
          <input
            type="password"
            className="border-border bg-background rounded-md border px-3 py-2"
            placeholder="passphrase (8+ characters)"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
          />
          <input
            type="password"
            className="border-border bg-background rounded-md border px-3 py-2"
            placeholder="repeat passphrase"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </div>
        <Dialog.Actions>
          <Dialog.Close>Cancel</Dialog.Close>
          <Button disabled={busy} onClick={() => void exportBackup()}>
            {busy ? 'Encrypting…' : 'Export'}
          </Button>
        </Dialog.Actions>
      </Dialog.Root>

      <Dialog.Root isOpen={importOpen} onClose={close}>
        <Dialog.Title>Restore backup</Dialog.Title>
        <Dialog.Description>
          This replaces settings, playlists, queue, favorites, downloads
          metadata and history. Audio files are not touched.
        </Dialog.Description>
        <input
          type="password"
          className="border-border bg-background mt-3 w-full rounded-md border px-3 py-2"
          placeholder="passphrase"
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
        />
        <Dialog.Actions>
          <Dialog.Close>Cancel</Dialog.Close>
          <Button disabled={busy} onClick={() => void importBackup()}>
            {busy ? 'Restoring…' : 'Restore'}
          </Button>
        </Dialog.Actions>
      </Dialog.Root>
    </div>
  );
};
