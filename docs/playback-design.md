# playback design

android playback architecture in `sonarium-app`. current tree is 1.0.10 work
in progress (not released); the current published release is 1.0.9. sonarium
is android-only.

related docs:

- [playback-state-ownership.md](playback-state-ownership.md): which state is
  authoritative
- [audio-support.md](audio-support.md): audio paths, DSP, ReplayGain, USB DAC
  and format limits
- [bit-perfect-usb.md](bit-perfect-usb.md): opt-in exclusive USB boundary
- [android-auto.md](android-auto.md): Android Auto/car browse and playback
- [wiki/Playback.md](wiki/Playback.md): stream resolution and expiry

## audible path

on android the native Media3/ExoPlayer path inside `SonariumMediaService` is
the default and built in. `core.playback.nativeAudio` defaults on, is hidden,
and has no user-facing playback toggle. the service owns:

- ExoPlayer output for the current item plus a native queue window (current
  plus up to two resolved lookahead items) for gapless advance
- native audio focus (`handleAudioFocus=false` on ExoPlayer, manual
  `AudioFocusPolicy` decisions), call/video/transient/can-duck pause and
  call/SCO-aware resume polling
- noisy-route policy through `AudioRoutePolicy`, with a manual
  `ACTION_AUDIO_BECOMING_NOISY` receiver and `AudioDeviceCallback`
- the Media3 `MediaLibrarySession`, notification channel
  (`sonarium_playback`), lock screen, home-screen widget, Bluetooth/headset
  transport and Android Auto/car browse tree
- native DSP: preamp, speed/pitch, five-band eq, bass, loudness, replaygain and
  limiter. dsp bypass neutralises the native chain
- system audio effects disabled on remote routes (Bluetooth/LE/HDMI), with
  neutral DSP not creating or rebinding effects and route changes releasing
  stale effects
- USB exclusive output policy on Android 14+ (opt-in, non-default) with mixer
  fallback diagnostics

```
react ui
  queueStore + soundStore
        |
        v
  androidMediaBridge -> SonariumAndroid.updateMediaSession / native playback
        |
        v
  SonariumMediaService (MediaLibraryService)
    ExoPlayer (default) + MediaLibrarySession
    notification / lock screen / widget / Bluetooth / Android Auto
    native DSP + audio focus + route policy
        |
        v
  android AudioTrack -> Android mixer (or opt-in exclusive USB path)
```

the webview owns the queue, metadata, stream resolution and UI. the native
service owns audible transport, queue lookahead/auto-advance, audio focus and
system surfaces. JS pushes metadata/lyrics snapshots and queue/source state;
native emits playback events (`playing`, `position`, `ended`, `error`,
`track-changed`, Android Auto selection) back to JS.

## webview fallback

if native playback is unavailable or the hidden setting is off, audio plays in
the webview through one hidden `<audio>` element: hls through hls.js/MSE,
proxied streams through the app's fmp4 pipeline, local files directly. the
service still mirrors the session/notification/lock screen/widget and forwards
transport commands to JS. the web audio DSP graph is active on that path;
crossfade and silence trim are webview-only.

## service lifecycle

- `MainActivity` extends `TauriActivity`, is `singleTask` with `configChanges`
  for rotation and ui mode, and registers the `SonariumAndroid` bridge, service
  action/event listeners and media-without-gesture permission.
- `onPause`/`onStop` keep the WebView resumed/timers running for the fallback
  path; native ExoPlayer keeps playing with the screen off through the
  foreground media service and partial wake lock.
- `SonariumMediaService` is exported, `foregroundServiceType="mediaPlayback"`,
  and declares `androidx.media3.session.MediaLibraryService` and
  `android.media.browse.MediaBrowserService` intent filters plus the
  `com.google.android.gms.car.application` metadata pointing at
  `automotive_app_desc.xml`.
- `startForeground` passes `FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK` on Android
  10+, catches background-start failures, and keeps the notification alive
  while paused for audio focus. Android 13+ notification permission is requested
  from the UI when missing (1.0.10 WIP); a denied permission does not stop
  playback but can hide notification controls.
- process death still drops the native service session. the JS queue restores
  paused from disk, and a live native session is adopted if the activity/WebView
  is recreated while the service is alive. full state restore across process
  death remains open.

## media3 dependencies and build

media3 is declared in `app/build.gradle.kts` only (exoplayer, exoplayer-hls,
session, common). `compileSdk = 36`, `minSdk = 27`, `targetSdk = 36`. there is
no cargo-side android audio engine: the rust core handles resolution, proxy,
history and storage; Media3 provides session, notification, media-button stack
and the native ExoPlayer.

## state and ownership

see [playback-state-ownership.md](playback-state-ownership.md) for the full
contract. short version:

| concern | owner |
| --- | --- |
| audible decode/output | native Media3/ExoPlayer by default; webview `<audio>` fallback |
| audio focus | Android `AudioManager` through `SonariumMediaService` |
| queue, order, selection | `useQueueStore`, reconciled with native auto-advance |
| stream resolution | `streamResolution` and candidate state in queue items |
| transport UI | derived from `useSoundStore` plus native state events |
| notification / lock screen / widget / Android Auto | `SonariumMediaService` Media3 session |
| DSP / ReplayGain | native chain on default path; web audio graph on fallback |

## recovery behavior

- stream URLs are temporary: a candidate expires when its `expire` parameter is
  within 60 seconds of now, or when its recorded resolution time is older than
  the stream expiry setting (default 30 minutes).
- resolution order: downloaded track through loopback/local file, local/blob/
  data URL, then provider candidates in order with cross-provider fallback.
  active provider candidate lookups time out after 15 seconds and fall back to
  other installed streaming providers.
- failed candidates are dropped; recovery re-resolves the queue item with fresh
  candidates, discards the stale list, carries position where applicable and
  keeps the two-attempt limit. hls decode failure gets one in-place recovery
  attempt.
- native HTTP 403 errors trigger provider recovery. cleared sources and stop
  clear native PLAYING/mirror state, foreground notification and wake lock.
- pausing while resolving cancels the in-flight resolution and clears loading.
- strict offline disables direct native provider URLs so the loopback proxy and
  its policy checks stay in the path. raw webview fetch and direct/HLS URL
  coverage remain open.

## system surfaces

- notification previous/play/pause/next use Media3 media session commands; next/
  previous dispatch to the JS queue when the webview owns order, or advance the
  native queue in headless Android Auto mode.
- lock-screen seek and play/pause drive ExoPlayer in native mode or dispatch to
  JS on the fallback path.
- Bluetooth AVRCP/media keys and hardware keypad media keys reach the same
  transport; keypad navigation and compact layout support PonyDroidOS R /
  Kyocera GRATINA KYF42, including outer-screen MediaSession metadata with
  lyrics extras.
- Android Auto/car exposes `Sonarium` browse folders for the pushed queue/
  library snapshot and search; see [android-auto.md](android-auto.md). physical
  head-unit verification is still pending.
- media session lyrics extras (`lyrics.lrc`, `lyrics.plain`,
  `lyrics.offset_ms`) are published for controllers; see
  [wiki/Security-Model.md](wiki/Security-Model.md) for the privacy note.

## recovery and persistence gaps

- full state restore across process death (current item, queue/order, position,
  repeat/shuffle, paused state plus native service snapshot) is open.
- there is no Android instrumentation suite covering service, notification,
  media session, USB DAC or Android Auto hardware; device suites are
  `scripts/sonarium-light.py` and `scripts/sonarium-heavy.py` (see
  [device-testing.md](device-testing.md)).
- hardware-only verification still open: Bluetooth/call/route matrix, Android
  Auto head unit, PonyDroidOS/KYF42, S26 pass, Android 8.1/9, USB DAC and
  release-build performance/PSS.

## key files

- `packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt`
- `packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/AudioFocusPolicy.kt`
- `packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/AudioRoutePolicy.kt`
- `packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/UsbExclusiveAudioController.kt`
- `packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt`
- `packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt` (and foss flavor)
- `packages/player/src/services/androidMediaBridge.ts`
- `packages/player/src/components/NativeSound.tsx`
- `packages/player/src/services/nativeQueue.ts`
- `packages/player/src/services/streamResolution/streamResolution.ts`
- `packages/player/src/stores/queue/persistence.ts`
