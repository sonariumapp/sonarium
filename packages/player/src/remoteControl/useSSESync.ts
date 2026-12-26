import type { Queue } from '@nuclearplayer/model';

import { useRemoteStore } from './remoteStore';
import type { PlaybackState, SettingsState } from './remoteStore';
import { EventSourceEvent, useEventSourceListener } from './useEventSource';

const parseEvent = <T>(event: EventSourceEvent): T | undefined => {
  try {
    return JSON.parse(event.data) as T;
  } catch {
    return undefined;
  }
};

export const useSSESync = (source: EventSource | null) => {
  useEventSourceListener(source, ['queue'], (event: EventSourceEvent) => {
    const value = parseEvent<Queue>(event);
    if (value !== undefined) {
      useRemoteStore.getState().setQueue(value);
    }
  });

  useEventSourceListener(source, ['playback'], (event: EventSourceEvent) => {
    const value = parseEvent<PlaybackState>(event);
    if (value !== undefined) {
      useRemoteStore.getState().setPlayback(value);
    }
  });

  useEventSourceListener(source, ['settings'], (event: EventSourceEvent) => {
    const value = parseEvent<SettingsState>(event);
    if (value !== undefined) {
      useRemoteStore.getState().setSettings(value);
    }
  });
};
