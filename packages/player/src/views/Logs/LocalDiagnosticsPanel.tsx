import { useEffect } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { Button } from '@nuclearplayer/ui';

import {
  clearCrashMarker,
  clearNativeFailures,
  loadCrashMarkerFromNative,
  setCrashMarkerEnabled,
  useDiagnosticsState,
} from '../../services/diagnostics';

type LocalDiagnosticsPanelProps = {
  onShare: () => void | Promise<void>;
};

export const LocalDiagnosticsPanel = ({
  onShare,
}: LocalDiagnosticsPanelProps) => {
  const { t } = useTranslation('logs');
  const {
    crashMarker,
    crashMarkerAvailable,
    crashMarkerEnabled,
    nativeFailures,
  } = useDiagnosticsState();

  useEffect(() => {
    loadCrashMarkerFromNative();
  }, []);

  return (
    <div className="border-border bg-muted/40 mb-4 rounded-xl border-(length:--border-width) p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold">{t('diagnostics.title')}</span>
        <Button size="sm" variant="secondary" onClick={() => void onShare()}>
          {t('shareButton')}
        </Button>
      </div>
      <p className="text-muted-foreground mt-1">{t('diagnostics.localOnly')}</p>

      {crashMarkerAvailable && (
        <>
          <label className="mt-2 flex min-h-[44px] cursor-pointer items-center gap-3 font-bold">
            <input
              type="checkbox"
              checked={crashMarkerEnabled}
              onChange={(event) => setCrashMarkerEnabled(event.target.checked)}
            />
            {t('diagnostics.crashMarkerLabel')}
          </label>
          <p className="text-muted-foreground mt-1">
            {t('diagnostics.crashMarkerDescription')}
          </p>
        </>
      )}

      {crashMarker && (
        <div
          role="status"
          className="border-border mt-2 rounded-lg border-(length:--border-width) p-2"
        >
          <p className="font-bold">
            {crashMarker.kind === 'anr'
              ? t('diagnostics.markerAnr')
              : t('diagnostics.markerCrash')}
          </p>
          {crashMarker.atIso && (
            <p className="text-muted-foreground mt-1 font-mono text-[11px]">
              {crashMarker.atIso}
            </p>
          )}
          {crashMarker.detail && (
            <p className="mt-1 font-mono text-[11px] break-all">
              {crashMarker.detail}
            </p>
          )}
          <div className="mt-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => clearCrashMarker()}
            >
              {t('diagnostics.clearMarker')}
            </Button>
          </div>
        </div>
      )}

      {nativeFailures.length > 0 && (
        <div className="border-border mt-2 rounded-lg border-(length:--border-width) p-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">
              {t('diagnostics.nativeFailuresTitle')}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => clearNativeFailures()}
            >
              {t('diagnostics.clearNativeFailures')}
            </Button>
          </div>
          <ul className="mt-1 flex flex-col gap-1">
            {nativeFailures.map((failure) => (
              <li key={failure.id}>
                <div className="text-muted-foreground flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  <span>
                    {failure.kind === 'service'
                      ? t('diagnostics.nativeService')
                      : t('diagnostics.nativePlayback')}
                  </span>
                  <span>{failure.code}</span>
                  <span>{failure.atIso}</span>
                </div>
                <p className="font-mono text-[11px] break-all">
                  {failure.message}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
