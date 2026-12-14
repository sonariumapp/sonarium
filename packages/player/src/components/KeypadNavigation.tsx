import { FC, useEffect } from 'react';

import { playbackManager } from '../services/playback';
import { playbackSettings } from '../services/playbackSettings';
import {
  pickSpatialTarget,
  type Box,
  type FocusDirection,
} from '../services/spatialNav';
import { useQueueStore } from '../stores/queue/queueStore';
import { isAndroidRuntime } from '../utils/runtime';

// hardware keypad support, requested by @jecka22lr
// Android phones with a physical keypad (D-pad, Cat S22, Unihertz, QWERTY)
// send real keydown events, so focus movement and transport keys can be
// handled here instead of relying on touch-only navigation.

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const TEXT_ENTRY_SELECTOR = 'input, textarea, select, [contenteditable="true"]';

const VOLUME_STEP = 0.05;

const isVisible = (element: HTMLElement): boolean => {
  if (element.closest('[aria-hidden="true"]')) {
    return false;
  }
  const checkVisibility = (
    element as HTMLElement & { checkVisibility?: () => boolean }
  ).checkVisibility;
  if (typeof checkVisibility === 'function') {
    if (!checkVisibility.call(element)) {
      return false;
    }
  } else {
    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
  }
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
};

const getFocusableCandidates = (): Array<{
  item: HTMLElement;
  box: Box;
}> => {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const candidates: Array<{ item: HTMLElement; box: Box }> = [];
  // Keep arrows inside an open dialog/sheet instead of jumping behind it.
  const scope =
    document.querySelector<HTMLElement>('[role="dialog"]') ?? document;
  scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR).forEach((element) => {
    if (!isVisible(element)) {
      return;
    }
    const rect = element.getBoundingClientRect();
    // Ignore content scrolled off-screen so arrows stay on the current view.
    if (
      rect.bottom <= 0 ||
      rect.right <= 0 ||
      rect.top >= viewportHeight ||
      rect.left >= viewportWidth
    ) {
      return;
    }
    candidates.push({ item: element, box: rect });
  });
  return candidates;
};

const focusSpatial = (direction: FocusDirection): boolean => {
  const active = document.activeElement;
  const activeBox =
    active instanceof HTMLElement &&
    active !== document.body &&
    active !== document.documentElement
      ? active.getBoundingClientRect()
      : null;
  const target = pickSpatialTarget(
    activeBox,
    getFocusableCandidates(),
    direction,
  );
  if (!target || target === active) {
    return false;
  }
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return document.activeElement === target;
};

const handleMediaKey = (key: string): boolean => {
  switch (key) {
    case 'MediaPlayPause':
    case 'Play':
    case 'Pause':
      playbackManager.toggle();
      return true;
    case 'MediaTrackNext':
      useQueueStore.getState().goToNext();
      return true;
    case 'MediaTrackPrevious':
      useQueueStore.getState().goToPrevious();
      return true;
    case 'AudioVolumeUp':
      void playbackSettings.setVolume(
        Math.min(1, playbackSettings.volume + VOLUME_STEP),
      );
      return true;
    case 'AudioVolumeDown':
      void playbackSettings.setVolume(
        Math.max(0, playbackSettings.volume - VOLUME_STEP),
      );
      return true;
    case 'AudioVolumeMute':
      void playbackSettings.setMuted(!playbackSettings.muted);
      return true;
    default:
      return false;
  }
};

export const KeypadNavigation: FC = () => {
  const enabled = isAndroidRuntime();

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest(TEXT_ENTRY_SELECTOR)
      ) {
        return;
      }

      if (handleMediaKey(event.key)) {
        event.preventDefault();
        return;
      }

      const arrowDirections: Record<string, FocusDirection> = {
        ArrowUp: 'up',
        ArrowDown: 'down',
        ArrowLeft: 'left',
        ArrowRight: 'right',
      };
      const direction = arrowDirections[event.key];
      if (direction) {
        if (focusSpatial(direction)) {
          event.preventDefault();
        }
        return;
      }

      if (event.key === 'Escape' || event.key === 'Backspace') {
        const back = (window as unknown as { __NUCLEAR_BACK__?: () => boolean })
          .__NUCLEAR_BACK__;
        if (back?.()) {
          event.preventDefault();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [enabled]);

  return null;
};
