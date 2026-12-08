# playback design

android playback architecture in `sonarium-app`. this document separates what
the current tree actually does from the target the maintainer decided on.

scope: android. the desktop app also uses hifi's `<audio>`, but the service,
media session and notification work described here are android-only.

baseline: `packages/player` at `1.0.0-beta.10`. line numbers were taken while
this note was written and drift as the tree moves; the linked file is the
durable evidence.

> **default vs target.** by default the webview plays audible audio. the media
> session owns the notification, lock screen, widget and transport surfaces, but
> the session player has no audio source of its own: an inner `MirrorPlayer`
> extends `SimpleBasePlayer` and mirrors the webview's `NowPlaying` snapshot.
> the transport commands it receives (play, pause, seek, next, previous, stop)
> are forwarded to the webview, so notification, lock-screen, bluetooth and
> headset play/pause, seek and next/previous reach the audible stream. an
> experimental native engine can take the audible stream instead, described
> below. the target decision is media3/exoplayer as the authoritative default
> player. that default is **not implemented** in this tree. every target
> statement below is explicitly marked.

## experimental native engine

`core.playback.nativeAudio` (off by default) switches audible playback from the
webview to a Media3 `ExoPlayer` inside `SonariumMediaService`. the service keeps
the same media session, notification and queue ownership split: the webview
still owns the queue and resolves stream urls, the native player plays one item,
and position/ready/ended/error events flow back to the webview through
`__NUCLEAR_NATIVE_PLAYBACK__`.

limits, on purpose while it is experimental:

- one item at a time, so gapless needs a native queue
- the 5-band eq, bass boost and loudness are mirrored onto the native audio
  session through android audio effects; the limiter, replaygain and crossfade
  still apply only to the webview path
- local schemes other than http/https may not resolve in ExoPlayer
- no native sample-rate negotiation yet

turn it off to get the old path back. the migration to make this the default is
the 1.0.0 audio workstream. device results for the native path are pending.

## default path at a glance


```
react ui
  queueStore + soundStore
        |
        v
  hifi <Sound>  ->  hidden <audio>  ->  webview decoder  ->  android output
        |
        +-> androidMediaBridge -> SonariumAndroid.updateMediaSession
                                      |
                                      v
                          SonariumMediaService
                          MediaSession + MirrorPlayer
                          notification + widget
                                      |
              play / pause / seek / next / previous
                          -> actionListener -> JS
```

the default audible path is the webview. the service mirrors its state and
routes system transport commands back to it; the split the target migration has
to remove is audio ownership, not the control loop.

with `core.playback.nativeAudio`, `SoundProvider` mounts `NativeSound` and the
service's ExoPlayer owns output for one item. the queue and control loop stay
where they are.

## android service lifecycle

### activity

`MainActivity` extends `TauriActivity` and is declared `singleTask` with
`configChanges` for rotation and ui mode
([MainActivity.kt:26](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt#L26),
[AndroidManifest.xml:22](../packages/player/src-tauri/gen/android/app/src/main/AndroidManifest.xml#L22)).
configuration changes do not recreate the activity, so the webview and its
audio element normally survive rotation.

| stage | what happens | evidence |
| --- | --- | --- |
| `onCreate` | edge-to-edge setup, notification permission request on api 33+, partial wake lock acquired | [MainActivity.kt:115](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt#L115) |
| `onWebViewCreate` | registers the `SonariumAndroid` javascript interface, installs the service action and event listeners, allows media without a user gesture | [MainActivity.kt:163](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt#L163) |
| `onPause` | calls `webView.onResume()` and `resumeTimers()` to keep webview audio and js timers alive | [MainActivity.kt:194](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt#L194) |
| `onStop` | repeats the same resume calls and dispatches a visible window state | [MainActivity.kt:201](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt#L201) |
| `onDestroy` | clears the native listeners, stops the service, releases the wake lock | [MainActivity.kt:209](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt#L209) |

the `onPause` and `onStop` overrides are load-bearing for background playback
on the default path. they keep the webview alive instead of handing playback to
a native player. with `core.playback.nativeAudio` the service's ExoPlayer keeps
playing without them.

### service

the service is declared `exported=false` with
`foregroundServiceType="mediaPlayback"`
([AndroidManifest.xml:36](../packages/player/src-tauri/gen/android/app/src/main/AndroidManifest.xml#L36)).
it is a `MediaSessionService`
([SonariumMediaService.kt:49](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L49)).

| stage | what happens | evidence |
| --- | --- | --- |
| start | `start()` only starts for playback, uses `startForegroundService` on api 26+, and swallows background-start failures | [SonariumMediaService.kt:86](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L86) |
| metadata update before service exists | stores one `pending` snapshot in a static field and starts only if `state.isPlaying` | [SonariumMediaService.kt:101](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L101) |
| `onCreate` | creates the notification channel, builds the `MirrorPlayer` and an idle `ExoPlayer`, builds the media session, installs the custom notification provider | [SonariumMediaService.kt:408](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L408) |
| `onStartCommand` | play, pause, next and previous are dispatched back to js; stop dispatches pause and shuts down; media-button starts fall through to `MediaSessionService` | [SonariumMediaService.kt:378](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L378) |
| foreground | calls `startForeground` with `FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK` on api 29+ | [SonariumMediaService.kt:538](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L538) |
| pause | updates the notification, keeps foreground protection for 60 seconds, then detaches | [SonariumMediaService.kt:442](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L442) |
| `onDestroy` | clears the static instance, removes callbacks, unregisters the noisy receiver, releases the session and player | [SonariumMediaService.kt:417](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L417) |

the notification channel is `sonarium_playback`, named `Now playing`, importance
`IMPORTANCE_LOW`, no badge, public lock-screen visibility
([SonariumMediaService.kt:659](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L659)).
the notification id is `4242`
([SonariumMediaService.kt:65](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L65)).
the notification uses `MediaStyle`, previous, play/pause and next actions, an
ongoing flag while playing, and `ACTION_STOP` as the delete intent
([SonariumMediaService.kt:914](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L914)).

### process death and service recreation

no `android:process` attribute is set, so the activity and service run in the
default process and process death takes both. there is no `onTaskRemoved`
override in `SonariumMediaService.kt`, and the service does not persist its
source, queue, position or `NowPlaying` state.
`instance` and `pending` are in-memory companion fields
([SonariumMediaService.kt:83](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L83)).
the explicit `onStartCommand` action branches return `START_NOT_STICKY`
([SonariumMediaService.kt:383](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L383));
the metadata path defers to `MediaSessionService`'s own return value.

if the process is recreated, `onCreate` builds an empty `MirrorPlayer` and an
empty media session. nothing restores the last track, position or queue. the js side
does restore the queue from `queue.json`, but the restored items are reset to
`idle`, their resolved stream state is stripped, and nothing calls `startTrack`
or `play`
([persistence.ts:74](../packages/player/src/stores/queue/persistence.ts#L74)).
a test asserts the restored queue is stopped and `startTrack` was not called
([queueStore.test.ts:441](../packages/player/src/stores/queue/queueStore.test.ts#L441)).

in practice: cold start restores the queue paused. pressing play resolves a
fresh stream through the js resolver. the native session is recreated only when
playback starts again.

## media3 version and dependencies

media3 is declared in gradle only:

- `androidx.media3:media3-exoplayer:1.8.0`
- `androidx.media3:media3-exoplayer-hls:1.8.0`
- `androidx.media3:media3-session:1.8.0`
- `androidx.media3:media3-common:1.8.0`

evidence: [app/build.gradle.kts:120](../packages/player/src-tauri/gen/android/app/build.gradle.kts#L120).
the app uses `compileSdk = 36`, `minSdk = 24`, `targetSdk = 36`
([app/build.gradle.kts:36](../packages/player/src-tauri/gen/android/app/build.gradle.kts#L36)).
the hls extension is included, and the default webview path also has its own
hls and fmp4 handling.

`src-tauri/Cargo.toml` declares tauri `2.7.0` and no media3 crate
([Cargo.toml:23](../packages/player/src-tauri/Cargo.toml#L23)). there is no
cargo-side android audio engine. media3 1.8.0 provides the session,
notification and media-button stack, and an ExoPlayer that only receives a
source when `core.playback.nativeAudio` is on.

the session id is a random uuid per service instance, with a comment that media3
1.8 requires unique session ids so a restart cannot collide with a session that
was not released
([SonariumMediaService.kt:371](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L371)).

## current ownership

| concern | current owner | evidence |
| --- | --- | --- |
| audible decode and output | webview `<audio>` by default; `ExoPlayer` inside the service behind `core.playback.nativeAudio` | [SoundProvider.tsx:115](../packages/player/src/components/SoundProvider.tsx#L115), [Sound.tsx:123](../packages/hifi/src/Sound.tsx#L123), [SonariumMediaService.kt:666](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L666) |
| queue | zustand `queueStore` | [queueStore.ts:15](../packages/player/src/stores/queue/queueStore.ts#L15) |
| playback status, position, duration | zustand `soundStore`, fed by html audio time updates by default and by native `position` events on the native path | [SoundProvider.tsx:81](../packages/player/src/components/SoundProvider.tsx#L81), [soundStore.ts:35](../packages/player/src/stores/soundStore.ts#L35) |
| notification, lock screen, widget, session metadata | `SonariumMediaService` | [SonariumMediaService.kt:442](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L442) |
| native player | `MirrorPlayer` mirrors state for the session; an `ExoPlayer` plays one item when the native setting is on | [SonariumMediaService.kt:234](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L234), [SonariumMediaService.kt:666](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L666) |
| dsp and replaygain | web audio graph attached to `<audio>` on the default path; bypassed on the native path | [mobileEnhancements.ts:513](../packages/player/src/services/mobileEnhancements.ts#L513) |

the default audible owner is the webview. `SoundProvider` renders hifi's
`Sound`, which renders one hidden `<audio>` element. time updates from that
element write into `soundStore` through `updatePlayback`. when the native
setting is on, `SoundProvider` renders `NativeSound` instead and `ExoPlayer` is
the audible owner.

the control-surface owner is the service. `androidMediaBridge` subscribes to
`queueStore` and `soundStore` and sends a snapshot through
`SonariumAndroid.updateMediaSession`
([androidMediaBridge.ts:92](../packages/player/src/services/androidMediaBridge.ts#L92)).
the bridge sends title, artist, album, artwork, playing state, position,
duration, has-previous and has-next
([androidMediaBridge.ts:143](../packages/player/src/services/androidMediaBridge.ts#L143)).
the java bridge forwards that to `SonariumMediaService.update`
([SonariumAndroidBridge.kt:127](../packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt#L127)).
line numbers cite the github flavor; the foss flavor contains the same bridge
method.

native playback plumbing is wired when `core.playback.nativeAudio` is on:

- the bridge exposes `playbackSetSource`, `playbackPlay`, `playbackPause`,
  `playbackSeek`, `playbackStop`, `playbackSetVolume`, `playbackPosition` and
  `playbackDuration`
  ([SonariumAndroidBridge.kt:198](../packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt#L198)).
- `playbackSetSource` gives the service's `ExoPlayer` one item and a start
  position, and `playbackSetVolume` sets the player volume
  ([SonariumMediaService.kt:666](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L666),
  [SonariumMediaService.kt:161](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L161)).
- `playbackPlay`, `playbackPause`, `playbackSeek` and `playbackStop` drive
  `ExoPlayer` in native mode; with the setting off they fall back to the
  webview dispatch path
  ([SonariumMediaService.kt:687](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L687)).
- `NativeSound` implements the hifi `Sound` prop contract on top of those calls,
  and `SoundProvider` mounts it behind the setting
  ([NativeSound.tsx:17](../packages/player/src/components/NativeSound.tsx#L17),
  [SoundProvider.tsx:37](../packages/player/src/components/SoundProvider.tsx#L37)).
- the service emits `ready`, `ended`, `position` and `error` over
  `__NUCLEAR_NATIVE_PLAYBACK__`, and `NativeSound` turns them into the same
  callbacks `<audio>` provides
  ([SonariumMediaService.kt:636](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L636)).

with the setting off, `ExoPlayer` is built but has no source, and the webview
`<audio>` element is the audible player.

## target ownership

maintainer decision: **media3/exoplayer should be authoritative**. the webview
becomes the ui and persistence client. it should not own the audio clock or the
audible stream.

target shape:

```
react ui
  queueStore (persisted ui model)
        |
        v
  bridge -> media3 playlist + exoplayer + media session
        |                         |
        |                         +-> notification / lock screen / keys
        v
  player state events -> soundStore (view state only)
```

the experimental engine covers the audible item, the native clock for that item
and the event path. nothing below is fully current behavior: the queue,
playlist, dsp and persistence rows are still target-only.

| concern | current | target |
| --- | --- | --- |
| queue | js `queueStore` is authoritative; native sees one media item at a time | media3 playlist is authoritative for playback order, repeat and shuffle; js persists and renders the queue |
| playback state | `soundStore` drives the ui and the notification snapshot | exoplayer player events drive both; js mirrors them for the ui |
| position and seek | html audio `currentTime` feeds `soundStore.seek`; bridge pushes that into the session | `player.currentPosition` is authoritative; seek commands go to `player.seekTo` |
| dsp | web audio graph on `<audio>` | a media3 audio processor or sink-level stage, or an explicit decision to drop dsp for native playback |
| replaygain | web audio gain node before preamp | applied inside the native audio pipeline, not in the webview |
| metadata | js snapshot through the bridge | media items carry metadata and artwork; the session derives the notification from the player |
| transport | the mirror player forwards play/pause/seek to js by default, or to `ExoPlayer` in native mode; next/previous always dispatch to the js queue | all transport commands operate the same media3 player and playlist |
| error recovery | js sees html audio errors and re-resolves | media3 playback errors trigger the same resolver, then replace the media item and restore position |
| persistence | queue store only | queue plus current item and position, enough to restore paused |

the hard constraint: web audio cannot process exoplayer output. once exoplayer
is the audible owner, the existing web audio chain no longer sees the samples.
dsp and replaygain either move into the native pipeline or stop applying. that
decision has to be explicit before the switch.

## audio focus and noisy routes

on the default path the webview `<audio>` element owns the audible stream, so
focus is whatever webview/chromium negotiates with the system. with
`core.playback.nativeAudio`, the service's `ExoPlayer` is built with media audio
attributes and `handleAudioFocus=true`, so it requests focus and handles loss
itself. there is no separate `AudioManager.requestAudioFocus` call.

the service does register a manual `ACTION_AUDIO_BECOMING_NOISY` receiver. it is
registered once in `onCreate` and stays registered for the service lifetime
([SonariumMediaService.kt:366](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L366),
[SonariumMediaService.kt:562](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L562)).
on a noisy event it calls `pauseFromSystem()`, which forwards `pause` through
the same `actionListener` path as the other transport commands
([SonariumMediaService.kt:184](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L184),
[SonariumMediaService.kt:310](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L310)).
so unplugging headphones or disconnecting the active route pauses whichever
player is audible. `ExoPlayer` also sets `handleAudioBecomingNoisy(true)`.

the receiver is best-effort and is not a focus policy. focus behavior on both
paths is still unverified; device results for beta.10 are pending.

## queue ownership

the js queue is the only real queue today:

- queue items and `currentIndex` live in `queueStore`
  ([queueStore.ts:15](../packages/player/src/stores/queue/queueStore.ts#L15)).
- `goToNext` and `goToPrevious` move the index, emit a skip, stop the sound
  store and persist the queue
  ([navigation.ts:73](../packages/player/src/stores/queue/actions/navigation.ts#L73)).
- persistence writes `queue.items`, `queue.currentIndex`, `queue.playOrder` and
  `queue.playCursor` to `queue.json`
  ([persistence.ts:41](../packages/player/src/stores/queue/persistence.ts#L41)).

the native service has no queue. `MirrorPlayer.getState` exposes exactly one
media item built from the last metadata snapshot
([SonariumMediaService.kt:214](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L214)).
there is no native playlist, repeat mode or shuffle state.

the session callback deliberately intercepts next and previous and hands them to
js, because the queue lives in the webview. play, pause, seek and stop go
through the mirror player: with the native setting off they forward to js, with
it on they drive `ExoPlayer` directly.

- next commands dispatch `"next"`
- previous commands dispatch `"previous"`
- play and pause call `ExoPlayer.play` / `pause` or dispatch `"play"` /
  `"pause"` from `handleSetPlayWhenReady`
- seek calls `ExoPlayer.seekTo` or dispatches `"seek"` with the requested
  position from `handleSeek`
- stop dispatches `"pause"` and returns `RESULT_INFO_SKIPPED`

evidence: [SonariumMediaService.kt:317](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L317),
[SonariumMediaService.kt:255](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L255),
[SonariumMediaService.kt:264](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L264).

the bridge snapshot has two small mismatches worth knowing:

- `hasPrevious` is hardcoded `true`
  ([androidMediaBridge.ts:110](../packages/player/src/services/androidMediaBridge.ts#L110)).
- `hasNext` is `currentIndex < items.length - 1` or repeat-all
  ([androidMediaBridge.ts:111](../packages/player/src/services/androidMediaBridge.ts#L111)).

transport routing as currently wired:

| trigger | current route | reaches audible audio? |
| --- | --- | --- |
| notification or lock screen next/previous | media session callback -> `dispatch` -> `actionListener` -> `__NUCLEAR_MEDIA_ACTION__` -> js queue | yes, js changes the item and the webview resolves/plays it |
| notification or lock screen play/pause | notification action factory -> media session -> `MirrorPlayer.handleSetPlayWhenReady` -> `ExoPlayer` in native mode, otherwise dispatch `"play"` / `"pause"` -> js | yes, through the native player or the webview player |
| service intent `ACTION_PLAY` / `ACTION_PAUSE` | `onStartCommand` -> `dispatch` -> js | only the fallback notification path uses these intents; the custom provider uses the session action factory |
| lock-screen seek | media session -> `MirrorPlayer.handleSeek` -> `ExoPlayer.seekTo` in native mode, otherwise dispatch `"seek"` -> js | yes, through the native player or the webview player |
| physical keyboard media keys | `KeypadNavigation` -> `playbackManager` / queue | yes, when the webview receives keydown |
| notification dismiss | delete intent `ACTION_STOP` -> dispatch pause and shutdown | pauses js audio and removes the service |

evidence for the notification action factory:
[SonariumMediaService.kt:914](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L914).
the fallback service-intent actions only run when `actionFactory` or
`mediaSession` is null, which the custom provider does not do
([SonariumMediaService.kt:925](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L925)).

## recovery behavior

### stream expiry

a candidate is expired when:

- its url has an `expire` parameter and now is past that timestamp minus 60
  seconds, or
- its recorded resolution time is older than the stream expiry setting, default
  30 minutes.

evidence: [streamingHost.ts:108](../packages/player/src/services/streamingHost.ts#L108).
`hasFreshStream` combines a present stream, a resolution timestamp and the
expiry check
([streamingHost.ts:133](../packages/player/src/services/streamingHost.ts#L133)).

### resolution and candidate fallback

resolution order:

1. a finished download, served from the local loopback stream server, with its
   replaygain tags merged into the track if present
   ([streamResolution.ts:37](../packages/player/src/services/streamResolution/streamResolution.ts#L37)).
2. a local, blob, data, file, tauri or asset url
   ([streamResolution.ts:123](../packages/player/src/services/streamResolution/streamResolution.ts#L123)).
3. provider candidates in order. a failed candidate is removed and the next is
   tried recursively
   ([streamResolution.ts:184](../packages/player/src/services/streamResolution/streamResolution.ts#L184)).
4. no provider, no candidates or all candidates failed marks the item as error
   ([streamResolution.ts:150](../packages/player/src/services/streamResolution/streamResolution.ts#L150)).

on a playback error, `playbackManager.sourceFailed`:

- treats 403, forbidden, format error, media element error, network and
  unsupported src as stale-stream signals, then emits `streamSourceInvalid`
  ([playbackManager.ts:218](../packages/player/src/services/playback/playbackManager.ts#L218)).
- if more than one candidate exists, removes the failed head candidate and keeps
  the pending play request
  ([playbackManager.ts:231](../packages/player/src/services/playback/playbackManager.ts#L231)).
- otherwise stops playback and marks the item as error
  ([playbackManager.ts:240](../packages/player/src/services/playback/playbackManager.ts#L240)).

`useStreamRecovery` listens for `streamSourceInvalid`, allows two attempts per
item, throws away the candidate list and resolves fresh streams, and carries the
current position into the retry
([useStreamRecovery.ts:10](../packages/player/src/hooks/useStreamRecovery.ts#L10),
[streamResolution.ts:170](../packages/player/src/services/streamResolution/streamResolution.ts#L170)).
auto-play is preserved only when the sound store was playing or a play request
was pending.

there is also a premature-eof guard: if playback ends well before the reported
duration, it retries the same item once before advancing
([playbackManager.ts:160](../packages/player/src/services/playback/playbackManager.ts#L160)).

### native errors

on the native path, `ExoPlayer.Listener.onPlayerError` emits an `error` event
over `__NUCLEAR_NATIVE_PLAYBACK__`, and `NativeSound` passes the message to the
same `sourceFailed` path as `<audio>`, so candidate fallback and recovery still
apply
([SonariumMediaService.kt:441](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L441),
[NativeSound.tsx:97](../packages/player/src/components/NativeSound.tsx#L97)).
on the default path errors come from the webview `<audio>` element. device
behavior for the native error path is pending.

## known gaps

| id | gap | impact | evidence |
| --- | --- | --- | --- |
| g1 | audible audio is webview-owned by default; the media session is only a mirror | on the default path playback and system transport both stop if the webview is suspended or killed | [SoundProvider.tsx:115](../packages/player/src/components/SoundProvider.tsx#L115), [SonariumMediaService.kt:234](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L234) |
| g2 | system play/pause/seek round-trip through the webview by default, and next/previous always do | default controls only work while the webview and `actionListener` are alive; native mode handles play/pause/seek in the service | [SonariumMediaService.kt:761](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L761), [MainActivity.kt:186](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt#L186) |
| g3 | native service has no playlist | next/previous cannot be handled natively; they must round-trip through js | [SonariumMediaService.kt:214](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L214) |
| g4 | `hasPrevious` is always true | previous control can be shown when there is no previous item | [androidMediaBridge.ts:110](../packages/player/src/services/androidMediaBridge.ts#L110) |
| g5 | service starts only when the snapshot says playing | a paused metadata update does not create a session or notification | [SonariumMediaService.kt:101](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L101) |
| g6 | audio focus belongs to the webview on the default path | focus loss and gain during calls follow webview/chromium behavior and are unverified; native mode requests focus but is untested | [SonariumMediaService.kt:358](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L358) |
| g7 | session position is extrapolated from the last snapshot | on the default path progress can drift; the native path updates it every 500 ms but it is still snapshot-derived | [SonariumMediaService.kt:354](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L354) |
| g8 | dsp and replaygain are attached to the web audio graph | they cannot process output from a native playback path | [mobileEnhancements.ts:513](../packages/player/src/services/mobileEnhancements.ts#L513) |
| g9 | native playback is opt-in and single-item | no gapless, no native queue, and the webview dsp is bypassed | [NativeSound.tsx:17](../packages/player/src/components/NativeSound.tsx#L17) |
| g10 | the native playback path has no device test | ready/ended/position/error handling is unverified on hardware | [MainActivity.kt:184](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt#L184) |
| g11 | no service state persistence and no resume | process death loses the source and position; the restored queue is paused | [SonariumMediaService.kt:83](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt#L83), [persistence.ts:82](../packages/player/src/stores/queue/persistence.ts#L82) |
| g12 | the default path relies on forcing the webview resumed | nonstandard lifecycle workaround, device behavior varies by oem | [MainActivity.kt:194](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt#L194) |
| g13 | no android instrumentation tests | service, notification, media session and usb paths are untested in ci | [ci.yml:40](../.github/workflows/ci.yml#L40) |

## migration checklist

the order matters. each phase should be shippable behind a flag until the last
one. the experimental engine in beta.10 covers the flag wiring, one native
source, volume, seek and the event path. the rest is open.

### phase 0: freeze and measure

- [ ] add unit tests for the bridge snapshot: item id, playing state,
      has-previous, has-next, duration and artwork selection.
- [ ] add unit tests for queue-to-media-item translation before any native queue
      exists.
- [ ] record baseline device behavior: notification play/pause, lock-screen
      seek, headphone unplug, bluetooth avrcp, process death, restored queue.
- [ ] decide the dsp answer: native audio processor, sink-level gain, or an
      explicit feature loss for native playback.

### phase 1: make exoplayer audible

- [x] wire `NativeSound` into `SoundProvider` behind `core.playback.nativeAudio`.
- [ ] send `playbackSetSource` for every resolved source, including local
      loopback urls, hls and blob urls.
- [ ] verify exoplayer handles the same source set as the webview path: m4a,
      webm/opus, hls, fmp4 and local http.
- [x] keep the webview `<audio>` path intact as the rollback until phase 5.

### phase 2: move the queue

- [ ] build media3 `MediaItem`s from `queueStore` items, with a stable
      `mediaId` that maps back to the js queue item id.
- [ ] load the whole playlist into exoplayer instead of one item.
- [ ] move repeat and shuffle to media3, or keep js as the order authority and
      rebuild the playlist on every order change. pick one and document it.
- [ ] remove the next/previous interception in `sessionCallback` once the
      native playlist is authoritative.
- [ ] make `hasPrevious` and `hasNext` derive from the native playlist.

### phase 3: move playback state and position

- [ ] make `player.currentPosition` the only playback clock. js may interpolate
      for rendering, but must resync on player events.
- [ ] send `playbackState`, `isPlaying`, `positionMs`, `durationMs`,
      `mediaItemId` and `playbackError` from the service to js.
- [ ] make seek a single path: ui -> bridge -> `player.seekTo`; native session
      seek -> js mirror.
- [ ] delete the bridge's wall-clock seek-drift heuristic once the player owns
      the clock
      ([androidMediaBridge.ts:118](../packages/player/src/services/androidMediaBridge.ts#L118)).

### phase 4: decide dsp and replaygain

- [ ] if native dsp is required, port the chain to a media3 audio processor:
      replaygain, preamp, bass shelf, five-band eq, loudness, limiter.
- [ ] if native dsp is not required, gate the dsp panel off for native playback
      and state the loss in the ui and in `docs/audio-support.md`.
- [ ] keep replaygain tag reading in js, but apply the linear gain in the native
      pipeline or hand the computed gain to the service.
- [ ] do not claim bit-perfect output. native media3 output still goes through
      android mixing unless a separate exclusive output path is built.

### phase 5: recovery and persistence

- [ ] map `PlaybackException` to the existing js candidate fallback instead of
      only emitting an event.
- [ ] persist current item id and position. on cold start, rebuild the playlist
      and restore paused at that position.
- [ ] define service restart behavior. if playback should survive process death,
      persist enough state and return a sticky start result; if not, document
      that playback stops with the process.
- [ ] keep the two-attempt recovery limit and the fresh-candidate rule.

### phase 6: system surfaces

- [ ] notification play/pause, previous and next must all target the same
      player. verify with the notification, lock screen, bluetooth headset and
      android auto/watch if available.
- [ ] add notification progress from the player clock, or explicitly omit it.
- [ ] verify `POST_NOTIFICATIONS` denial still leaves a working foreground
      service and an in-app fallback.
- [ ] verify noisy-route pause reaches the audible player, not an idle one.

### phase 7: remove the old path

- [ ] remove the webview `<audio>` playback path once native playback has
      covered local files, downloads, hls, fmp4, bluetooth and background.
- [ ] remove or repurpose `NativeSound` and the unused bridge methods.
- [x] update `docs/wiki/Playback.md` for the default path and the experimental
      native option.
- [ ] add instrumentation coverage for the service, media session and
      notification before calling the migration done.

definition of done: one audible player, one playback clock, one queue authority,
and system transport controls that cannot drift from the in-app controls.

## key files

- [SonariumMediaService.kt](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/SonariumMediaService.kt)
- [MainActivity.kt](../packages/player/src-tauri/gen/android/app/src/main/java/com/sonarium/app/MainActivity.kt)
- [SonariumAndroidBridge.kt](../packages/player/src-tauri/gen/android/app/src/github/java/com/sonarium/app/SonariumAndroidBridge.kt)
- [androidMediaBridge.ts](../packages/player/src/services/androidMediaBridge.ts)
- [NativeSound.tsx](../packages/player/src/components/NativeSound.tsx)
- [SoundProvider.tsx](../packages/player/src/components/SoundProvider.tsx)
- [playbackManager.ts](../packages/player/src/services/playback/playbackManager.ts)
- [streamResolution.ts](../packages/player/src/services/streamResolution/streamResolution.ts)
- [queue persistence](../packages/player/src/stores/queue/persistence.ts)
