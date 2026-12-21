# audio support

what sonarium actually supports on android today, with code evidence and honest
limits. this is a support matrix, not a roadmap.

baseline: `packages/player` at 1.0.5-dev. line numbers refer to the current tree.

status meanings:

- **working**: the path exists and is covered by automated tests for the claim
  being made.
- **partial**: the path exists, but it depends on tags, a device, a route, or it
  has no end-to-end test.
- **not supported**: no code path exists.

## summary

| area | status | what works today |
| --- | --- | --- |
| replaygain | partial | tag reading for local files and finished downloads, track/album gain, peak clamp, applied through web audio |
| dsp | partial | preamp, five-band eq, bass, loudness, limiter, speed/pitch and clip light; native Media3 and WebView fallback paths |
| usb dac | partial | detection, opt-in Android 14+ exclusive AudioTrack with BIT_PERFECT mixer attributes where the DAC advertises a matching format, automatic mixer fallback; no DSD |
| media3 / exoplayer | working | the default Android audio engine, with a gapless queue window and native DSP/focus; the WebView fallback remains behind `playback.nativeAudio` |
| bluetooth / headset controls | partial | notification, lock-screen and headset play/pause, seek and next/previous reach the webview player; A2DP/SCO/LE Audio routes are detected and reported with device-supported sample rates (LDAC is negotiated by Android, not Sonarium); no android instrumentation test |
| dsd | not supported | no dsd, dsf or dff decode path |

## replaygain

### modes

`core.playback.replayGain` is an enum with `off`, `track` and `album`, default
`off`
([coreSettings.ts:156](../packages/player/src/services/coreSettings.ts#L156)).
the dsp panel exposes the same three values
([AudioDspPanel.tsx:132](../packages/player/src/components/AudioDspPanel.tsx#L132)).

the gain math is in `replayGainLinearFor`
([mobileEnhancements.ts:452](../packages/player/src/services/mobileEnhancements.ts#L452)):

- album mode uses `albumGainDb`, falling back to `trackGainDb`.
- track mode uses `trackGainDb`.
- no tag, no finite gain, or mode `off` returns linear gain 1.
- gain is converted with `10^(dB/20)`.
- if a positive peak is known, the result is clamped to `min(linear, 1 / peak)`.
  a zero or missing peak does not clamp.

the clamp is the important part: it stops a positive gain from pushing a known
peak past full scale before the limiter sees it.

### where tags come from

| source | how tags are read | status |
| --- | --- | --- |
| local file import | `parseBlob(file)` at import time, then `track.replayGain` is stored on the queue item | working code path, no fixture test |
| finished download | `readReplayGain(filePath)` once after the download completes, then merged into `downloads.json` and the downloaded track | working code path, depends on tags |
| streamed track | only if the provider or plugin puts `replayGain` on the `Track`; the app does not fetch gain tags for a stream | partial |

local import evidence:
[MobileAndroidShell.tsx:474](../packages/player/src/components/MobileAndroidShell.tsx#L474).
the file picker accepts `audio/*,.mp3,.flac,.m4a,.wav,.ogg`
([MobileAndroidShell.tsx:642](../packages/player/src/components/MobileAndroidShell.tsx#L642)).

finished download evidence:
[downloadStore.ts:453](../packages/player/src/stores/downloadStore.ts#L453).
the parser reads `replaygain_track_gain`, `replaygain_album_gain`,
`replaygain_track_peak` and `replaygain_album_peak`
([downloadStore.ts:199](../packages/player/src/stores/downloadStore.ts#L199)).
files larger than 16 MiB are skipped to avoid loading a whole track into memory
([downloadStore.ts:186](../packages/player/src/stores/downloadStore.ts#L186)).

when a downloaded track plays, its stored gain is merged into the track only if
the track does not already carry gain
([streamResolution.ts:62](../packages/player/src/services/streamResolution/streamResolution.ts#L62)).

### formats

the tag parser is `music-metadata` `11.16.1`
([package.json:49](../packages/player/package.json#L49)).
the app does not branch on containers; support follows the parser. the
documented set is mp3, flac, ogg, opus and mp4
([CHANGELOG.md:21](../CHANGELOG.md#L21)).

| format | local import | finished download | honest note |
| --- | --- | --- | --- |
| mp3 | yes | no | the download pipeline produces only m4a or webm |
| flac | yes | no | same |
| ogg vorbis | yes | no | same |
| opus | yes | yes, when the webm/opus file carries tags | the download pipeline keeps webm as webm |
| mp4 / m4a | yes | yes, when the m4a file carries tags | m4a is the default download container |

download containers are chosen here:
`ext = stream.container === 'webm' ? 'webm' : 'm4a'`
([downloadStore.ts:334](../packages/player/src/stores/downloadStore.ts#L334)).
so the "finished downloads" replaygain path exists, but it only ever sees m4a or
webm/opus files. it does not produce mp3, flac or ogg downloads.

### limits

- replaygain is applied by a web audio gain node, so it only affects the
  webview `<audio>` path
  ([mobileEnhancements.ts:739](../packages/player/src/services/mobileEnhancements.ts#L739)).
- the graph is not built when every effect is neutral and bit-perfect bypass is
  off, so replaygain alone is enough to attach it
  ([mobileEnhancements.ts:563](../packages/player/src/services/mobileEnhancements.ts#L563)).
- bit-perfect bypass resets the replaygain node to 1 along with the rest of the
  chain
  ([mobileEnhancements.ts:586](../packages/player/src/services/mobileEnhancements.ts#L586)).
- no replaygain tag is fetched from a stream url. if the provider does not put
  the values on the track object, streamed playback has no gain.
- if a downloaded file has no gain tags, `readReplayGain` returns `undefined`
  and nothing is stored. this is the normal case for many provider downloads.

## dsp

### chain

the graph is created lazily, only when at least one effect is active and
bit-perfect bypass is off
([mobileEnhancements.ts:556](../packages/player/src/services/mobileEnhancements.ts#L556)).
the signal order is:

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

evidence: [mobileEnhancements.ts:668](../packages/player/src/services/mobileEnhancements.ts#L668).
the eq uses a low shelf at 60 Hz, peaking filters in the middle, and a high
shelf at 14 kHz, all with `Q = 1.0`
([mobileEnhancements.ts:617](../packages/player/src/services/mobileEnhancements.ts#L617)).

### controls

- preamp: `-12` to `+12` dB, stored under `core.dsp.preampDb`, applied as a
  linear gain
  ([mobileEnhancements.ts:433](../packages/player/src/services/mobileEnhancements.ts#L433),
  [mobileEnhancements.ts:744](../packages/player/src/services/mobileEnhancements.ts#L744)).
- five-band eq: `-12` to `+12` dB per band
  ([AudioDspPanel.tsx:268](../packages/player/src/components/AudioDspPanel.tsx#L268)).
- bass boost: `0` to `12` dB, low shelf at 85 Hz
  ([AudioDspPanel.tsx:291](../packages/player/src/components/AudioDspPanel.tsx#L291)).
- loudness: `0` to `12` dB, converted from dB to linear gain
  ([mobileEnhancements.ts:746](../packages/player/src/services/mobileEnhancements.ts#L746)).
- presets: flat, bass boost, vocal, acoustic, rock, electronic
  ([mobileEnhancements.ts:44](../packages/player/src/services/mobileEnhancements.ts#L44)).

### limiter and clip light

the limiter is a `DynamicsCompressorNode` at the tail:

- threshold `-1` dBFS
- knee `0`
- ratio `20`
- attack `0.003` s
- release `0.25` s

evidence: [mobileEnhancements.ts:638](../packages/player/src/services/mobileEnhancements.ts#L638).
the analyser taps the post-limiter signal and the clip light latches when a
sample is at or above `0.995`
([mobileEnhancements.ts:691](../packages/player/src/services/mobileEnhancements.ts#L691),
[AudioDspPanel.tsx:41](../packages/player/src/components/AudioDspPanel.tsx#L41)).

### android volume handling

on android, `HTMLAudioElement.volume` already scales output before web audio.
the graph forces `masterVolumeGain` to 1 on android so volume is not applied
twice and squared
([mobileEnhancements.ts:649](../packages/player/src/services/mobileEnhancements.ts#L649),
[mobileEnhancements.ts:747](../packages/player/src/services/mobileEnhancements.ts#L747)).
desktop still mirrors `audio.volume` into the graph.

### bit-perfect / external eq mode

the setting is `core.playback.bitPerfect`, default `false`
([coreSettings.ts:170](../packages/player/src/services/coreSettings.ts#L170)).
the ui labels it `DSP bypass / external EQ`
([AudioDspPanel.tsx:146](../packages/player/src/components/AudioDspPanel.tsx#L146)).

what it does:

- bypasses sonarium's dsp chain.
- resets playback rate to 1.
- neutralises an already-built graph instead of disconnecting it. once a
  `MediaElementAudioSourceNode` exists it cannot be detached without silencing
  the element.

evidence: [mobileEnhancements.ts:574](../packages/player/src/services/mobileEnhancements.ts#L574).

what it does **not** do:

- it does not guarantee bit-perfect output by itself.
- it does not switch the output sample rate or bit depth.
- it does not bypass the webview decoder or the android mixer.
- on Android it neutralises the native Media3 DSP chain too; exclusive USB
  output is the separate opt-in path that requests bit-perfect mixer
  attributes on Android 14+.

the ui says this directly: sonarium dsp is bypassed so a dac or system eq such
as wavelet handles the stream, but webview audio is still decoded and mixed by
android
([AudioDspPanel.tsx:157](../packages/player/src/components/AudioDspPanel.tsx#L157)).
treat the toggle as a dsp bypass, not a bit-perfect claim.

### adjacent playback effects

the same service also implements speed and pitch preservation, crossfade and
silence trimming:

- speed and `preservesPitch` are applied directly to the audio element
  ([mobileEnhancements.ts:532](../packages/player/src/services/mobileEnhancements.ts#L532)).
- crossfade lowers `audio.volume` near the end of the current item and advances
  at 0.65 seconds remaining
  ([mobileEnhancements.ts:951](../packages/player/src/services/mobileEnhancements.ts#L951)).
- silence trim uses the analyser rms and skips a silent intro or outro
  ([mobileEnhancements.ts:1000](../packages/player/src/services/mobileEnhancements.ts#L1000)).

these are webview-only for the same reason as dsp.

## usb dac

### detection

`getAudioOutputInfo` in the android bridge reads output devices from
`AudioManager.getDevices(GET_DEVICES_OUTPUTS)`
([SonariumAndroidBridge.kt:38](../packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt#L38)).
line numbers cite the github flavor; the foss flavor contains the same method.

it picks:

- the first usb device or usb headset if one is present, otherwise
- the first device in the output list.

the code calls that choice `active`, but it is a selection from the connected
output list, not an `AudioManager` routing query. `isUsbDac` is true when any usb
output is present
([SonariumAndroidBridge.kt:56](../packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt#L56)).

returned fields:

| field | meaning | evidence |
| --- | --- | --- |
| `deviceName` | product name of the selected output, or `System output` | [SonariumAndroidBridge.kt:54](../packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt#L54) |
| `deviceType` | `usb`, `bluetooth`, `wired`, `speaker` or `system` | [SonariumAndroidBridge.kt:46](../packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt#L46) |
| `isUsbDac` | any usb output present | [SonariumAndroidBridge.kt:56](../packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt#L56) |
| `sampleRate` | `PROPERTY_OUTPUT_SAMPLE_RATE` for the system output, or 0 | [SonariumAndroidBridge.kt:57](../packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt#L57) |
| `framesPerBuffer` | `PROPERTY_OUTPUT_FRAMES_PER_BUFFER`, or 0 | [SonariumAndroidBridge.kt:58](../packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt#L58) |
| `supportedSampleRates` | comma-joined `sampleRates` of the selected device | [SonariumAndroidBridge.kt:59](../packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt#L59) |

### what the ui shows

the dsp panel reads the bridge once on mount
([AudioDspPanel.tsx:106](../packages/player/src/components/AudioDspPanel.tsx#L106)).
it shows the device name, `(USB DAC)` when the flag is set, and the reported
sample rate rounded to khz
([AudioDspPanel.tsx:112](../packages/player/src/components/AudioDspPanel.tsx#L112)).
the diagnostics section shows codec/container, bitrate, output name and device
rate
([AudioDspPanel.tsx:166](../packages/player/src/components/AudioDspPanel.tsx#L166)).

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
tests only. It is not a custom UAPP-style USB host driver.

### bluetooth and LDAC diagnostics

`AudioOutputDiagnostics.describe` prefers the active AudioTrack's routed device
and reports Bluetooth A2DP/SCO/LE Audio profile plus the device-supported sample
rates (for example 96 kHz on an LDAC-capable headset). the Bluetooth codec is
negotiated by Android; Sonarium does not force LDAC mode, does not claim
bit-perfect Bluetooth output, and uses the Android mixer path. the noisy-route
check also uses the routed AudioTrack so a connected-but-inactive Bluetooth
device does not mask a move back to the speaker.

### limits

- `sampleRate` is the system output property, not necessarily the active
  stream rate. Exclusive diagnostics report the actual `AudioTrack` rate and
  whether it matched the requested decoded rate.
- `supportedSampleRates` is the device's declared list. The exclusive path only
  uses the decoded PCM rate, not arbitrary rate switching beyond that.
- Bluetooth codec and LDAC mode remain owned by Android/Bluetooth settings;
  Sonarium reports supported rates, not the negotiated codec bitrate.
- the panel refreshes on open, after changing the exclusive setting/device,
  after a short delay, and every 2 seconds while open to pick up route changes.
- the exclusive path still goes through Android `AudioTrack`/AudioFlinger. It
  relies on Android 14's public bit-perfect mixer attributes and cannot
  bypass an OS/HAL that ignores them.
- no DSD/DoP, no native DSD output, no custom USB Audio Class host driver.
- DSD/DAC behavior on hardware remains unverified.

## media3 / exoplayer

current role:

- `SonariumMediaService` is a `MediaSessionService` with a custom notification
  provider and a `MediaSession`
  ([SonariumMediaService.kt:49](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L49)).
- the session is built on an inner `MirrorPlayer` that extends
  `SimpleBasePlayer` and has no audio source. it exposes one media item from the
  last js snapshot, extrapolates position for lock-screen progress, and forwards
  play, pause, seek, next, previous and stop to the webview
  ([SonariumMediaService.kt:199](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L199),
  [SonariumMediaService.kt:255](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L255)).
- the service has no audio output and never requests audio focus. audible audio
  is still the webview `<audio>` element
  ([SoundProvider.tsx:111](../packages/player/src/components/SoundProvider.tsx#L111)).
- `NativeSound` is the only caller of `playbackSetSource`, and no module imports
  `NativeSound`
  ([NativeSound.tsx:37](../packages/player/src/components/NativeSound.tsx#L37)).

target role: media3/exoplayer authoritative, as described in
[playback-design.md](playback-design.md). that is a target, not current
behavior.

support implication: replaygain and dsp do not currently apply to a native
player. moving playback to exoplayer without porting the audio chain would
silently drop both.

## bluetooth and headset controls

### notification actions

the notification has previous, play/pause and next actions. when the custom
provider supplies a media session and action factory, the actions are media
session commands
([SonariumMediaService.kt:681](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L681)).
without them, the service builds `ACTION_PREVIOUS`, `ACTION_PLAY` / `ACTION_PAUSE`
and `ACTION_NEXT` intents
([SonariumMediaService.kt:692](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L692)).

### what reaches js

- next and previous are intercepted in the session callback and dispatched to js
  ([SonariumMediaService.kt:317](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L317)).
- play/pause goes through `MirrorPlayer.handleSetPlayWhenReady`, which dispatches
  `"play"` or `"pause"` to js
  ([SonariumMediaService.kt:255](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L255)).
- seek goes through `MirrorPlayer.handleSeek`, which dispatches `"seek"` with
  the requested position
  ([SonariumMediaService.kt:264](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L264)).
- stop dispatches `"pause"` from both the session callback and `handleStop`
  ([SonariumMediaService.kt:330](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L330),
  [SonariumMediaService.kt:286](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L286)).
- `MainActivity` forwards those actions to
  `window.__NUCLEAR_MEDIA_ACTION__`
  ([MainActivity.kt:176](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt#L176)).

### physical keys

on android, `KeypadNavigation` handles hardware `keydown` events for media keys:

- `MediaPlayPause`, `Play`, `Pause` -> `playbackManager.toggle()`
- `MediaTrackNext` -> `goToNext()`
- `MediaTrackPrevious` -> `goToPrevious()`
- volume up/down/mute -> playback settings

evidence: [KeypadNavigation.tsx:65](../packages/player/src/components/KeypadNavigation.tsx#L65).
this is for keypads and hardware keyboards that deliver key events. bluetooth
avrcp buttons arrive as media session commands, not necessarily as webview
keydown events.

### web media session

`navigator.mediaSession` handlers are installed only when the native android
bridge is absent
([mobileEnhancements.ts:768](../packages/player/src/services/mobileEnhancements.ts#L768)).
on android the native session is the one that matters, so these handlers are a
desktop fallback.

### noisy routes

the service registers a manual `ACTION_AUDIO_BECOMING_NOISY` receiver once in
`onCreate` and keeps it for the service lifetime
([SonariumMediaService.kt:366](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L366),
[SonariumMediaService.kt:562](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L562),
[SonariumMediaService.kt:184](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L184)).
on a noisy event it calls `pauseFromSystem()`, which forwards `pause` through
`actionListener` to the webview player
([SonariumMediaService.kt:310](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L310)).
there is no native player and no exoplayer becoming-noisy config. focus loss is
still webview-owned, so this receiver covers route disconnects, not calls or
other focus interruptions.

status: partial. play/pause, seek, next/previous and hardware media keys are
wired to the webview player. there are no android instrumentation tests, and
bluetooth/car mapping and noisy-route behavior are unverified on a device.

## dsd

not supported.

there is no dsd, dsf or dff handling in the player source, no dsd decoder
dependency in the android build, and no dsd extension in the media3 dependency
list
([app/build.gradle.kts:120](../packages/player/src-tauri/gen/android/app/build.gradle.kts#L120)).
the current audible path is a webview `<audio>` element and the target path is
media3/exoplayer with the dependencies listed above. neither gives sonarium a
dsd playback path today.

do not list dsd, dsf or dff as supported in store copy, settings or release
notes.

## test matrix

### code-tested

| behavior | test | evidence |
| --- | --- | --- |
| replaygain track/album selection and peak clamp | unit | [mobileEnhancements.dsp.test.ts:193](../packages/player/src/services/mobileEnhancements.dsp.test.ts#L193) |
| dsp graph order, limiter values, eq count | unit | [mobileEnhancements.dsp.test.ts:134](../packages/player/src/services/mobileEnhancements.dsp.test.ts#L134) |
| preamp default and persisted linear gain | unit | [mobileEnhancements.dsp.test.ts:167](../packages/player/src/services/mobileEnhancements.dsp.test.ts#L167) |
| graph only attaches when an effect is active | unit | [mobileEnhancements.dsp.test.ts:221](../packages/player/src/services/mobileEnhancements.dsp.test.ts#L221) |
| post-limiter clip detection | unit | [mobileEnhancements.dsp.test.ts:227](../packages/player/src/services/mobileEnhancements.dsp.test.ts#L227) |
| failed head candidate removal and fallback | unit | [playbackManager.test.ts:211](../packages/player/src/services/playback/playbackManager.test.ts#L211) |
| no fallback candidate marks the item as error | unit | [playbackManager.test.ts:183](../packages/player/src/services/playback/playbackManager.test.ts#L183) |
| expired stream re-resolution | unit | [streamingHost.test.ts:585](../packages/player/src/services/streamingHost.test.ts#L585) |
| restored queue is stopped and does not auto-start | unit | [queueStore.test.ts:441](../packages/player/src/stores/queue/queueStore.test.ts#L441) |

### manual or device-dependent

these have no automated coverage in the tree:

- replaygain tag parsing from real mp3, flac, ogg, opus and mp4 files.
- replaygain on a downloaded m4a or webm/opus file, including the no-tag case.
- audible eq, bass, loudness, preamp and limiter behavior, including clipping.
- bit-perfect bypass actually restoring an unprocessed path to an external dac
  or system eq.
- usb dac detection, hotplug, sample-rate reporting and supported-rate list.
- exclusive USB output and Android 14 bit-perfect mixer attributes on real
  DACs (JVM policy tests cover eligibility/format/fallback only).
- notification rendering, lock-screen controls, play/pause, previous and next.
- bluetooth avrcp and wired headset buttons.
- audio focus loss and gain, phone calls, and headphone unplug.
- background playback with the screen off and the app backgrounded.
- process death, service recreation and restored-queue behavior.
- real 403 or expired-url recovery with a live provider.
- dsd, dsf and dff files should fail cleanly. test that they do not appear to
  play or silently mis-decode.

### ci coverage

ci runs lint and js tests with coverage
([ci.yml:27](../.github/workflows/ci.yml#L27),
[ci.yml:40](../.github/workflows/ci.yml#L40)). the build job builds the frontend
([ci.yml:62](../.github/workflows/ci.yml#L62)).
the release workflow builds an android apk
([release-android.yml:70](../.github/workflows/release-android.yml#L70)).
there are no android unit or instrumentation test sources under
`packages/player/src-tauri/gen/android/app/src/test` or `.../androidTest` in
this tree, and ci does not run an android test task.

## unverified claims

these are code-derived but not proven on a device in this tree:

- notification and lock-screen play/pause and seek control the audible stream.
  the code dispatches them to js, but this has not been verified on a device.
- webview audio focus behavior during calls and other focus losses.
- headphone unplug pausing the audible webview stream. the receiver forwards
  pause, but route behavior varies by device and OEM, and is not verified here.
- whether `music-metadata` finds replaygain tags in every container variant on
  android. no fixture tests exist.
- whether Android 14 `AudioMixerAttributes` bit-perfect mode is accepted and
  audible on real DACs. the policy/format logic is unit tested; no hardware
  verification was run.
- whether downloaded provider files ever carry replaygain tags in practice.
- usb dac routing. detection reads connected outputs; it does not prove that
  audio is routed to the dac.
- actual bit-perfect output on hardware. the default and fallback path is
  Android's non-exclusive mixer; the opt-in exclusive USB path requests
  bit-perfect mixer attributes and reports what Android accepted, but has not
  been verified with a DAC.
- bluetooth avrcp mapping for every headset and car unit.
- android auto, watches and other external media controllers.
- dsd failure mode on real files.

if any of these become a release claim, test it on a device first and add the
result here.
