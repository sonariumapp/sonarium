import { useMemo } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { Button } from '@nuclearplayer/ui';

import { MEDIA_SHIELD_SETTING_ID } from '../../services/mediaPrivacyShield';
import { STRICT_OFFLINE_SETTING_ID } from '../../services/privacyGuard';
import {
  clearPrivacyLog,
  summarizePrivacyLog,
  usePrivacyLog,
} from '../../services/privacyLog';
import { useSettingsStore } from '../../stores/settingsStore';

const MAX_HOSTS = 8;

export const PrivacyDashboard = () => {
  const { t } = useTranslation('preferences');
  const entries = usePrivacyLog();
  const strictOffline = Boolean(
    useSettingsStore((s) => s.getValue(STRICT_OFFLINE_SETTING_ID)),
  );
  const mediaShield = Boolean(
    useSettingsStore((s) => s.getValue(MEDIA_SHIELD_SETTING_ID) !== false),
  );

  const hosts = useMemo(
    () => summarizePrivacyLog(entries).slice(0, MAX_HOSTS),
    [entries],
  );
  const blockedCount = useMemo(
    () => entries.filter((entry) => entry.blocked).length,
    [entries],
  );

  return (
    <div className="border-border bg-muted/40 mt-6 rounded-lg border px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={`inline-block size-2 rounded-full ${
              strictOffline ? 'bg-red-500' : 'bg-emerald-500'
            }`}
          />
          <span className="font-semibold">{t('privacy.dashboard.title')}</span>
        </div>
        <span className="text-muted-foreground text-xs">
          {strictOffline
            ? t('privacy.dashboard.strictOfflineOn')
            : t('privacy.dashboard.strictOfflineOff')}
        </span>
      </div>

      <p className="text-muted-foreground mt-1 text-xs">
        {mediaShield
          ? t('privacy.dashboard.mediaShieldOn')
          : t('privacy.dashboard.mediaShieldOff')}
      </p>

      <p className="text-muted-foreground mt-1 text-xs">
        {t('privacy.dashboard.localOnly')}
      </p>

      {hosts.length === 0 ? (
        <p className="text-muted-foreground mt-3 text-xs">
          {t('privacy.dashboard.empty')}
        </p>
      ) : (
        <ul className="mt-3 flex flex-col gap-1">
          {hosts.map((summary) => (
            <li
              key={summary.host}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span className="font-mono text-xs break-all">
                {summary.host}
              </span>
              <span className="text-muted-foreground flex gap-2 text-xs">
                <span>
                  {t('privacy.dashboard.requestCount', {
                    count: summary.count,
                  })}
                </span>
                {summary.blocked > 0 && (
                  <span className="text-red-500">
                    {t('privacy.dashboard.blockedCount', {
                      count: summary.blocked,
                    })}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <span className="text-muted-foreground text-xs">
          {t('privacy.dashboard.requestCount', { count: entries.length })}
          {blockedCount > 0
            ? ` · ${t('privacy.dashboard.blockedCount', { count: blockedCount })}`
            : ''}
        </span>
        <Button
          variant="secondary"
          size="sm"
          disabled={entries.length === 0}
          onClick={() => clearPrivacyLog()}
        >
          {t('privacy.dashboard.clear')}
        </Button>
      </div>
    </div>
  );
};
