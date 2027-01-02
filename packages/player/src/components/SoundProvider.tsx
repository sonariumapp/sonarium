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
import { useSettingsStore } from '../stores/settingsStore';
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
  // Read volume synchronously from the store. The useSetting hook starts as
  // undefined and resolves async, which would briefly send 100% volume to the
  // native player on mount/remount (for example across sleep/wake webview
  // lifecycle).
  const volume01 = useSettingsStore((state) =>
    state.getValue('core.playback.volume'),
  );
  // Native engine is preferred when available for consistent playback and
  // media-session behavior.
  const nativeAudioEnabled = useSettingsStore((state) =>
    state.getValue('core.playback.nativeAudio'),
  );
  const useNativeEngine =
    nativeAudioEnabled !== false && nativePlaybackAvailable();
  const muted = useSettingsStore((state) =>
    state.getValue('core.playback.muted'),
  );
  const volumePercent =
    muted === true
      ? 0
      : Math.round((((volume01 as number | undefined) ?? 1) as number) * 100);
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
