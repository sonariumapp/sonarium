# bit-perfect USB audio

Sonarium currently detects USB DACs and reports the active route and sample
rate, but it does **not** provide bit-perfect or exclusive USB output.

## why this is still behind UAPP

On stock Android, app audio goes through the Android audio policy and mixer,
which can resample and mix streams before the USB Audio Class device receives
PCM. Selecting a USB output or setting a preferred rate does not bypass that
mixer. USB Audio Player PRO (UAPP) ships a USB host driver that opens the DAC
directly and sends PCM/DSD outside the normal Android mixer.

Reaching that level is a separate audio transport, not a DSP toggle:

- enumerate the USB Audio Class descriptors and claim the isochronous interface;
- negotiate alt settings, sample rate, bit depth and channel count;
- implement a low-latency PCM ring buffer and USB transfer scheduling;
- handle USB permissions, detach/re-attach, exclusive access and fallback;
- implement DSD/DoP only where the DAC advertises support;
- provide a user-visible fallback to Android routing when exclusive mode fails.

The current ExoPlayer/AudioTrack path remains the correct default until that
transport exists and is verified on real DACs. The UI and
`AudioDspPanel` diagnostics should keep saying “not bit-perfect” rather than
implying otherwise.

## what is implemented today

- native Media3 playback with native focus, EQ, bass, loudness, preamp,
  ReplayGain, limiter and speed/pitch;
- DSP bypass neutralises the native effects;
- USB DAC route and sample-rate diagnostics in the DSP panel;
- no exclusive output, no sample-rate forcing, no DSD/DoP.

## next steps

1. Add USB host enumeration/diagnostics without claiming bit-perfect.
2. Build a UAC1/UAC2 test harness and verify on at least two DACs.
3. Only then add an opt-in exclusive output path with an automatic Android
   fallback.
