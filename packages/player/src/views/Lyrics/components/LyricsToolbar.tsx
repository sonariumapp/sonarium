import isEmpty from 'lodash-es/isEmpty';
import isNil from 'lodash-es/isNil';
import {
  AArrowDownIcon,
  AArrowUpIcon,
  LanguagesIcon,
  Loader2Icon,
  MinusIcon,
  PlusIcon,
} from 'lucide-react';
import { FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { isSyncedLyricsType } from '@nuclearplayer/model';
import type { AttributedLyrics } from '@nuclearplayer/plugin-sdk';
import { Button, LyricsSourcePicker, Stepper, Toggle } from '@nuclearplayer/ui';

import { useCoreSetting } from '../../../hooks/useCoreSetting';
import { formatLyricsOffset, toLyricsSources } from '../../../utils/lyrics';

type LyricsToolbarProps = {
  results: AttributedLyrics[];
  selectedResult: AttributedLyrics | undefined;
  onSelectProvider: (providerId: string) => void;
  offsetMs: number;
  onShowEarlier: () => void;
  onShowLater: () => void;
  canTranslate: boolean;
  isTranslating: boolean;
  isTranslated: boolean;
  onToggleTranslation: () => void;
};

export const LyricsToolbar: FC<LyricsToolbarProps> = ({
  results,
  selectedResult,
  onSelectProvider,
  offsetMs,
  onShowEarlier,
  onShowLater,
  canTranslate,
  isTranslating,
  isTranslated,
  onToggleTranslation,
}) => {
  const { t } = useTranslation('lyrics');
  const [textSize, setTextSize] = useCoreSetting<number>('lyrics.textSize');
  const [autoScroll, setAutoScroll] =
    useCoreSetting<boolean>('lyrics.autoScroll');
  const sources = results.flatMap(toLyricsSources);
  const selectedType = selectedResult?.lyrics.type;
  const isSynced = !isNil(selectedType) && isSyncedLyricsType(selectedType);

  return (
    <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1.5 px-4 py-2 md:px-10 md:py-0">
      {!isEmpty(sources) && (
        <LyricsSourcePicker
          data-testid="lyrics-source-picker"
          className="w-auto min-w-0 flex-1 md:w-56 md:flex-none"
          sources={sources}
          value={selectedResult?.providerId ?? ''}
          onValueChange={onSelectProvider}
          typeLabels={{
            wordSynced: t('types.wordSynced'),
            lineSynced: t('types.lineSynced'),
            plain: t('types.plain'),
          }}
        />
      )}
      {canTranslate && (
        <Button
          data-testid="lyrics-translate-button"
          className="shrink-0"
          variant="secondary"
          size="icon-sm"
          aria-label={isTranslated ? t('showOriginal') : t('translate')}
          aria-pressed={isTranslated}
          title={isTranslated ? t('showOriginal') : t('translate')}
          disabled={isTranslating}
          onClick={onToggleTranslation}
        >
          {isTranslating ? (
            <Loader2Icon size={16} className="animate-spin" />
          ) : (
            <LanguagesIcon size={16} />
          )}
        </Button>
      )}
      <span className="hidden flex-1 md:block" />
      {!isEmpty(sources) && !isNil(textSize) && (
        <Stepper
          className="shrink-0"
          decrementIcon={<AArrowDownIcon size={15} />}
          incrementIcon={<AArrowUpIcon size={15} />}
          onDecrement={() => setTextSize(textSize - 1)}
          onIncrement={() => setTextSize(textSize + 1)}
          isDecrementDisabled={textSize === 0}
          isIncrementDisabled={textSize === 2}
          labels={{
            decrement: t('smaller'),
            increment: t('larger'),
          }}
        />
      )}
      {isSynced && (
        <label className="flex shrink-0 items-center gap-1.5 px-1 text-sm font-bold md:gap-2 md:px-2">
          {t('autoScroll')}
          <Toggle
            label={t('autoScroll')}
            checked={Boolean(autoScroll)}
            onChange={setAutoScroll}
          />
        </label>
      )}
      {isSynced && (
        <Stepper
          data-testid="lyrics-offset-controls"
          className="shrink-0"
          value={formatLyricsOffset(t, offsetMs)}
          decrementIcon={<MinusIcon size={14} />}
          incrementIcon={<PlusIcon size={14} />}
          onDecrement={onShowEarlier}
          onIncrement={onShowLater}
          labels={{
            decrement: t('showEarlier'),
            increment: t('showLater'),
          }}
        />
      )}
    </div>
  );
};
