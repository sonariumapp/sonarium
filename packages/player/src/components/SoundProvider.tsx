import type { FC, PropsWithChildren } from 'react';
import { useCallback, useEffect } from 'react';

import { LoggerProvider, Sound, SoundError } from '@nuclearplayer/hifi';
import type { TFunction } from '@nuclearplayer/i18n';
import { useTranslation } from '@nuclearplayer/i18n';

import { useCoreSetting } from '../hooks/useCoreSetting';
import { eventBus } from '../services/eventBus';
import { Logger } from '../services/logger';
import {
  disposeActiveDspGraph,
  syncAudioElementDsp,
} from '../services/mobileEnhancements';
import { playbackManager } from '../services/playback';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSoundStore } from '../stores/soundStore';
import { errorMessage } from '../utils/errorMessage';
import { nativePlaybackAvailable, NativeSound } from './NativeSound';

const describePlaybackError = (error: Error, t: TFunction): string => {
  if (error instanceof SoundError) {
    return t(`errors.hifi.${error.code}`, { details: error.details });
  }
  return errorMessage(error);
};

export const SoundProvider: FC<PropsWithChildren> = ({ children }) => {
  const { t } = useTranslation('streaming');
  const { src, status, seek, seekVersion } = useSoundStore();
  const [crossfadeMs] = useCoreSetting<number>('playback.crossfadeMs');
  const preload: HTMLAudioElement['preload'] = 'auto';
  const crossOrigin = '' as const;
  const [volume01] = useCoreSetting<number>('playback.volume');
  // Native engine is built in when available (no toggle) for consistent,
  // performant playback and media-session behavior.
  const useNativeEngine = nativePlaybackAvailable();
  const [muted] = useCoreSetting<boolean>('playback.muted');
  const volumePercent = muted ? 0 : Math.round((volume01 ?? 1) * 100);
  const soundKey = src?.url;
  const effectiveSrc = src;

  useEffect(() => {
    LoggerProvider.init(Logger.streaming);
  }, []);

  useEffect(() => {
    if (crossfadeMs !== undefined) {
      useSoundStore.getState().setCrossfadeMs(crossfadeMs);
    }
  }, [crossfadeMs]);

  useEffect(() => {
    if (soundKey) {
      syncAudioElementDsp();
    }
    return () => {
      disposeActiveDspGraph();
    };
  }, [soundKey]);

  const handleTimeUpdate = useCallback(
    ({ position, duration }: { position: number; duration: number }) => {
      useSoundStore.getState().updatePlayback(position, duration);
      playbackManager.observePlaybackDuration(duration);
    },
    [],
  );

  const handleEnd = useCallback(() => {
    playbackManager.finishTrack();
  }, []);

  const handleCanPlay = useCallback(() => {
    playbackManager.sourceReady();
  }, []);

  const handleSourceInvalid = useCallback(() => {
    const currentTrack = useQueueStore.getState().getCurrentItem()?.track;
    if (currentTrack) {
      eventBus.emit('streamSourceInvalid', currentTrack);
    }
  }, []);

  const handleError = useCallback(
    (error: Error) => {
      const message = describePlaybackError(error, t);
      Logger.streaming.error(`Playback error: ${message}`);
      playbackManager.sourceFailed(message);
    },
    [t],
  );

  return (
    <>
      {effectiveSrc && soundKey && useNativeEngine && (
        <NativeSound
          key="native-engine"
          src={effectiveSrc}
          status={status}
          seek={seek}
          seekVersion={seekVersion}
          volume={volumePercent}
          preload={preload}
          crossOrigin={crossOrigin}
          onTimeUpdate={handleTimeUpdate}
          onEnd={handleEnd}
          onCanPlay={handleCanPlay}
          onError={handleError}
        />
      )}
      {effectiveSrc && soundKey && !useNativeEngine && (
        <Sound
          key={soundKey}
          src={effectiveSrc}
          status={status}
          seek={seek}
          seekVersion={seekVersion}
          volume={volumePercent}
          preload={preload}
          crossOrigin={crossOrigin}
          onTimeUpdate={handleTimeUpdate}
          onEnd={handleEnd}
          onCanPlay={handleCanPlay}
          onError={handleError}
          onSourceInvalid={handleSourceInvalid}
        />
      )}
      {children}
    </>
  );
};
