import { RotateCcw, Sliders } from 'lucide-react';
import { useEffect, useState, type FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';

import {
  BIT_PERFECT_SETTING_KEY,
  EQ_LABELS,
  EQ_PRESETS,
  PREAMP_MAX_DB,
  PREAMP_MIN_DB,
  PREAMP_SETTING_KEY,
  REPLAY_GAIN_SETTING_KEY,
  setPreampDb,
  syncAudioElementDsp,
  useMobileEnhancementsStore,
  wasOutputClipping,
} from '../services/mobileEnhancements';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';

type AudioOutputInfo = {
  deviceName?: string;
  deviceType?: string;
  isUsbDac?: boolean;
  sampleRate?: number;
  framesPerBuffer?: number;
  supportedSampleRates?: string;
  error?: string;
};

const readAudioOutputInfo = (): AudioOutputInfo | null => {
  try {
    const raw = window.SonariumAndroid?.getAudioOutputInfo?.();
    return raw ? (JSON.parse(raw) as AudioOutputInfo) : null;
  } catch {
    return null;
  }
};

// Post-limiter clip light. Lights for a second whenever the output tap saw
// a full-scale sample; polled, so it costs nothing when the tab is closed.
const ClipLight: FC = () => {
  const { t } = useTranslation('dsp');
  const [clipping, setClipping] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => {
      setClipping(wasOutputClipping());
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  return (
    <span
      role="img"
      aria-label={t('clipLight')}
      title={t('clipLightTitle')}
      data-clipped={clipping || undefined}
      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full border-2 transition-colors ${
        clipping
          ? 'border-accent-red bg-accent-red'
          : 'border-white/30 bg-transparent'
      }`}
    />
  );
};

type AudioDspPanelProps = {
  showMobileOnlyControls?: boolean;
};

export const AudioDspPanel: FC<AudioDspPanelProps> = () => {
  const { t } = useTranslation('dsp');
  const {
    bassBoostDb,
    loudnessBoostDb,
    eqBands,
    playbackSpeed,
    preservePitch,
    setBassBoostDb,
    setLoudnessBoostDb,
    setEqBand,
    setPlaybackSpeed,
    setPreservePitch,
    applyEqPreset,
    resetDsp,
  } = useMobileEnhancementsStore();
  const storedPreampDb = useSettingsStore(
    (state) => state.values[PREAMP_SETTING_KEY],
  );
  const preampDb = typeof storedPreampDb === 'number' ? storedPreampDb : 0;
  const replayGainMode = useSettingsStore(
    (state) => state.values[REPLAY_GAIN_SETTING_KEY],
  );
  const bitPerfect = useSettingsStore(
    (state) => state.values[BIT_PERFECT_SETTING_KEY] === true,
  );
  const setValue = useSettingsStore((state) => state.setValue);
  const [outputInfo, setOutputInfo] = useState<AudioOutputInfo | null>(null);
  const currentItem = useQueueStore((state) => state.getCurrentItem());
  const stream = currentItem?.track.streamCandidates?.[0]?.stream;
  const localFile = currentItem?.track.localFile;
  const localFormat = localFile?.format === 'MPEG' ? 'MP3' : localFile?.format;
  const sourceLabel = stream
    ? [stream.codec, stream.container].filter(Boolean).join(' / ') ||
      stream.protocol
    : (localFormat ?? t('notResolved'));
  const bitrateKbps = stream?.bitrateKbps ?? localFile?.bitrateKbps;
  const gain = currentItem?.track.replayGain;
  const gainMode = typeof replayGainMode === 'string' ? replayGainMode : 'off';
  const gainDb =
    gainMode === 'album'
      ? (gain?.albumGainDb ?? gain?.trackGainDb)
      : gain?.trackGainDb;

  useEffect(() => {
    setOutputInfo(readAudioOutputInfo());
  }, []);

  return (
    <div className="space-y-4">
      {outputInfo && !outputInfo.error && (
        <div className="rounded-xl bg-black/25 p-3">
          <div className="flex items-center justify-between text-xs font-bold">
            <span>{t('output')}</span>
            <span className="font-mono text-[11px] opacity-75">
              {typeof outputInfo.sampleRate === 'number' &&
              outputInfo.sampleRate > 0
                ? `${Math.round(outputInfo.sampleRate / 1000)} kHz`
                : t('deviceRate')}
            </span>
          </div>
          <div className="mt-1 truncate text-[11px] opacity-75">
            {outputInfo.deviceName ?? t('systemOutput')}
            {outputInfo.isUsbDac ? ` (${t('usbDac')})` : ''}
          </div>
          {outputInfo.isUsbDac && (
            <p className="mt-2 text-[10px] leading-snug opacity-60">
              {t('usbDacNote')}
            </p>
          )}
        </div>
      )}

      <div className="grid gap-2.5 rounded-xl bg-black/25 p-3 text-xs">
        <label className="flex min-h-[44px] items-center justify-between gap-3 font-bold">
          <span>{t('replayGain')}</span>
          <select
            className="min-h-[44px] rounded-md border border-white/20 bg-black/30 px-2 font-mono text-[11px]"
            value={typeof replayGainMode === 'string' ? replayGainMode : 'off'}
            onChange={(e) => {
              void setValue(REPLAY_GAIN_SETTING_KEY, e.target.value);
              syncAudioElementDsp();
            }}
          >
            <option value="off">{t('replayGainOff')}</option>
            <option value="track">{t('replayGainTrack')}</option>
            <option value="album">{t('replayGainAlbum')}</option>
          </select>
        </label>
        <label className="flex min-h-[44px] items-center justify-between gap-3 font-bold">
          <span>{t('dspBypass')}</span>
          <input
            type="checkbox"
            checked={bitPerfect}
            onChange={(e) => {
              void setValue(BIT_PERFECT_SETTING_KEY, e.target.checked);
              syncAudioElementDsp();
            }}
          />
        </label>
        {bitPerfect && (
          <p className="text-[11px] leading-snug opacity-70">
            {t('dspBypassNote')}
          </p>
        )}
      </div>

      <details className="rounded-xl bg-black/25 p-3 text-xs">
        <summary className="flex min-h-[44px] cursor-pointer items-center font-bold">
          {t('diagnostics')}
        </summary>
        <dl className="mt-2 space-y-1.5 font-mono text-[11px]">
          <div className="flex justify-between gap-3">
            <dt className="opacity-60">{t('source')}</dt>
            <dd className="truncate text-right">{sourceLabel}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="opacity-60">{t('bitrate')}</dt>
            <dd>{bitrateKbps ? `${bitrateKbps} kbps` : t('unknown')}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="opacity-60">{t('output')}</dt>
            <dd className="truncate text-right">
              {outputInfo?.deviceName ?? t('system')}
              {outputInfo?.isUsbDac ? ` (${t('usbDac')})` : ''}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="opacity-60">{t('deviceRateLabel')}</dt>
            <dd>
              {outputInfo?.sampleRate
                ? `${Math.round(outputInfo.sampleRate / 1000)} kHz`
                : t('unknown')}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="opacity-60">{t('replayGain')}</dt>
            <dd>
              {gainDb != null && gainMode !== 'off'
                ? `${gainMode} ${gainDb > 0 ? '+' : ''}${gainDb.toFixed(1)} dB`
                : t('noTag')}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="opacity-60">{t('dspState')}</dt>
            <dd>{bitPerfect ? t('dspBypassed') : t('dspActive')}</dd>
          </div>
        </dl>
        <p className="mt-2 text-[10px] leading-snug opacity-60">
          {t('streamedReplayGainNote')}
        </p>
      </details>

      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-sm font-extrabold">
          <Sliders size={16} /> {t('eqAndSound')}
          <ClipLight />
        </span>
        <button
          type="button"
          className="flex min-h-[44px] items-center gap-1 rounded-md bg-black/25 px-2.5 text-xs font-bold active:scale-95"
          onClick={resetDsp}
        >
          <RotateCcw size={13} /> {t('reset')}
        </button>
      </div>

      <div className="rounded-xl bg-black/25 p-3">
        <div className="flex items-center justify-between text-xs font-bold">
          <span>{t('preamp')}</span>
          <span className="font-mono">
            {preampDb > 0 ? `+${preampDb}` : preampDb} dB
          </span>
        </div>
        <input
          type="range"
          min={PREAMP_MIN_DB}
          max={PREAMP_MAX_DB}
          step={1}
          value={preampDb}
          aria-label={t('preamp')}
          onChange={(e) => void setPreampDb(Number(e.target.value))}
          className="accent-primary mt-1 h-11 w-full"
        />
      </div>

      <div className="rounded-xl bg-black/25 p-3">
        <div className="flex items-center justify-between text-xs font-bold">
          <span>{t('playbackSpeed')}</span>
          <span className="font-mono">{playbackSpeed.toFixed(2)}x</span>
        </div>
        <input
          type="range"
          min={0.5}
          max={2}
          step={0.05}
          value={playbackSpeed}
          aria-label={t('playbackSpeed')}
          onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
          className="accent-primary mt-1 h-11 w-full"
        />
        <label className="mt-1 flex min-h-[44px] items-center justify-between gap-3 text-xs font-bold">
          <span>{t('preservePitch')}</span>
          <input
            type="checkbox"
            checked={preservePitch}
            onChange={(e) => setPreservePitch(e.target.checked)}
          />
        </label>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {Object.keys(EQ_PRESETS).map((presetName) => (
          <button
            key={presetName}
            type="button"
            className="min-h-[44px] rounded-full border border-white/20 bg-black/25 px-3 text-xs font-bold active:scale-95"
            onClick={() => applyEqPreset(presetName)}
          >
            {presetName}
          </button>
        ))}
      </div>

      <div className="rounded-xl bg-black/25 p-3">
        <div className="mb-2 text-xs font-bold">{t('equalizer')}</div>
        <div className="space-y-2">
          {EQ_LABELS.map((label, idx) => (
            <div key={label} className="flex items-center gap-2 text-xs">
              <span className="w-12 font-mono">{label}</span>
              <input
                type="range"
                min={-12}
                max={12}
                step={1}
                value={eqBands[idx]}
                onChange={(e) => setEqBand(idx, Number(e.target.value))}
                className="accent-primary flex-1"
              />
              <span className="w-10 text-right font-mono">
                {eqBands[idx] > 0 ? `+${eqBands[idx]}` : eqBands[idx]} dB
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-black/25 p-3">
          <div className="mb-1 flex justify-between text-xs font-bold">
            <span>{t('bassBoost')}</span>
            <span>+{bassBoostDb} dB</span>
          </div>
          <input
            type="range"
            min={0}
            max={12}
            step={1}
            value={bassBoostDb}
            onChange={(e) => setBassBoostDb(Number(e.target.value))}
            className="accent-primary w-full"
          />
        </div>
        <div className="rounded-xl bg-black/25 p-3">
          <div className="mb-1 flex justify-between text-xs font-bold">
            <span>{t('loudness')}</span>
            <span>+{loudnessBoostDb} dB</span>
          </div>
          <input
            type="range"
            min={0}
            max={12}
            step={1}
            value={loudnessBoostDb}
            onChange={(e) => setLoudnessBoostDb(Number(e.target.value))}
            className="accent-primary w-full"
          />
        </div>
      </div>
    </div>
  );
};
