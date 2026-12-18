# USB audio and bit-perfect output

Sonarium has an opt-in exclusive USB path for USB DACs on Android 14+.
It is still not a UAPP-style USB host driver and it does not support DSD.

## what is implemented

- `core.playback.usbExclusive` (`Exclusive USB output`, off by default) and
  `core.playback.usbPreferredDevice` are hidden core settings surfaced in the
  DSP panel when a USB DAC is connected.
- Media3/ExoPlayer remains the decoder, queue and focus owner, but its audio
  sink uses a Sonarium `AudioTrack` provider
  (`UsbExclusiveAudioController`, `SonariumAudioRenderersFactory`):
  - the `AudioTrack` is pinned to the chosen USB device with
    `AudioTrack.setPreferredDevice`;
  - on Android 14+ the decoded PCM format must match a mixer format the DAC
    advertises through `AudioManager.getSupportedMixerAttributes`;
  - Sonarium requests `AudioMixerAttributes` with
    `MIXER_BEHAVIOR_BIT_PERFECT` for that exact sample rate, PCM encoding and
    channel layout via `AudioManager.setPreferredMixerAttributes`, then
    verifies it with `getPreferredMixerAttributes`;
  - the `AudioTrack` is configured with the decoded PCM sample rate (the track
    is rejected if the created `AudioTrack` reports a different rate);
  - Sonarium DSP effects, playback speed, ReplayGain and preamp are neutralised
    while the exclusive path is active so PCM is not altered by the app.
- Device selection: the preferred `AudioDeviceInfo` id wins when it is still a
  connected USB output, otherwise the first connected USB DAC is used.
- Automatic fallback to the current Android mixer path when:
  - the opt-in is off;
  - no USB DAC is connected;
  - Android is older than 14 (there is no public bit-perfect mixer attribute
    API before API 34);
  - the DAC advertises no matching bit-perfect mixer format;
  - the device rejects the bit-perfect mixer attributes or the preferred-device
    pin;
  - the decoded stream is offloaded/tunnelled or the created `AudioTrack`
    sample rate does not match;
  - the source is `.dsf`/`.dff` (DSD is not implemented).
- USB hotplug is observed with `AudioDeviceCallback`, so unplugging the DAC
  drops back to the mixer and replugging re-evaluates the opt-in route.
- Diagnostics in the DSP panel and `getAudioOutputInfo` report the output path
  (Android mixer or exclusive USB), fallback reason, mixer state, actual
  AudioTrack format/rate, sample-rate match, routed device type and the
  explicit fact that DSD is not supported.

## what is not implemented

- **DSD / DoP**: `.dsf` and `.dff` are not decoded, packed into DoP or sent as
  native DSD. The UI and diagnostics say DSD is not supported; exclusive mode
  falls back and never claims DSD support.
- **Custom USB host driver (UAPP-style)**: Sonarium still uses Android's
  `AudioTrack`/AudioFlinger path. It does not open the USB Audio Class
  interface directly, so this is not equivalent to UAPP's userspace USB driver
  and cannot bypass a locked-down Android audio HAL on its own.
- **Android below 14**: direct `AudioTrack` device pinning exists, but there is
  no public bit-perfect mixer attribute API, so the exclusive path is disabled
  and Android's mixer remains in the path.
- **Hi-res depth guarantees**: Media3 decodes to the PCM format it passes to
  `AudioTrack` (commonly 16-bit PCM or float); the path only claims the format
  actually reported by the created `AudioTrack` and only when the DAC accepts
  that exact mixer format. It is not a 24/32-bit integer bit-perfect transport.
- **Device verification**: no DAC was attached and no hardware verification was
  run for this change. The policy and format/fallback logic have JVM unit
  tests; real DAC behavior remains to be tested on hardware.

## honest wording

- Android mixer path (default, or any fallback): **non-exclusive** and not
  bit-perfect. `core.playback.bitPerfect` is only a DSP bypass/external EQ
  toggle and does not change that by itself.
- Exclusive USB path: opt-in, device-pinned native `AudioTrack` with Android 14
  bit-perfect mixer attributes when the DAC advertises a matching format. The
  diagnostic reports whether Android accepted the request; that is not a
  laboratory bit-for-bit capture or a list of verified DACs.
