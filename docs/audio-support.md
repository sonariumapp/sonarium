# audio support

what sonarium actually supports on android today, with honest limits. this is
a support matrix, not a roadmap. current published release is 1.0.9; 1.0.10 is
work in progress on dev.

status meanings:

- **working**: the path exists and is the default/primary path, with unit or
  integration tests in the repo for the core behavior.
- **partial**: the path exists, but it depends on tags, a device, a route, or
  it has no end-to-end hardware test.
- **not supported**: no code path exists.

## summary

| area | status | what works today |
| --- | --- | --- |
| replaygain | partial | tag reading for local files and finished downloads, track/album gain, peak clamp; applied on the native Media3 path and the webview fallback |
| dsp | partial | preamp, five-band eq, bass, loudness, limiter, speed/pitch and clip light; native Media3 default and webview fallback; crossfade stays in the webview path |
| usb dac | partial | detection, opt-in Android 14+ exclusive AudioTrack with BIT_PERFECT mixer attributes where the DAC advertises a matching format, automatic mixer fallback; no DSD, no DAC hardware verification |
| media3 / exoplayer | working | the default Android audio engine, built in with no playback toggle, with a gapless queue window, native DSP/focus and Android Auto/car MediaLibraryService |
| bluetooth / headset controls | partial | notification, lock-screen, headset and Android Auto transport reach the native player or webview fallback; A2DP/SCO/LE Audio/hearing aid routes are detected and reported with device-supported sample rates; no hardware matrix yet |
| dsd | not supported | no dsd, dsf or dff decode path |

## replaygain

### modes

`core.playback.replayGain` is an enum with `off`, `track` and `album`, default
`off`. the dsp panel exposes the same three values.

the gain math in `replayGainLinearFor`:

- album mode uses `albumGainDb`, falling back to `trackGainDb`.
- track mode uses `trackGainDb`.
- no tag, no finite gain, or mode `off` returns linear gain 1.
- gain is converted with `10^(dB/20)`.
- linear gain is capped at `4` (+12 dB), matching the native Media3 gain cap,
  so a broken tag cannot request an absurd level.
- if a positive peak is known, the result is clamped to
  `min(linear, 1 / peak)` (after the 4x cap). a zero or missing peak skips the
  peak clamp but not the 4x cap.

### where tags come from

| source | how tags are read | status |
| --- | --- | --- |
| local file import | `parseBlob(file)` at import time, then `track.replayGain` is stored on the queue item | working code path, no fixture test |
| finished download | `readReplayGain(filePath)` once after the download completes, then merged into `downloads.json` and the downloaded track | working code path, depends on tags |
| streamed track | only if the provider or plugin puts `replayGain` on the `Track`; the app does not fetch gain tags for a stream | partial |

the file picker accepts `audio/*,.mp3,.flac,.m4a,.wav,.ogg`. the parser reads
`replaygain_track_gain`, `replaygain_album_gain`, `replaygain_track_peak` and
`replaygain_album_peak`. files larger than 16 MiB are skipped to avoid loading
a whole track into memory.

when a downloaded track plays, its stored gain is merged into the track only if
the track does not already carry gain.

### formats

the tag parser is `music-metadata`; the app does not branch on containers, so
support follows the parser. the documented set is mp3, flac, ogg, opus and mp4.

| format | local import | finished download | honest note |
| --- | --- | --- | --- |
| mp3 | yes | no | the download pipeline produces only m4a or webm |
| flac | yes | no | same |
| ogg vorbis | yes | no | same |
| opus | yes | yes, when the webm/opus file carries tags | the download pipeline keeps webm as webm |
| mp4 / m4a | yes | yes, when the m4a file carries tags | m4a is the default download container |

### limits

- replaygain is applied in the native Media3 chain on the default path and in
  the web audio graph on the fallback path. dsp bypass neutralises it.
- no replaygain tag is fetched from a stream url. if the provider does not put
  the values on the track object, streamed playback has no gain.
- if a downloaded file has no gain tags, nothing is stored. this is the normal
  case for many provider downloads.

## dsp

### chain

the webview fallback graph is created lazily, only when at least one effect is
active and dsp bypass is off. the signal order is:

```
media element source
  -> replay gain
  -> preamp
  -> bass low shelf (85 Hz)
  -> five-band eq (60, 230, 910, 3600, 14000 Hz)
  -> loudness gain
  -> master volume gain
  -> limiter
  -> analyser
  -> destination
```

the eq uses a low shelf at 60 Hz, peaking filters in the middle and a high
shelf at 14 kHz, all with `Q = 1.0`.

on the native Media3 path, preamp, speed/pitch, five-band eq, bass, loudness,
replaygain and limiter are applied natively and non-finite gain values are
rejected. the native eq maps onto the device Equalizer bands where available.
crossfade and silence trim remain webview-path effects.

### controls

- preamp: `-12` to `+12` dB, stored under `core.dsp.preampDb`.
- five-band eq: `-12` to `+12` dB per band.
- bass boost: `0` to `12` dB, low shelf at 85 Hz.
- loudness: `0` to `12` dB, converted from dB to linear gain.
- presets: flat, bass boost, vocal, acoustic, rock, electronic.

### limiter and clip light

the limiter is a `DynamicsCompressorNode` at the tail in the webview graph:

- threshold `-1` dBFS
- knee `0`
- ratio `20`
- attack `0.003` s
- release `0.25` s

the analyser taps the post-limiter signal and the clip light latches when a
sample is at or above `0.995`. the native limiter also applies on the default
path.

### android volume handling

on android, `HTMLAudioElement.volume` already scales output before web audio.
the graph forces `masterVolumeGain` to 1 on android so volume is not applied
twice and squared.

### bit-perfect / external eq mode

the setting is `core.playback.bitPerfect`, default `false`; the ui labels it
`DSP bypass / external EQ`.

what it does:

- bypasses sonarium's dsp chain.
- resets playback rate to 1.
- neutralises an already-built webview graph and routes the master gain around
  its limiter, instead of disconnecting the element source, and neutralises
  the native Media3 dsp chain too.

what it does **not** do:

- it does not guarantee bit-perfect output by itself.
- it does not switch the output sample rate or bit depth.
- it does not bypass the webview decoder or the android mixer on the mixer
  path. exclusive USB output is the separate opt-in path that requests
  bit-perfect mixer attributes on Android 14+.

treat the toggle as a dsp bypass, not a bit-perfect claim.

## usb dac

### detection

`getAudioOutputInfo` in the android bridge reads output devices from
`AudioManager.getDevices(GET_DEVICES_OUTPUTS)`. it picks the first usb device
or usb headset if one is present, otherwise the first device in the output
list. `isUsbDac` is true when any usb output is present.

returned fields:

| field | meaning |
| --- | --- |
| `deviceName` | product name of the selected output, or `System output` |
| `deviceType` | `usb`, `bluetooth`, `wired`, `speaker` or `system` |
| `isUsbDac` | any usb output present |
| `sampleRate` | `PROPERTY_OUTPUT_SAMPLE_RATE` for the system output, or 0 |
| `framesPerBuffer` | `PROPERTY_OUTPUT_FRAMES_PER_BUFFER`, or 0 |
| `supportedSampleRates` | comma-joined `sampleRates` of the selected device |

### exclusive usb output (opt-in, Android 14+)

`core.playback.usbExclusive` (default off, surfaced in the DSP panel when a USB
DAC is present) and `core.playback.usbPreferredDevice` configure
`UsbExclusiveAudioController`. Media3 still decodes the track, and its
`DefaultAudioSink` uses a custom `AudioTrack` provider
(`SonariumAudioRenderersFactory`):

- the `AudioTrack` is pinned with `setPreferredDevice` to the selected USB
  output (preferred id if still connected, else the first USB output);
- on API 34+, the controller looks for a supported mixer format matching the
  decoded sample rate, PCM encoding and channel layout, calls
  `AudioManager.setPreferredMixerAttributes` with
  `MIXER_BEHAVIOR_BIT_PERFECT`, and verifies it with
  `getPreferredMixerAttributes`;
- the created `AudioTrack` must report the same sample rate, and its state is
  checked before it is accepted;
- while the exclusive path is active, Sonarium's native DSP effects,
  ReplayGain, preamp and speed changes are neutralised;
- any unsupported case (no USB DAC, API < 34, DAC without a matching mixer
  format, rejected mixer attributes or device pin, mismatch, offload/tunnel,
  DSD source) falls back to Media3's default `AudioTrack` / Android mixer path
  and reports a fallback reason in diagnostics;
- `AudioDeviceCallback` re-evaluates the route on USB hotplug;
- `.dsf`/`.dff` DSD and DoP are not implemented. `dsdSupported` is always
  `false` and the UI/diagnostics state that DSD is not supported.

No DAC hardware was attached for verification; this is code plus JVM policy
tests only. It is not a custom UAPP-style USB host driver. see
[bit-perfect-usb.md](bit-perfect-usb.md).

### bluetooth and LDAC diagnostics

`AudioOutputDiagnostics.describe` prefers the active AudioTrack's routed device
and reports Bluetooth A2DP/SCO/LE Audio profile plus the device-supported sample
rates (for example 96 kHz on an LDAC-capable headset). the Bluetooth codec is
negotiated by Android; Sonarium does not force LDAC mode, does not claim
bit-perfect Bluetooth output, and uses the Android mixer path. the noisy-route
check also uses the routed AudioTrack so a connected-but-inactive Bluetooth
device does not mask a move back to the speaker.

1.0.9 also disables system audio effects on remote routes (Bluetooth, LE,
HDMI) to avoid earbud interference. neutral DSP never creates or rebinds
effects, and route changes release stale effects.

### limits

- `sampleRate` is the system output property, not necessarily the active
  stream rate. exclusive diagnostics report the actual `AudioTrack` rate and
  whether it matched the requested decoded rate.
- `supportedSampleRates` is the device's declared list. the exclusive path only
  uses the decoded PCM rate, not arbitrary rate switching beyond that.
- Bluetooth codec and LDAC mode remain owned by Android/Bluetooth settings;
  Sonarium reports supported rates, not the negotiated codec bitrate.
- the exclusive path still goes through Android `AudioTrack`/AudioFlinger. It
  relies on Android 14's public bit-perfect mixer attributes and cannot
  bypass an OS/HAL that ignores them.
- no DSD/DoP, no native DSD output, no custom USB Audio Class host driver.
- DSD/DAC behavior on hardware remains unverified.

## media3 / exoplayer

current role:

- `SonariumMediaService` is a Media3 `MediaLibraryService` with a custom
  notification provider and a `MediaLibrarySession`; the same service owns the
  notification, lock screen, widget, Bluetooth/headset transport and Android
  Auto/car browse tree.
- the native Media3/ExoPlayer path is the default and built in:
  `core.playback.nativeAudio` defaults on, is hidden, and has no user-facing
  playback toggle. the service plays the resolved url and a native queue window
  (current plus up to two resolved lookahead items) for gapless advance, with
  native audio focus and native DSP. the webview keeps the queue and ui.
- an inner mirror player exposes session state when the webview owns audio or
  during transitions; in native mode ExoPlayer transport state and position
  are authoritative and JS `isPlaying` claims are ignored.
- if native playback is unavailable or the hidden setting is off, the webview
  `<audio>` path remains a fallback with its web audio DSP.
- Android Auto/car uses the same service session to browse/search the pushed
  queue and library snapshot and hands playback back to the webview queue when
  attached. no physical head-unit test has been run yet; see
  [android-auto.md](android-auto.md).

support implication: replaygain and dsp apply on both the native path and the
fallback, but crossfade and silence trim are webview-only.

## bluetooth and headset controls

### notification actions

the notification has previous, play/pause and next actions backed by Media3
media session commands. media buttons are handled on all start paths, media
session release order is ordered, available commands and next/previous flags
stay accurate, and the foreground notification is kept alive while paused for
audio focus.

### what reaches the player

- next/previous are intercepted in the session callback and dispatched to the
  js queue when the webview owns order, or advance the native queue in headless
  Android Auto mode.
- play/pause/seek go to native ExoPlayer in native mode, or dispatch to js on
  the fallback path.
- `MainActivity` forwards hardware key events and media keys to the WebView or
  native transport bridge; PonyDroidOS keypad handling lives in the same path.
- hardware media keys arrive as media session commands for Bluetooth AVRCP and
  as keydown events for hardware keypads/keyboards.

### audio focus and noisy routes

- the native service owns audio focus manually: `ExoPlayer` is built with
  `handleAudioFocus=false` and the service requests `AUDIOFOCUS_GAIN` with
  delayed focus gain and `setWillPauseWhenDucked(false)`.
- calls, videos and other apps pause playback. transient and can-duck loss
  pause with call/SCO-aware resume polling that waits out calls and backs off on
  refused requests; stale focus callbacks are ignored; permanent focus loss
  does not auto-resume; focus is released on pause/stop/teardown.
- the service registers a manual `ACTION_AUDIO_BECOMING_NOISY` receiver and an
  `AudioDeviceCallback`. a shared route policy keeps playing on remote routes
  (A2DP, SCO, LE Audio, hearing aids, USB, HDMI) and pauses for local speakers
  and unplugged wired headphones. `ExoPlayer` uses
  `handleAudioBecomingNoisy(false)` so the service is the single owner.
- focus and noisy-route behavior has automated policy tests and some device
  coverage, but the Bluetooth/call/hardware matrix remains open.

## dsd

not supported.

there is no dsd, dsf or dff handling in the player source, no dsd decoder
dependency in the android build, and no dsd extension in the media3 dependency
list. exclusive USB mode falls back and never claims DSD support.

do not list dsd, dsf or dff as supported in store copy, settings or release
notes.

## sources and ceilings

| source | codec / bitrate | lossless | notes |
| --- | --- | --- | --- |
| monochrome | flac 16/24-bit, reported up to 96 khz | yes | built-in provider; depth and rate come from the picker response, no separate header probe |
| local files | flac, wav, alac, mp3, aac, ogg | yes for flac/wav/alac | replaygain tags read at import |
| subsonic / navidrome | whatever the server serves, often flac | yes | plugin from the registry; depends on the server |
| archive.org | flac or the uploaded format | yes when flac | community plugin; flac preferred |
| youtube | opus ~160 kbps, aac fallback | no | android newpipe path prefers opus; innertube/piped fallback |
| soundcloud | aac 128/256 kbps | no | source quality varies per upload |
| bandcamp | mp3 128 / v0 | no | streaming is lossy |
| deezer (curated plugin) | metadata only | n/a | no stream provider in the curated plugin |
| khinsider | mp3/flac downloads | sometimes | download path, not a live stream |

the honest summary:

- lossless playback can be local files, a subsonic/navidrome server, or a
  downloaded lossless file. monochrome streams lossless flac up to 24-bit/96
  khz as reported by the provider. other streaming plugins are lossy.
- the default Android output is the non-exclusive mixer, with no sample-rate
  guarantee and no bit-perfect claim. Bluetooth is never claimed bit-perfect
  and LDAC/codec mode stays owned by Android.
- the opt-in Android 14+ exclusive USB path requests bit-perfect mixer
  attributes when the DAC supports the decoded format and reports fallback
  reasons otherwise. DSD/DSF/DFF is not supported and no DAC hardware run is
  recorded.

## test coverage and limits

- automated tests cover the webview DSP graph/replaygain math, platform route,
  focus and USB exclusive policy helpers, native queue/lookahead and session
  behavior, plugin permissions/isolation, backup/snapshot helpers, and MIUI
  vendor/permission helpers. running the full suites is a release gate, not a
  claim on this page.
- no full Android instrumentation suite exists for service, notification,
  media session, USB DAC or Android Auto head-unit behavior.
- hardware-only items still open: Bluetooth/call matrix (A2DP/LDAC/AVRCP/LE/
  hearing aid/car head unit, calls, duck/pause/resume, noisy route, earbud
  interference confirmation), Android Auto/car head unit, PonyDroidOS/KYF42,
  S26 device pass, Android 8.1/9 hardware/emulator, USB DAC exclusive/
  bit-perfect/DSD, release-build performance/PSS on Nord and S26, and low-end/
  armv7 hardware checks.
- `music-metadata` replaygain tag coverage in every container variant on
  android is not fixture-tested, and many provider downloads carry no gain
  tags.

## audio integrity audit

sonarium's own audio paths do not add dither, noise, random per-sample
processing or audio-context fingerprint jitter:

- no player code creates `AudioBuffer`s or mutates PCM through
  `getChannelData`, `copyFromChannel` or `copyToChannel`;
- the webview dsp graph uses only deterministic `GainNode`, `BiquadFilterNode`,
  `DynamicsCompressorNode` and `AnalyserNode` nodes. the analyser only reads
  time-domain data for the clip light and silence trimmer, it never writes
  samples back;
- dsp values are finite-checked and clamped to their documented ranges before
  they reach a node or the native bridge, and neutral dsp does not create or
  bind android audio effects;
- local and proxied streams are copied byte-for-byte by the loopback stream
  server (range handling only, no transcoding, resampling, gain or noise);
- `Math.random` appears only in shuffle, dashboard shuffle, retry backoff and
  sandbox frame ids, never in the audio path.

### browser-engine audio jitter is external

helium is a linux desktop browser only; there is no helium build for android.
its "Helium Noise" audio-context protection patches the browser engine itself:
rendered audio data is multiplied by a small per-sample jitter (about
+/-0.01%), which can turn into audible hiss on the Web Audio path compared
with browsers that do not patch audio output. that jitter comes from the
browser, not from sonarium, and sonarium does not change browser or webview
flags.

if you run a web page in helium on linux and hear that hiss, the workaround is
to disable helium's audio-context jitter flag in `helium://flags`:
`#fingerprinting-audio-context-jitter` on older helium builds, or
`#helium-noise-audio` (`Jitter audio context data`) on builds with the newer
Helium Noise flags.

on android, sonarium plays through native Media3 or the system android
webview, not a third-party browser, so helium's jitter does not apply. the
closest android choices are brave for android and cromite; brave's default
farbling is a constant per-session scalar for script readbacks, not per-sample
noise, and does not add hiss. the linux desktop build uses WebKitGTK.
