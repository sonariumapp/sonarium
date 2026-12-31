import {
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { FC } from 'react';

import { RepeatMode } from '@nuclearplayer/model';

import { cn } from '../../utils';
import { formatTimeSeconds } from '../../utils/time';
import { Button } from '../Button';
import { useSeekBar } from '../PlayerBar/useSeekBar';

export type SonariumJamControlsProps = {
  isPlaying: boolean;
  isLoading?: boolean;
  shuffleActive: boolean;
  repeatMode: RepeatMode;
  isDiscoveryActive?: boolean;
  progress: number;
  elapsedSeconds: number;
  remainingSeconds: number;
  onPlayPause?: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onShuffleToggle?: () => void;
  onRepeatToggle?: () => void;
  onDiscoveryToggle?: () => void;
  onSeek?: (percent: number) => void;
  labels?: {
    shuffle?: string;
    previous?: string;
    play?: string;
    pause?: string;
    next?: string;
    repeat?: string;
    seek?: string;
  };
  className?: string;
};

export const SonariumJamControls: FC<SonariumJamControlsProps> = ({
  isPlaying,
  isLoading = false,
  shuffleActive,
  repeatMode,
  progress,
  elapsedSeconds,
  remainingSeconds,
  onPlayPause,
  onNext,
  onPrevious,
  onShuffleToggle,
  onRepeatToggle,
  onSeek,
  labels,
  className,
}) => {
  const { clamped, containerRef, handleClick, handleKeyDown, isInteractive } =
    useSeekBar({
      progress,
      isLoading,
      onSeek,
    });
  const totalSeconds = elapsedSeconds + Math.abs(remainingSeconds);

  return (
    <div
      className={cn(
        'border-border shrink-0 border-t-(length:--border-width) border-b-0 px-4 py-4',
        className,
      )}
    >
      <div className="flex items-center justify-center gap-1">
        <Button
          size="icon"
          variant={shuffleActive ? 'default' : 'text'}
          onClick={onShuffleToggle}
          aria-label={labels?.shuffle ?? 'Shuffle'}
          aria-pressed={shuffleActive}
          data-testid="jam-shuffle-button"
        >
          <Shuffle size={18} />
        </Button>

        <Button
          size="icon"
          variant="text"
          onClick={onPrevious}
          aria-label={labels?.previous ?? 'Previous track'}
          data-testid="jam-previous-button"
        >
          <SkipBack size={24} />
        </Button>

        <Button
          size="icon"
          variant="default"
          onClick={onPlayPause}
          aria-label={
            isPlaying ? (labels?.pause ?? 'Pause') : (labels?.play ?? 'Play')
          }
          className="size-14"
          data-testid={isPlaying ? 'jam-pause-button' : 'jam-play-button'}
        >
          {isPlaying ? <Pause size={28} /> : <Play size={28} />}
        </Button>

        <Button
          size="icon"
          variant="text"
          onClick={onNext}
          aria-label={labels?.next ?? 'Next track'}
          data-testid="jam-next-button"
        >
          <SkipForward size={24} />
        </Button>

        <Button
          size="icon"
          variant={repeatMode !== 'off' ? 'default' : 'text'}
          onClick={onRepeatToggle}
          aria-label={labels?.repeat ?? 'Repeat'}
          aria-pressed={repeatMode !== 'off'}
          data-testid="jam-repeat-button"
        >
          {repeatMode === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}
        </Button>
      </div>

      <div className="mt-3 w-full select-none">
        <div
          ref={containerRef}
          role="slider"
          tabIndex={isInteractive ? 0 : undefined}
          aria-label={labels?.seek ?? 'Playback position'}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(clamped)}
          aria-valuetext={`${formatTimeSeconds(elapsedSeconds)} / ${formatTimeSeconds(totalSeconds)}`}
          aria-disabled={isLoading}
          className={cn(
            'border-border surface-seekbar-track relative h-5 w-full overflow-hidden rounded-md border-(length:--border-width)',
            {
              'cursor-pointer': isInteractive,
              'pointer-events-none': !isInteractive,
            },
          )}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
        >
          <div className="absolute start-0 end-0 z-10 flex h-full items-center justify-between px-2 text-xs">
            <span className="tabular-nums">
              {formatTimeSeconds(elapsedSeconds)}
            </span>
            <span className="tabular-nums">
              {formatTimeSeconds(-Math.abs(remainingSeconds))}
            </span>
          </div>
          {isLoading ? (
            <div className="bg-stripes-diagonal absolute inset-0 opacity-80" />
          ) : (
            <div
              className="surface-seekbar h-full transition-none"
              style={{ width: `${clamped}%` }}
            />
          )}
        </div>
      </div>
    </div>
  );
};
