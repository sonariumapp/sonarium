import { describe, expect, it } from 'vitest';

import { i18n } from '@nuclearplayer/i18n';
import type { TFunction } from '@nuclearplayer/i18n';

import { formatPlaybackError } from './playbackErrors';

const streamingT = ((key: string, options?: Record<string, unknown>) =>
  i18n.t(`streaming:${key}`, options)) as unknown as TFunction;

describe('formatPlaybackError', () => {
  it('translates namespaced streaming error keys', () => {
    expect(
      formatPlaybackError('streaming:errors.noCandidatesFound', streamingT),
    ).toBe('Failed to find stream candidates');
    expect(
      formatPlaybackError('streaming:errors.streamRecoveryFailed', streamingT),
    ).toBe('The stream became unavailable and could not be restored');
  });

  it('leaves already-localized and raw audio error messages untouched', () => {
    expect(
      formatPlaybackError(
        'Could not load the audio stream: network error',
        streamingT,
      ),
    ).toBe('Could not load the audio stream: network error');
    expect(formatPlaybackError('Decode error: 403', streamingT)).toBe(
      'Decode error: 403',
    );
  });

  it('returns undefined for missing or blank errors and keeps unknown keys visible', () => {
    expect(formatPlaybackError(undefined, streamingT)).toBeUndefined();
    expect(formatPlaybackError('   ', streamingT)).toBeUndefined();
    expect(formatPlaybackError('streaming:', streamingT)).toBe('streaming:');
    expect(
      formatPlaybackError('streaming:errors.notARealKey', streamingT),
    ).toBe('streaming:errors.notARealKey');
  });
});
