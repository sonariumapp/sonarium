import { FC, RefObject, useMemo } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import type { LineSyncedLyrics, WordSyncedLyrics } from '@nuclearplayer/model';
import { SyncedLyrics } from '@nuclearplayer/ui';

import { useCoreSetting } from '../../../hooks/useCoreSetting';
import { usePlaybackPositionMs } from '../../../hooks/usePlaybackPositionMs';
import { useSoundStore } from '../../../stores/soundStore';
import { useThemeStore } from '../../../stores/themeStore';

type ConnectedSyncedLyricsProps = {
  lyrics: LineSyncedLyrics | WordSyncedLyrics;
  offsetMs: number;
  viewportRef: RefObject<HTMLDivElement>;
  className?: string;
};

const APPLE_MUSIC_THEME_ID = 'nuclear:apple-music';

// Apple Music highlights the active line word by word. Line-synced lyrics
// only carry line timings, so spread the line duration across its words.
const estimateWordTimings = (lyrics: LineSyncedLyrics): WordSyncedLyrics => ({
  type: 'wordSynced',
  metadata: lyrics.metadata,
  sections: lyrics.sections.map((section) => ({
    ...section,
    lines: section.lines.map((line) => {
      const text = line.segments.map((segment) => segment.text).join('');
      const words = text.split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        return line as never;
      }
      const totalChars = words.reduce((sum, word) => sum + word.length, 0) || 1;
      const duration = Math.max(1, line.endMs - line.startMs);
      let cursor = line.startMs;
      const segments = words.map((word, index) => {
        const startMs = cursor;
        const endMs =
          index === words.length - 1
            ? line.endMs
            : Math.min(
                line.endMs,
                Math.round(cursor + duration * (word.length / totalChars)),
              );
        cursor = endMs;
        return {
          text: index === 0 ? word : ` ${word}`,
          startMs,
          endMs,
        };
      });
      return { ...line, background: undefined, segments };
    }),
  })),
});

export const ConnectedSyncedLyrics: FC<ConnectedSyncedLyricsProps> = ({
  lyrics,
  offsetMs,
  viewportRef,
  className,
}) => {
  const { t } = useTranslation('lyrics');
  const seekSeconds = useSoundStore((state) => state.seek);
  const isPlaying = useSoundStore((state) => state.status === 'playing');
  const positionMs = usePlaybackPositionMs(seekSeconds, isPlaying);
  const seekTo = useSoundStore((state) => state.seekTo);
  const [autoScroll] = useCoreSetting<boolean>('lyrics.autoScroll');
  const themeId = useThemeStore((state) => state.activeTheme.id);
  const effectiveLyrics = useMemo(
    () =>
      themeId === APPLE_MUSIC_THEME_ID && lyrics.type === 'lineSynced'
        ? estimateWordTimings(lyrics)
        : lyrics,
    [lyrics, themeId],
  );

  return (
    <SyncedLyrics
      data-testid="lyrics-content"
      className={className}
      lyrics={effectiveLyrics}
      positionMs={positionMs - offsetMs}
      onSeek={(lineStartMs) => seekTo((lineStartMs + offsetMs) / 1000)}
      labels={{ currentLine: t('currentLine') }}
      viewportRef={viewportRef}
      autoScroll={Boolean(autoScroll)}
    />
  );
};
