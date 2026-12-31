import { KeyboardEvent, MouseEvent, useCallback, useMemo, useRef } from 'react';

import { isRtl } from '../../utils';

type UseSeekBarParams = {
  progress: number;
  isLoading?: boolean;
  onSeek?: (percent: number) => void;
};

export const useSeekBar = ({
  progress,
  isLoading = false,
  onSeek,
}: UseSeekBarParams) => {
  const clamped = useMemo(
    () => Math.max(0, Math.min(100, progress)),
    [progress],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const isInteractive = Boolean(onSeek) && !isLoading;

  const handleClick = useCallback(
    (e: MouseEvent) => {
      if (!isInteractive) {
        return;
      }
      const target = containerRef.current;
      if (!target) {
        return;
      }
      const rect = target.getBoundingClientRect();
      const offset = e.clientX - rect.left;
      const x = isRtl(target) ? rect.width - offset : offset;
      const percent = (x / rect.width) * 100;
      const clampedPercent = Math.max(0, Math.min(100, percent));
      onSeek?.(clampedPercent);
    },
    [isInteractive, onSeek],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!isInteractive) {
        return;
      }
      const rtl = isRtl(e.currentTarget);
      const smallStep = 5;
      const largeStep = 10;
      const deltas: Record<string, number> = {
        ArrowRight: rtl ? -smallStep : smallStep,
        ArrowUp: smallStep,
        ArrowLeft: rtl ? smallStep : -smallStep,
        ArrowDown: -smallStep,
        PageUp: largeStep,
        PageDown: -largeStep,
      };
      let next: number | undefined;
      if (e.key === 'Home') {
        next = 0;
      } else if (e.key === 'End') {
        next = 100;
      } else if (e.key in deltas) {
        next = clamped + deltas[e.key];
      }
      if (next === undefined) {
        return;
      }
      e.preventDefault();
      onSeek?.(Math.max(0, Math.min(100, next)));
    },
    [clamped, isInteractive, onSeek],
  );

  return {
    clamped,
    containerRef,
    handleClick,
    handleKeyDown,
    isInteractive,
  } as const;
};

export type UseSeekBarReturn = ReturnType<typeof useSeekBar>;
