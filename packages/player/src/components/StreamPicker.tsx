import { AlertCircle, Check, Flag, Loader2, RefreshCw } from 'lucide-react';
import { FC, useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useTranslation } from '@nuclearplayer/i18n';
import { cleanTitle, type StreamCandidate } from '@nuclearplayer/model';

import { useCurrentQueueItem } from '../hooks/useCurrentQueueItem';
import { useModalFocus } from '../hooks/useModalFocus';
import { haptic } from '../services/androidMediaBridge';
import { useMobileEnhancementsStore } from '../services/mobileEnhancements';
import {
  MONOCHROME_PROVIDER_ID,
  reportMonochromeCandidate,
} from '../services/monochromeProvider';
import { playbackManager } from '../services/playback';
import { formatPlaybackError } from '../services/playback/playbackErrors';
import { resolveAllProviderCandidates } from '../services/streamingHost';
import { isOfflineBypassed } from '../services/streamResolution/offlineBypass';
import { getTrackDownloadKey, useDownloadStore } from '../stores/downloadStore';
import { useQueueStore } from '../stores/queue/queueStore';

const formatSeconds = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) {
    return '0:00';
  }
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const SOURCE_LABELS: Record<string, string> = {
  monochrome: 'Monochrome',
  'soundcloud-stream': 'SoundCloud',
  youtube: 'YouTube',
};

const sourceLabel = (
  provider: string | undefined,
  labels: { local: string; offline: string },
): string | undefined => {
  if (!provider) {
    return undefined;
  }
  const normalized = provider
    .replace(/^nuclear:/, '')
    .replace(/^sonarium-/, '');
  if (normalized === 'local') {
    return labels.local;
  }
  if (normalized === 'offline' || provider === 'offline') {
    return labels.offline;
  }
  return SOURCE_LABELS[provider] ?? SOURCE_LABELS[normalized] ?? normalized;
};

type StreamPickerProps = {
  open: boolean;
  onClose: () => void;
  variant?: 'sheet' | 'dialog';
};

/**
 * Multi-source stream switcher shared by the Android sheet and the desktop
 * player bar dialog. It surfaces resolving/error state inline and lets the
 * listener retry or switch source without leaving the picker.
 */
export const StreamPicker: FC<StreamPickerProps> = ({
  open,
  onClose,
  variant = 'dialog',
}) => {
  const { t } = useTranslation('mobile');
  const { t: tStreaming } = useTranslation('streaming');
  const currentItem = useCurrentQueueItem();
  const track = currentItem?.track;
  const dlKey = track ? getTrackDownloadKey(track) : '';
  const isTrackDownloaded = useDownloadStore((state) =>
    dlKey ? Boolean(state.items[dlKey]) : false,
  );
  const oledBlackMode = useMobileEnhancementsStore((s) => s.oledBlackMode);
  const [searchingAllStreams, setSearchingAllStreams] = useState(false);
  const [reportingCandidateId, setReportingCandidateId] = useState<
    string | null
  >(null);
  const autoSearchedStreamItemRef = useRef<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocus(open, dialogRef);

  const currentItemId = currentItem?.id;
  const itemTrack = currentItem?.track;
  const playbackError =
    currentItem?.status === 'error'
      ? formatPlaybackError(currentItem.error, tStreaming)
      : undefined;

  const handleSearchAllStreams = useCallback(
    async (silentEmpty = false) => {
      if (!currentItemId || !itemTrack || searchingAllStreams) {
        return;
      }
      setSearchingAllStreams(true);
      try {
        const all = await resolveAllProviderCandidates(itemTrack);
        const latest = useQueueStore.getState().getItemById(currentItemId);
        const latestTrack = latest?.track ?? itemTrack;
        if (all.length === 0) {
          if (!silentEmpty) {
            toast.info(t('search.noStreams'));
          }
          return;
        }
        const existing = latestTrack.streamCandidates ?? [];
        const seen = new Set(
          existing.map((c) => `${c.source?.provider ?? 'default'}:${c.id}`),
        );
        const extras = all.filter(
          (c) => !seen.has(`${c.source?.provider ?? 'default'}:${c.id}`),
        );
        const combined = [...existing, ...extras];
        if (latest) {
          useQueueStore.getState().updateItemState(currentItemId, {
            track: { ...latestTrack, streamCandidates: combined },
          });
        }
        if (!silentEmpty) {
          toast.success(t('search.found', { count: combined.length }));
        }
      } catch (error) {
        if (!silentEmpty) {
          toast.error(t('search.failed'), {
            description: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        setSearchingAllStreams(false);
      }
    },
    [currentItemId, itemTrack, searchingAllStreams, t],
  );

  const handleReportWrongVersion = async (candidate: StreamCandidate) => {
    if (!currentItemId || reportingCandidateId) {
      return;
    }
    haptic('medium');
    setReportingCandidateId(candidate.id);
    const reportableToProvider =
      candidate.source?.provider === MONOCHROME_PROVIDER_ID &&
      Boolean(candidate.stream?.providerSource?.trim());
    try {
      if (reportableToProvider) {
        const reported = await reportMonochromeCandidate(candidate, false);
        if (!reported) {
          toast.error(t('streamPicker.wrongVersionReportFailed'));
          return;
        }
      }
      // Monochrome has an upstream report endpoint; other provider plugins
      // drop the wrong candidate locally so the listener can move to another
      // source/platform without being stuck with the bad match.
      useQueueStore.getState().removeCandidate(currentItemId, candidate.id);
      toast.success(
        t(
          reportableToProvider
            ? 'streamPicker.wrongVersionReported'
            : 'streamPicker.wrongVersionRemoved',
        ),
      );
    } catch {
      toast.error(t('streamPicker.wrongVersionReportFailed'));
    } finally {
      setReportingCandidateId(null);
    }
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (
      open &&
      currentItemId &&
      itemTrack &&
      (itemTrack.streamCandidates?.length ?? 0) <= 1 &&
      !searchingAllStreams &&
      autoSearchedStreamItemRef.current !== currentItemId
    ) {
      autoSearchedStreamItemRef.current = currentItemId;
      void handleSearchAllStreams(true);
    }
  }, [
    open,
    currentItemId,
    itemTrack,
    searchingAllStreams,
    handleSearchAllStreams,
  ]);

  if (!open || !currentItem || !track) {
    return null;
  }

  const isOfflinePlaying =
    isTrackDownloaded && !isOfflineBypassed(currentItem.id);
  const artistName =
    track.artists?.map((a) => a.name).join(', ') || t('common.unknownArtist');
  const candidates = track.streamCandidates ?? [];

  return (
    <div
      data-testid="stream-picker-backdrop"
      className={
        variant === 'sheet'
          ? 'fixed inset-0 z-[60] flex flex-col justify-end bg-black/60'
          : 'fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4'
      }
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('streamPicker.title')}
        data-testid="stream-picker"
        className={
          variant === 'sheet'
            ? 'animate-in slide-in-from-bottom-6 border-border flex max-h-[75dvh] flex-col rounded-t-2xl border-t pb-[max(1rem,env(safe-area-inset-bottom))] duration-200 outline-none'
            : 'border-border flex max-h-[75dvh] w-full max-w-md flex-col rounded-2xl border shadow-xl outline-none'
        }
        style={{
          backgroundColor: oledBlackMode ? '#09090b' : 'var(--background)',
          color: 'var(--foreground)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-border flex items-center justify-between border-b px-4 py-3">
          <div className="min-w-0 flex-1 pe-2">
            <div className="text-sm font-extrabold">
              {t('streamPicker.title')}
            </div>
            <div className="truncate text-[11px] opacity-70">
              {cleanTitle(track.title)} • {artistName}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] items-center rounded-md border px-3 text-xs font-bold active:scale-95"
          >
            {t('common.close')}
          </button>
        </div>

        <div className="px-4 pt-3">
          <button
            type="button"
            disabled={searchingAllStreams}
            onClick={() => {
              haptic('medium');
              void handleSearchAllStreams(false);
            }}
            className="bg-primary text-primary-foreground flex w-full items-center justify-center gap-2 rounded-xl py-2 text-xs font-extrabold shadow transition active:scale-95 disabled:opacity-60"
          >
            {searchingAllStreams ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <RefreshCw size={14} />
            )}
            <span>
              {searchingAllStreams
                ? t('streamPicker.searchingAll')
                : t('streamPicker.searchAll')}
            </span>
          </button>
        </div>

        <div className="flex-1 space-y-1.5 overflow-y-auto p-4">
          {currentItem.status === 'loading' && (
            <div
              data-testid="stream-picker-resolving"
              className="flex items-center gap-2 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-2.5 text-xs font-medium text-sky-200"
            >
              <Loader2 size={14} className="shrink-0 animate-spin" />
              <span>{t('streamPicker.resolving')}</span>
            </div>
          )}
          {playbackError && (
            <div
              data-testid="stream-picker-error"
              className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2.5 text-xs text-rose-200"
            >
              <div className="flex items-start gap-2">
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="font-bold">
                    {t('streamPicker.playbackFailed')}
                  </div>
                  <div className="mt-0.5 break-words opacity-85">
                    {playbackError}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  haptic('medium');
                  playbackManager.play();
                }}
                className="mt-2 inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-current/25 px-3 py-1.5 text-[11px] font-bold active:scale-95"
              >
                {t('common.retry')}
              </button>
            </div>
          )}
          {isOfflinePlaying && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/20 px-3 py-2.5 text-start">
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-bold text-emerald-200">
                  {t('streamPicker.playingOfflineTitle')}
                </div>
                <div className="mt-0.5 text-[10px] text-emerald-100/80">
                  {t('streamPicker.playingOfflineDescription')}
                </div>
              </div>
              <Check size={16} className="shrink-0 text-emerald-300" />
            </div>
          )}
          {candidates.length === 0 ? (
            <div className="rounded-xl border border-dashed p-6 text-center text-xs opacity-70">
              {searchingAllStreams
                ? t('streamPicker.searchingAll')
                : t('streamPicker.noCandidates')}
            </div>
          ) : (
            candidates.map((cand, idx) => {
              const isActive = idx === 0 && !cand.failed && !isOfflinePlaying;
              const providerLabel =
                sourceLabel(cand.source?.provider, {
                  local: t('common.localFile'),
                  offline: t('common.offline'),
                }) ?? 'stream';
              const mime = cand.stream?.mimeType?.toLowerCase() ?? '';
              const lossless =
                mime.includes('flac') ||
                mime.includes('wav') ||
                mime.includes('alac');
              const qualityLabel = [
                lossless
                  ? t('streamPicker.qualityLossless', {
                      container: cand.stream?.container
                        ? ` ${cand.stream.container.toUpperCase()}`
                        : '',
                    })
                  : cand.stream?.codec?.toUpperCase(),
                cand.stream?.bitDepth
                  ? `${cand.stream.bitDepth}-bit`
                  : undefined,
                cand.stream?.sampleRateHz
                  ? `${Math.round(cand.stream.sampleRateHz / 1000)} kHz`
                  : undefined,
                cand.stream?.bitrateKbps
                  ? `${cand.stream.bitrateKbps} kbps`
                  : undefined,
                cand.stream?.qualityLabel,
              ]
                .filter(Boolean)
                .join(' · ');
              const providerName = (cand.source?.provider ?? '').toLowerCase();
              const canReportWrongVersion =
                Boolean(cand.stream?.url) &&
                providerName !== 'local' &&
                providerName !== 'offline' &&
                !cand.stream?.url?.includes('/local/');
              return (
                <div
                  key={`${cand.source?.provider ?? 'p'}-${cand.id}-${idx}`}
                  className={`flex min-h-11 w-full items-stretch overflow-hidden rounded-xl border transition ${
                    isActive
                      ? 'bg-primary text-primary-foreground border-transparent font-bold shadow'
                      : 'border-border bg-black/15'
                  }`}
                >
                  <button
                    type="button"
                    data-testid="stream-picker-candidate"
                    data-active={isActive}
                    onClick={() => {
                      haptic('medium');
                      useQueueStore
                        .getState()
                        .selectCandidate(currentItem.id, cand.id);
                      playbackManager.play();
                      onClose();
                      toast.success(
                        t('streamPicker.switched', {
                          title: cleanTitle(cand.title) || cand.id,
                        }),
                      );
                    }}
                    className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2.5 text-start transition active:scale-[0.98]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-bold">
                        {isActive ? '▶ ' : ''}
                        {cleanTitle(cand.title) || cand.id}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] opacity-75">
                        <span className="rounded bg-black/25 px-1.5 py-0.5 font-semibold">
                          {providerLabel}
                        </span>
                        {qualityLabel ? (
                          <span className="font-semibold">{qualityLabel}</span>
                        ) : null}
                        {cand.durationMs ? (
                          <span className="font-mono">
                            {formatSeconds(cand.durationMs / 1000)}
                          </span>
                        ) : null}
                        {cand.failed && (
                          <span className="text-rose-400">
                            • {t('streamPicker.failed')}
                          </span>
                        )}
                      </div>
                    </div>
                    {isActive && <Check size={16} className="shrink-0" />}
                  </button>
                  {canReportWrongVersion && (
                    <button
                      type="button"
                      disabled={reportingCandidateId === cand.id}
                      aria-label={t('streamPicker.wrongVersion')}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleReportWrongVersion(cand);
                      }}
                      className="flex min-h-11 shrink-0 items-center gap-1 border-s border-current/15 px-2.5 text-[10px] font-semibold opacity-75 transition active:scale-95 disabled:opacity-40"
                    >
                      {reportingCandidateId === cand.id ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Flag size={12} />
                      )}
                      <span>{t('streamPicker.wrongVersion')}</span>
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
