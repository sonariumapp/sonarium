import type { Track } from '@nuclearplayer/model';

import { isBitPerfectMode, replayGainLinearFor } from './mobileEnhancements';

export type NativeDspWiring = {
  replayGainLinear: number;
  limiterEnabled: boolean;
};

type NativeDspWiringInput = {
  track?: Track;
  eqBands: readonly number[];
  bassBoostDb: number;
  loudnessBoostDb: number;
  bitPerfect?: boolean;
};

// Same thresholds the WebView graph uses to decide whether DSP is active.
const EQ_ACTIVE_THRESHOLD_DB = 0.1;
const BOOST_ACTIVE_THRESHOLD_DB = 0.01;

/**
 * Native (Media3/ExoPlayer) counterpart of the Web Audio tail: ReplayGain is
 * reused from [replayGainLinearFor] (including its peak clamp), and the
 * limiter is only armed when something in the chain can push the output over
 * full scale. Bit-perfect leaves the stream untouched, exactly like the
 * WebView path.
 */
export const nativeDspWiringFor = ({
  track,
  eqBands,
  bassBoostDb,
  loudnessBoostDb,
  bitPerfect = isBitPerfectMode(),
}: NativeDspWiringInput): NativeDspWiring => {
  const replayGainLinear = bitPerfect ? 1 : replayGainLinearFor(track);
  const hasEq = eqBands.some((gain) => Math.abs(gain) > EQ_ACTIVE_THRESHOLD_DB);
  const hasBoost =
    bassBoostDb > BOOST_ACTIVE_THRESHOLD_DB ||
    loudnessBoostDb > BOOST_ACTIVE_THRESHOLD_DB;

  return {
    replayGainLinear,
    limiterEnabled:
      !bitPerfect && (hasEq || hasBoost || replayGainLinear !== 1),
  };
};
