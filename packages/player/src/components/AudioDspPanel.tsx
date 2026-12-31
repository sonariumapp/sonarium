import { RotateCcw, Sliders } from 'lucide-react';
import { useCallback, useEffect, useState, type FC } from 'react';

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
import {
  parseAudioOutputInfo,
  parseUsbAudioDevices,
  USB_EXCLUSIVE_SETTING_KEY,
  USB_PREFERRED_DEVICE_SETTING_KEY,
  usbExclusiveAvailability,
  usbFallbackReasonKey,
  type AudioOutputInfo,
  type UsbAudioDevice,
} from '../services/usbExclusive';
import { useQueueStore } from '../stores/queue/queueStore';
import { useSettingsStore } from '../stores/settingsStore';

const readAudioOutputInfo = (): AudioOutputInfo | null => {
  try {
    return parseAudioOutputInfo(window.SonariumAndroid?.getAudioOutputInfo?.());
  } catch {
    return null;
  }
};

const readUsbAudioDevices = (): UsbAudioDevice[] => {
  try {
    return parseUsbAudioDevices(window.SonariumAndroid?.getUsbAudioDevices?.());
  } catch {
    return [];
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
  const usbExclusive = useSettingsStore(
    (state) => state.values[USB_EXCLUSIVE_SETTING_KEY] === true,
  );
  const usbPreferredDevice = useSettingsStore((state) => {
    const value = state.values[USB_PREFERRED_DEVICE_SETTING_KEY];
    return typeof value === 'string' ? value : '';
  });
  const setValue = useSettingsStore((state) => state.setValue);
  const [outputInfo, setOutputInfo] = useState<AudioOutputInfo | null>(null);
  const [usbDevices, setUsbDevices] = useState<UsbAudioDevice[]>([]);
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

  const refreshOutputInfo = useCallback(() => {
    setOutputInfo(readAudioOutputInfo());
    setUsbDevices(readUsbAudioDevices());
  }, []);

  useEffect(() => {
    refreshOutputInfo();
    // The service applies the route/mixer change on the main thread; a short
    // delayed read picks up the resulting diagnostics without tight polling.
    const timer = window.setTimeout(refreshOutputInfo, 400);
    const routeWatcher = window.setInterval(refreshOutputInfo, 2_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(routeWatcher);
    };
  }, [refreshOutputInfo, usbExclusive, usbPreferredDevice]);

  const availability = usbExclusiveAvailability(outputInfo);
  const outputLabel = outputInfo?.isBluetoothOutput
    ? t('bluetooth')
    : outputInfo?.isUsbDac
      ? t('usbDac')
      : null;
  const bluetoothMaxRate =
    typeof outputInfo?.bluetoothMaxSampleRate === 'number' &&
    outputInfo.bluetoothMaxSampleRate > 0
      ? `${Math.round(outputInfo.bluetoothMaxSampleRate / 1000)} kHz`
      : t('unknown');
  const exclusiveActive =
    outputInfo?.exclusiveActive === true &&
    outputInfo?.bitPerfectMixer === true;
  const exclusiveFallbackReason = outputInfo?.exclusiveFallbackReason;
  const showExclusiveFallback =
    outputInfo?.exclusiveRequested === true &&
    exclusiveFallbackReason !== undefined &&
    exclusiveFallbackReason !== 'none' &&
    exclusiveFallbackReason !== 'disabled';
  const toggleDisabled = !usbExclusive && !availability.available;
  const dspBypassed = bitPerfect || outputInfo?.exclusiveDspBypassed === true;

  return (
    <div className="space-y-4">
      {outputInfo && !outputInfo.error && (
        <div className="rounded-xl bg-black/25 p-3">
          <div className="flex items-center justify-between text-xs font-bold">
            <span>{t('output')}</span>
            <span className="font-mono text-[11px] opacity-85">
              {typeof outputInfo.sampleRate === 'number' &&
              outputInfo.sampleRate > 0
                ? `${Math.round(outputInfo.sampleRate / 1000)} kHz`
                : t('deviceRate')}
            </span>
          </div>
          <div className="mt-1 truncate text-[11px] opacity-85">
            {outputInfo.deviceName ?? t('systemOutput')}
            {outputLabel ? ` (${outputLabel})` : ''}
          </div>
          {(outputInfo.isUsbDac || usbExclusive || usbDevices.length > 0) && (
            <div className="mt-2 space-y-1.5 border-t border-white/10 pt-2">
              <label className="flex min-h-[44px] items-center justify-between gap-3 text-[11px] font-bold">
                <span>{t('usbExclusive')}</span>
                <input
                  type="checkbox"
                  checked={usbExclusive}
                  disabled={toggleDisabled}
                  onChange={(e) =>
                    void setValue(USB_EXCLUSIVE_SETTING_KEY, e.target.checked)
                  }
                />
              </label>
              {toggleDisabled && (
                <p className="text-[11px] leading-snug opacity-85">
                  {t(`usbUnavailable.${availability.reason}`)}
                </p>
              )}
              {usbDevices.length > 0 && (
                <label className="flex min-h-[44px] items-center justify-between gap-3 text-[11px] font-bold">
                  <span>{t('usbDevice')}</span>
                  <select
                    className="min-h-[44px] max-w-[60%] rounded-md border border-white/20 bg-black/30 px-2 font-mono text-[11px]"
                    value={
                      usbDevices.some(
                        (device) => String(device.id) === usbPreferredDevice,
                      )
                        ? usbPreferredDevice
                        : ''
                    }
                    onChange={(e) =>
                      void setValue(
                        USB_PREFERRED_DEVICE_SETTING_KEY,
                        e.target.value,
                      )
                    }
                  >
                    <option value="">{t('usbDeviceAuto')}</option>
                    {usbDevices.map((device) => (
                      <option key={device.id} value={String(device.id)}>
                        {device.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <p className="text-[11px] leading-snug opacity-85">
                {t('usbExclusiveNote')}
              </p>
            </div>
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
          <p className="text-[11px] leading-snug opacity-85">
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
            <dt className="opacity-85">{t('source')}</dt>
            <dd className="truncate text-end">{sourceLabel}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="opacity-85">{t('bitrate')}</dt>
            <dd>{bitrateKbps ? `${bitrateKbps} kbps` : t('unknown')}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="opacity-85">{t('output')}</dt>
            <dd className="truncate text-end">
              {outputInfo?.deviceName ?? t('system')}
              {outputLabel ? ` (${outputLabel})` : ''}
            </dd>
          </div>
          {outputInfo?.isBluetoothOutput && (
            <>
              <div className="flex justify-between gap-3">
                <dt className="opacity-85">{t('bluetoothProfile')}</dt>
                <dd className="text-end">
                  {outputInfo.bluetoothProfile || t('unknown')}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="opacity-85">{t('bluetoothMaxRate')}</dt>
                <dd className="text-end">{bluetoothMaxRate}</dd>
              </div>
            </>
          )}
          <div className="flex justify-between gap-3">
            <dt className="opacity-85">{t('deviceRateLabel')}</dt>
            <dd>
              {outputInfo?.sampleRate
                ? `${Math.round(outputInfo.sampleRate / 1000)} kHz`
                : t('unknown')}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="opacity-85">{t('outputPath')}</dt>
            <dd className="text-end">
              {exclusiveActive
                ? t('outputPathExclusive')
                : outputInfo?.isBluetoothOutput
                  ? t('outputPathBluetooth')
                  : t('outputPathMixer')}
            </dd>
          </div>
          {outputInfo?.exclusiveRequested && (
            <div className="flex justify-between gap-3">
              <dt className="opacity-85">{t('bitPerfectMixer')}</dt>
              <dd className="text-end">
                {exclusiveActive
                  ? t('bitPerfectMixerActive')
                  : t('bitPerfectMixerFallback')}
              </dd>
            </div>
          )}
          {exclusiveActive && (
            <div className="flex justify-between gap-3">
              <dt className="opacity-85">{t('exclusiveFormat')}</dt>
              <dd className="text-end">
                {[
                  outputInfo?.exclusiveSampleRate
                    ? `${Math.round(outputInfo.exclusiveSampleRate / 1000)} kHz`
                    : null,
                  outputInfo?.exclusiveEncoding || null,
                  outputInfo?.exclusiveChannels
                    ? `${outputInfo.exclusiveChannels} ch`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' / ') || t('unknown')}
                {outputInfo?.exclusiveSampleRateMatched === false
                  ? ` (${t('sampleRateNotMatched')})`
                  : ''}
              </dd>
            </div>
          )}
          {showExclusiveFallback && (
            <div className="flex justify-between gap-3">
              <dt className="opacity-85">{t('usbFallback')}</dt>
              <dd className="text-end">
                {t(
                  `usbFallbackReasons.${usbFallbackReasonKey(exclusiveFallbackReason)}`,
                )}
              </dd>
            </div>
          )}
          <div className="flex justify-between gap-3">
            <dt className="opacity-85">{t('dsdSupport')}</dt>
            <dd className="text-end">{t('dsdUnsupported')}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="opacity-85">{t('replayGain')}</dt>
            <dd>
              {gainDb != null && gainMode !== 'off'
                ? `${gainMode} ${gainDb > 0 ? '+' : ''}${gainDb.toFixed(1)} dB`
                : t('noTag')}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="opacity-85">{t('dspState')}</dt>
            <dd>{dspBypassed ? t('dspBypassed') : t('dspActive')}</dd>
          </div>
        </dl>
        {outputInfo?.isBluetoothOutput && (
          <p className="mt-2 text-[11px] leading-snug opacity-85">
            {t('bluetoothNote')}
          </p>
        )}
        <p className="mt-2 text-[11px] leading-snug opacity-85">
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
                aria-label={label}
                onChange={(e) => setEqBand(idx, Number(e.target.value))}
                className="accent-primary flex-1"
              />
              <span className="w-10 text-end font-mono">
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
            aria-label={t('bassBoost')}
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
            aria-label={t('loudness')}
            onChange={(e) => setLoudnessBoostDb(Number(e.target.value))}
            className="accent-primary w-full"
          />
        </div>
      </div>
    </div>
  );
};
