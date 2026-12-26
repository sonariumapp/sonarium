import { invoke } from '@tauri-apps/api/core';
import { appDataDir, join } from '@tauri-apps/api/path';
import { mkdir, writeFile } from '@tauri-apps/plugin-fs';
import { ChangeEvent, FC, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useTranslation } from '@nuclearplayer/i18n';
import { Button, Dialog } from '@nuclearplayer/ui';

import {
  isPlaybackPositionPersistenceStarted,
  startPlaybackPositionPersistence,
  stopPlaybackPositionPersistence,
} from '../../services/playbackPositionPersistence';
import {
  isQueuePersistenceStarted,
  startQueuePersistence,
  stopQueuePersistence,
} from '../../stores/queue/persistence';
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
  const { t } = useTranslation('preferences');
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingImport, setPendingImport] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const busyRef = useRef(false);
  const readTokenRef = useRef(0);

  const resetForm = () => {
    setExportOpen(false);
    setImportOpen(false);
    setPassphrase('');
    setConfirm('');
    setBusy(false);
    setPendingImport(null);
    busyRef.current = false;
  };

  const close = () => {
    if (busyRef.current) {
      return;
    }
    resetForm();
  };

  const exportBackup = async () => {
    if (busyRef.current) {
      return;
    }
    if (passphrase.length < 8) {
      toast.error(t('backup.useAtLeast8'));
      return;
    }
    if (passphrase !== confirm) {
      toast.error(t('backup.passphrasesDoNotMatch'));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const data = await invoke<string>('backup_create', { passphrase });
      const name = `sonarium-backup-${new Date().toISOString().slice(0, 10)}.snb`;
      if (isAndroidRuntime()) {
        const result = window.SonariumAndroid?.exportBackup?.(data, name);
        if (!result || result.startsWith('ERROR')) {
          toast.error(result ?? t('backup.exportUnavailable'));
          return;
        }
        toast.success(t('backup.savedToDownloads'));
      } else {
        const dir = await join(await appDataDir(), 'backups');
        await mkdir(dir, { recursive: true });
        const path = await join(dir, name);
        await writeFile(path, fromBase64(data));
        toast.success(t('backup.savedToPath', { path }));
      }
      resetForm();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const pickImport = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || busyRef.current) {
      return;
    }
    const token = ++readTokenRef.current;
    void readFileAsBase64(file)
      .then((data) => {
        if (token !== readTokenRef.current || busyRef.current) {
          return;
        }
        setPendingImport(data);
        setPassphrase('');
        setImportOpen(true);
      })
      .catch(() => {
        if (token === readTokenRef.current) {
          toast.error(t('backup.readFailed'));
        }
      });
  };

  const importBackup = async () => {
    if (!pendingImport || busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    let reloading = false;
    const queueWasPersisting = isQueuePersistenceStarted();
    const positionWasPersisting = isPlaybackPositionPersistenceStarted();
    try {
      // Quiesce JS persistence before restore touches the files so a debounced
      // queue/position write cannot overwrite restored data mid-restore.
      stopQueuePersistence();
      stopPlaybackPositionPersistence();
      const info = await invoke<BackupInfo>('backup_restore', {
        passphrase,
        data: pendingImport,
      });
      toast.success(t('backup.restored', { count: info.files }));
      reloading = true;
      readTokenRef.current += 1;
      setExportOpen(false);
      setImportOpen(false);
      setPassphrase('');
      setConfirm('');
      setPendingImport(null);
      // The restored queue replaces the session that may still be playing in
      // the native service. Stop it before the WebView reloads so the new UI
      // cannot mount paused while the old track keeps playing natively.
      try {
        window.SonariumAndroid?.playbackClearQueue?.();
        window.SonariumAndroid?.playbackStop?.();
        window.SonariumAndroid?.clearMediaSession?.();
      } catch {
        // Bridge may already be gone during teardown; the reload still runs.
      }
      // Reload immediately so in-memory stores cannot flush over the restored
      // files. Persistence stays stopped until the reload discards this session.
      window.location.reload();
    } catch (error) {
      if (queueWasPersisting) {
        startQueuePersistence();
      }
      if (positionWasPersisting) {
        startPlaybackPositionPersistence();
      }
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      if (!reloading) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  return (
    <div className="border-border bg-muted/40 mt-6 rounded-lg border px-4 py-4 text-sm">
      <div className="mb-1 font-bold">{t('backup.title')}</div>
      <p className="text-muted-foreground mb-4">{t('backup.description')}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setExportOpen(true)}>
          {t('backup.exportButton')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => fileRef.current?.click()}
        >
          {t('backup.restoreButton')}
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
        <Dialog.Title>{t('backup.exportTitle')}</Dialog.Title>
        <Dialog.Description>{t('backup.exportDescription')}</Dialog.Description>
        <div className="mt-3 flex flex-col gap-2">
          <input
            type="password"
            className="border-border bg-background rounded-md border px-3 py-2"
            placeholder={t('backup.passphrasePlaceholder')}
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
          />
          <input
            type="password"
            className="border-border bg-background rounded-md border px-3 py-2"
            placeholder={t('backup.repeatPlaceholder')}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </div>
        <Dialog.Actions>
          <Dialog.Close>{t('common:actions.cancel')}</Dialog.Close>
          <Button disabled={busy} onClick={() => void exportBackup()}>
            {busy ? t('backup.encrypting') : t('backup.exportAction')}
          </Button>
        </Dialog.Actions>
      </Dialog.Root>

      <Dialog.Root isOpen={importOpen} onClose={close}>
        <Dialog.Title>{t('backup.restoreTitle')}</Dialog.Title>
        <Dialog.Description>
          {t('backup.restoreDescription')}
        </Dialog.Description>
        <input
          type="password"
          className="border-border bg-background mt-3 w-full rounded-md border px-3 py-2"
          placeholder={t('backup.passphrasePlaceholderShort')}
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
        />
        <Dialog.Actions>
          <Dialog.Close>{t('common:actions.cancel')}</Dialog.Close>
          <Button disabled={busy} onClick={() => void importBackup()}>
            {busy ? t('backup.restoring') : t('backup.restoreAction')}
          </Button>
        </Dialog.Actions>
      </Dialog.Root>
    </div>
  );
};
