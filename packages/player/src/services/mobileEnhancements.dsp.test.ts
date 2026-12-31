import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingsStore } from '../stores/settingsStore';
import {
  BIT_PERFECT_SETTING_KEY,
  disposeActiveDspGraph,
  getPreampDb,
  PREAMP_SETTING_KEY,
  REPLAY_GAIN_SETTING_KEY,
  replayGainLinearFor,
  setPreampDb,
  syncAudioElementDsp,
  useMobileEnhancementsStore,
  wasOutputClipping,
} from './mobileEnhancements';

// Minimal Web Audio stand-in that records node creation order and
// connections so the graph wiring can be asserted.
class FakeAudioParam {
  setTargetAtTime = vi.fn();
  constructor(public value: number) {}
}

class FakeNode {
  connections: FakeNode[] = [];
  connect = vi.fn((dest: FakeNode) => {
    this.connections.push(dest);
    return dest;
  });
  disconnect = vi.fn();
}

class FakeGain extends FakeNode {
  gain = new FakeAudioParam(1);
}

class FakeBiquad extends FakeNode {
  type = 'peaking';
  frequency = new FakeAudioParam(350);
  Q = new FakeAudioParam(1);
  gain = new FakeAudioParam(0);
}

class FakeDynamics extends FakeNode {
  threshold = new FakeAudioParam(-24);
  knee = new FakeAudioParam(30);
  ratio = new FakeAudioParam(12);
  attack = new FakeAudioParam(0.003);
  release = new FakeAudioParam(0.25);
}

class FakeAnalyser extends FakeNode {
  fftSize = 128;
  smoothingTimeConstant = 0.8;
  getByteTimeDomainData = vi.fn();
  getFloatTimeDomainData = vi.fn();
}

class FakeAudioContext {
  static last: FakeAudioContext | null = null;
  static instances: FakeAudioContext[] = [];

  currentTime = 0;
  state = 'running';
  destination = new FakeNode();
  sources: FakeNode[] = [];
  biquads: FakeBiquad[] = [];
  gains: FakeGain[] = [];
  dynamics: FakeDynamics[] = [];
  analysers: FakeAnalyser[] = [];

  constructor() {
    FakeAudioContext.last = this;
    FakeAudioContext.instances.push(this);
  }

  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});

  createMediaElementSource = vi.fn(() => {
    const node = new FakeNode();
    this.sources.push(node);
    return node;
  });
  createBiquadFilter = vi.fn(() => {
    const node = new FakeBiquad();
    this.biquads.push(node);
    return node;
  });
  createGain = vi.fn(() => {
    const node = new FakeGain();
    this.gains.push(node);
    return node;
  });
  createDynamicsCompressor = vi.fn(() => {
    const node = new FakeDynamics();
    this.dynamics.push(node);
    return node;
  });
  createAnalyser = vi.fn(() => {
    const node = new FakeAnalyser();
    this.analysers.push(node);
    return node;
  });
}

const originalAudioContext = window.AudioContext;

const attachAudio = (): HTMLAudioElement => {
  const audio = document.createElement('audio');
  document.body.appendChild(audio);
  return audio;
};

describe('mobileEnhancements dsp graph', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeAudioContext.last = null;
    FakeAudioContext.instances = [];
    window.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
  });

  afterEach(() => {
    disposeActiveDspGraph();
    window.AudioContext = originalAudioContext;
    document.body.innerHTML = '';
    useSettingsStore.setState({ values: {} });
    useMobileEnhancementsStore.setState({
      playbackSpeed: 1,
      bassBoostDb: 0,
      loudnessBoostDb: 0,
      eqBands: [0, 0, 0, 0, 0],
      silenceTrimEnabled: false,
    });
    vi.useRealTimers();
  });

  it('wires replay gain and preamp at the head and a limiter at the tail', () => {
    attachAudio();
    useMobileEnhancementsStore.setState({ eqBands: [1, 0, 0, 0, 0] });
    syncAudioElementDsp();

    const ctx = FakeAudioContext.last;
    expect(ctx).not.toBeNull();
    if (!ctx) {
      return;
    }

    const source = ctx.sources[0];
    const [replayGain, preampGain, loudnessGain, masterVolumeGain] = ctx.gains;
    const [bassFilter, ...eqFilters] = ctx.biquads;
    const limiter = ctx.dynamics[0];
    const analyser = ctx.analysers[0];

    expect(source?.connections).toEqual([replayGain]);
    expect(replayGain?.connections).toEqual([preampGain]);
    expect(preampGain?.connections).toEqual([bassFilter]);
    expect(eqFilters).toHaveLength(5);
    expect(eqFilters[4]?.connections).toEqual([loudnessGain]);
    expect(masterVolumeGain?.connections).toEqual([limiter]);
    expect(limiter?.connections).toEqual([analyser]);
    expect(analyser?.connections).toEqual([ctx.destination]);

    expect(limiter?.threshold.value).toBe(-1);
    expect(limiter?.knee.value).toBe(0);
    expect(limiter?.ratio.value).toBe(20);
    expect(limiter?.attack.value).toBe(0.003);
    expect(limiter?.release.value).toBe(0.25);
  });

  it('defaults preamp to 0 dB and applies the persisted value as linear gain', () => {
    attachAudio();
    useMobileEnhancementsStore.setState({ eqBands: [1, 0, 0, 0, 0] });
    syncAudioElementDsp();

    const preampGain = FakeAudioContext.last?.gains[1];
    expect(preampGain?.gain.value).toBe(1);

    useSettingsStore.setState({
      values: { [PREAMP_SETTING_KEY]: 6 },
    });
    syncAudioElementDsp();
    expect(preampGain?.gain.value).toBeCloseTo(Math.pow(10, 6 / 20), 5);
  });

  it('attaches the graph for a non-zero preamp alone', () => {
    attachAudio();
    useSettingsStore.setState({
      values: { [PREAMP_SETTING_KEY]: -6 },
    });
    syncAudioElementDsp();

    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(FakeAudioContext.last?.analysers).toHaveLength(1);
  });

  it('applies replaygain track or album mode and clamps to the known peak', () => {
    const track = {
      title: 'Gain Test',
      artists: [
        { name: 'Test', roles: [], source: { provider: 'test', id: 'a' } },
      ],
      source: { provider: 'test', id: 't' },
      replayGain: {
        trackGainDb: 12,
        trackPeak: 0.5,
        albumGainDb: -6,
        albumPeak: 1,
      },
    };
    useSettingsStore.setState({
      values: { [REPLAY_GAIN_SETTING_KEY]: 'track' },
    });
    expect(replayGainLinearFor(track)).toBeCloseTo(2, 5);

    useSettingsStore.setState({
      values: { [REPLAY_GAIN_SETTING_KEY]: 'album' },
    });
    expect(replayGainLinearFor(track)).toBeCloseTo(Math.pow(10, -6 / 20), 5);

    useSettingsStore.setState({ values: {} });
    expect(replayGainLinearFor(track)).toBe(1);
  });

  it('clamps out-of-range dsp settings before applying them', () => {
    attachAudio();
    useMobileEnhancementsStore.setState({
      bassBoostDb: 99,
      loudnessBoostDb: 99,
      eqBands: [99, -99, 0, 0, 0],
    });
    useSettingsStore.setState({
      values: { [PREAMP_SETTING_KEY]: 100 },
    });
    syncAudioElementDsp();

    const ctx = FakeAudioContext.last;
    expect(ctx).not.toBeNull();
    if (!ctx) {
      return;
    }
    const [replayGain, preampGain, loudnessGain] = ctx.gains;
    const [bassFilter, ...eqFilters] = ctx.biquads;
    const maxLinear = Math.pow(10, 12 / 20);
    expect(replayGain?.gain.value).toBe(1);
    expect(preampGain?.gain.value).toBeCloseTo(maxLinear, 5);
    expect(bassFilter?.gain.value).toBe(12);
    expect(eqFilters.map((filter) => filter.gain.value)).toEqual([
      12, -12, 0, 0, 0,
    ]);
    expect(loudnessGain?.gain.value).toBeCloseTo(maxLinear, 5);
  });

  it('clamps store setters and preamp writes to the dsp ranges', async () => {
    const store = useMobileEnhancementsStore.getState();
    store.setPlaybackSpeed(99);
    store.setBassBoostDb(99);
    store.setLoudnessBoostDb(-5);
    store.setEqBand(0, 99);
    store.setEqBand(1, -99);
    const next = useMobileEnhancementsStore.getState();
    expect(next.playbackSpeed).toBe(2);
    expect(next.bassBoostDb).toBe(12);
    expect(next.loudnessBoostDb).toBe(0);
    expect(next.eqBands).toEqual([12, -12, 0, 0, 0]);

    await setPreampDb(100);
    expect(getPreampDb()).toBe(12);
    await setPreampDb(Number.NaN);
    expect(getPreampDb()).toBe(0);
  });

  it('bypasses the limiter when bit-perfect neutralises an existing graph', () => {
    attachAudio();
    useMobileEnhancementsStore.setState({ eqBands: [1, 0, 0, 0, 0] });
    syncAudioElementDsp();

    const ctx = FakeAudioContext.last;
    expect(ctx).not.toBeNull();
    if (!ctx) {
      return;
    }
    const [, , , masterVolumeGain] = ctx.gains;
    const limiter = ctx.dynamics[0];
    const analyser = ctx.analysers[0];
    expect(masterVolumeGain).toBeDefined();
    expect(limiter).toBeDefined();
    expect(analyser).toBeDefined();
    masterVolumeGain?.disconnect.mockClear();
    masterVolumeGain?.connect.mockClear();

    useSettingsStore.setState({
      values: { [BIT_PERFECT_SETTING_KEY]: true },
    });
    syncAudioElementDsp();
    expect(masterVolumeGain?.disconnect).toHaveBeenCalledWith(limiter);
    expect(masterVolumeGain?.connect).toHaveBeenCalledWith(analyser);

    masterVolumeGain?.disconnect.mockClear();
    masterVolumeGain?.connect.mockClear();
    useSettingsStore.setState({ values: {} });
    syncAudioElementDsp();
    expect(masterVolumeGain?.disconnect).toHaveBeenCalledWith(analyser);
    expect(masterVolumeGain?.connect).toHaveBeenCalledWith(limiter);
  });

  it('does not attach a graph when no dsp effect is active', () => {
    attachAudio();
    syncAudioElementDsp();
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('caps replaygain linear gain on hostile tags even without a peak', () => {
    const track = {
      title: 'Hostile Gain',
      artists: [
        { name: 'Test', roles: [], source: { provider: 'test', id: 'a' } },
      ],
      source: { provider: 'test', id: 't' },
      replayGain: { trackGainDb: 200 },
    };
    useSettingsStore.setState({
      values: { [REPLAY_GAIN_SETTING_KEY]: 'track' },
    });
    expect(replayGainLinearFor(track)).toBe(4);
    useSettingsStore.setState({ values: {} });
  });

  it('flags full-scale output on the post-limiter tap and resets on dispose', () => {
    attachAudio();
    useMobileEnhancementsStore.setState({ eqBands: [1, 0, 0, 0, 0] });
    syncAudioElementDsp();

    const analyser = FakeAudioContext.last?.analysers[0];
    expect(analyser).toBeDefined();
    analyser?.getFloatTimeDomainData.mockImplementation((buf: Float32Array) => {
      buf[0] = 1;
    });

    expect(wasOutputClipping()).toBe(false);
    vi.advanceTimersByTime(300);
    expect(wasOutputClipping()).toBe(true);

    // Sub-full-scale samples clear the flag once the last second passes.
    analyser?.getFloatTimeDomainData.mockImplementation((buf: Float32Array) => {
      buf.fill(0.5);
    });
    vi.advanceTimersByTime(1100);
    expect(wasOutputClipping()).toBe(false);

    disposeActiveDspGraph();
    analyser?.getFloatTimeDomainData.mockImplementation((buf: Float32Array) => {
      buf[0] = 1;
    });
    vi.advanceTimersByTime(300);
    expect(wasOutputClipping()).toBe(false);
  });
});
