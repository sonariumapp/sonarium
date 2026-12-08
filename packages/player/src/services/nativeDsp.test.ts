import { beforeEach, describe, expect, it } from 'vitest';

import type { Track } from '@nuclearplayer/model';

import { useSettingsStore } from '../stores/settingsStore';
import { REPLAY_GAIN_SETTING_KEY } from './mobileEnhancements';
import { nativeDspWiringFor } from './nativeDsp';

const trackWith = (replayGain: Track['replayGain']): Track =>
  ({
    title: 'Native DSP Test',
    artists: [
      { name: 'Test', roles: [], source: { provider: 'test', id: 'a' } },
    ],
    source: { provider: 'test', id: 't' },
    replayGain,
  }) as Track;

const flat = {
  eqBands: [0, 0, 0, 0, 0],
  bassBoostDb: 0,
  loudnessBoostDb: 0,
};

describe('nativeDspWiringFor', () => {
  beforeEach(() => {
    useSettingsStore.setState({ values: {} });
  });

  it('leaves gain at unity and the limiter off when nothing is active', () => {
    const wiring = nativeDspWiringFor({
      track: trackWith(undefined),
      ...flat,
    });

    expect(wiring).toEqual({
      replayGainLinear: 1,
      limiterEnabled: false,
    });
  });

  it('reuses the WebView replaygain math and arms the limiter', () => {
    useSettingsStore.setState({
      values: { [REPLAY_GAIN_SETTING_KEY]: 'track' },
    });

    const wiring = nativeDspWiringFor({
      track: trackWith({ trackGainDb: 6, trackPeak: 0.5 }),
      ...flat,
    });

    expect(wiring.replayGainLinear).toBeCloseTo(Math.pow(10, 6 / 20), 5);
    expect(wiring.limiterEnabled).toBe(true);
  });

  it('uses album gain and keeps the peak clamp from the shared helper', () => {
    useSettingsStore.setState({
      values: { [REPLAY_GAIN_SETTING_KEY]: 'album' },
    });

    const wiring = nativeDspWiringFor({
      track: trackWith({
        trackGainDb: 12,
        trackPeak: 0.5,
        albumGainDb: -6,
        albumPeak: 0.5,
      }),
      ...flat,
    });

    expect(wiring.replayGainLinear).toBeCloseTo(
      Math.min(Math.pow(10, -6 / 20), 1 / 0.5),
      5,
    );
    expect(wiring.limiterEnabled).toBe(true);
  });

  it('ignores replaygain when the setting is off', () => {
    const wiring = nativeDspWiringFor({
      track: trackWith({ trackGainDb: 6, trackPeak: 1 }),
      ...flat,
    });

    expect(wiring.replayGainLinear).toBe(1);
    expect(wiring.limiterEnabled).toBe(false);
  });

  it('arms the limiter for EQ, bass or loudness boost alone', () => {
    expect(
      nativeDspWiringFor({ ...flat, eqBands: [0, 3, 0, 0, 0] }).limiterEnabled,
    ).toBe(true);
    expect(nativeDspWiringFor({ ...flat, bassBoostDb: 4 }).limiterEnabled).toBe(
      true,
    );
    expect(
      nativeDspWiringFor({ ...flat, loudnessBoostDb: 2 }).limiterEnabled,
    ).toBe(true);
  });

  it('ignores sub-threshold DSP values', () => {
    const wiring = nativeDspWiringFor({
      eqBands: [0.05, 0, 0, 0, 0],
      bassBoostDb: 0.001,
      loudnessBoostDb: 0.001,
    });

    expect(wiring.limiterEnabled).toBe(false);
  });

  it('stays neutral in bit-perfect mode', () => {
    useSettingsStore.setState({
      values: { [REPLAY_GAIN_SETTING_KEY]: 'track' },
    });

    const wiring = nativeDspWiringFor({
      track: trackWith({ trackGainDb: 6, trackPeak: 1 }),
      eqBands: [6, 4, 0, 1, 2],
      bassBoostDb: 6,
      loudnessBoostDb: 3,
      bitPerfect: true,
    });

    expect(wiring).toEqual({
      replayGainLinear: 1,
      limiterEnabled: false,
    });
  });
});
