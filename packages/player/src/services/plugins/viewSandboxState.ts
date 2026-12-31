import type { PlaybackState } from '@nuclearplayer/plugin-sdk';

import { useSoundStore } from '../../stores/soundStore';
import {
  VIEW_SANDBOX_THEME_TOKENS,
  type ViewSandboxTheme,
} from './viewSandboxProtocol';

export const collectViewThemeTokens = (): ViewSandboxTheme => {
  if (
    typeof document === 'undefined' ||
    typeof getComputedStyle !== 'function'
  ) {
    return {};
  }
  const style = getComputedStyle(document.documentElement);
  const tokens: ViewSandboxTheme = {};
  for (const token of VIEW_SANDBOX_THEME_TOKENS) {
    const value = style.getPropertyValue(`--${token}`).trim();
    if (value) {
      tokens[token] = value;
    }
  }
  return tokens;
};

export const readViewPlaybackState = (): PlaybackState => {
  const { status, seek, duration } = useSoundStore.getState();
  return {
    status,
    seek: Number.isFinite(seek) ? seek : 0,
    duration: Number.isFinite(duration) ? duration : 0,
  };
};
