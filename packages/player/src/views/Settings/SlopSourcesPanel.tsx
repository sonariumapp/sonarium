import { useTranslation } from '@nuclearplayer/i18n';

import { SLOP_LIST_SNAPSHOT } from '../../services/slopData';
import { SLOP_SOURCES } from '../../services/slopFilter';

export const SlopSourcesPanel = () => {
  const { t } = useTranslation('preferences');

  return (
    <div
      className="border-border bg-muted/40 mt-6 rounded-lg border px-4 py-3 text-sm"
      data-testid="slop-sources-panel"
    >
      <div className="font-semibold">
        {t('appearance.hideSlopSources.title')}
      </div>
      <p className="text-muted-foreground mt-1 text-xs">
        {t('appearance.hideSlopSources.description')}
      </p>
      <ul className="mt-3 flex flex-col gap-1.5">
        {SLOP_SOURCES.map((source) => (
          <li
            key={source.id}
            className="flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <span className="font-medium">{source.name}</span>
            <span className="text-muted-foreground font-mono">
              {`${source.license} · ${
                source.id === 'ai-wording'
                  ? t('appearance.hideSlopSources.rules', {
                      count: source.count,
                    })
                  : t('appearance.hideSlopSources.entries', {
                      count: source.count,
                    })
              }`}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground mt-2 text-[11px]">
        {t('appearance.hideSlopSources.snapshot', {
          date: SLOP_LIST_SNAPSHOT,
        })}
      </p>
    </div>
  );
};
