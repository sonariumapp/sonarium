# android 14 to 17 support

this note covers Android 14 (API 34), Android 15 (API 35), Android 16
(API 36) and Android 17 (API 37) for the Android app in
`packages/player/src-tauri/gen/android`. The app still ships `minSdk 27`,
`compileSdk 36` and `targetSdk 36`. `android-37` is not installed in the local
SDK (installed platforms: `android-27`, `android-28`, `android-36`), so the
target stays 36 and Android 17 runs in compatibility mode for target 36
behaviors.

## support matrix

| android | api | status in this tree | notes |
| --- | --- | --- | --- |
| 14 | 34 | built and audited, no hardware run | foreground media service type and permission, notification permission, audio media permission, receiver export flags, immutable pending intents |
| 15 | 35 | built and audited, no hardware run | 16 KB page size libs and zip alignment, edge-to-edge and cutout mode, media playback foreground service, predictive back opt-in |
| 16 | 36 | built and audited, no hardware run | edge-to-edge opt-out is gone, predictive back is on by default, local network permission is not needed while targeting 36, 16 KB ELF alignment avoids compatibility mode |
| 17 | 37 | daily driver reports on Nord `3b9e5721`; not run by this audit | background audio hardening is met by the media playback foreground service, loopback and LAN stay under target 36 rules, local network permission becomes mandatory only after targeting 37 |

no android 14, 15 or 16 device or emulator run is claimed here. the 1.0.9
phone checks were on Android 17 (Nord `3b9e5721`), and the Android 14 to 16
items below are verified by code inspection, packaging checks and JVM tests
only.

## android 14 (api 34)

- `AndroidManifest.xml` declares `FOREGROUND_SERVICE`,
  `FOREGROUND_SERVICE_MEDIA_PLAYBACK` and
  `foregroundServiceType="mediaPlayback"` on `SonariumMediaService`.
  `SonariumMediaService` passes
  `ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK` to `startForeground`
  on Android 10+, and catches background-start failures so the WebView does
  not show a false playing state.
- `POST_NOTIFICATIONS` is requested by `MainActivity` only when the UI asks.
  A denied permission keeps audio running; the media notification controls
  may be hidden until the user grants it. `READ_MEDIA_AUDIO` is requested only
  by the local music scan; `READ_EXTERNAL_STORAGE` stays capped at API 32.
  Partial photo/video access does not apply to audio. The permission branches
  live in `AndroidVersionSupport`.
- Context receivers use `ContextCompat.registerReceiver(...,
  RECEIVER_NOT_EXPORTED)` in `MainActivity` and
  `RECEIVER_NOT_EXPORTED` on API 33+ in `SonariumMediaService`. The manifest
  components all declare `android:exported` explicitly, and `PendingIntent`s
  use `FLAG_IMMUTABLE`.
- Notification content intents go directly to `MainActivity` or the media
  foreground service, with no activity trampoline. No manifest receiver has
  an implicit-intent launch path.

## android 15 (api 35)

- Native libraries: `app/build.gradle.kts` pins NDK `28.2.13676358` (r28c,
  the same version used by CI) and sets `jniLibs.useLegacyPackaging = false`
  so AGP 8.11 stores shared libraries uncompressed with 16 KB zip alignment.
  NDK r28 builds 64-bit libs with 16 KB ELF alignment by default.
- `scripts/check-apk.mjs` now verifies all `PT_LOAD` segments in 64-bit
  libraries are aligned to at least 16 KB (`arm64-v8a` and `x86_64`) and that
  every `.so` entry is stored uncompressed on a 16 KB zip boundary.
  `armeabi-v7a` stays on 4 KB alignment because Android's 16 KB page-size
  devices are 64-bit only; the script still checks that its LOAD segments are
  at least 4 KB aligned.
- Edge-to-edge is already enabled with `enableEdgeToEdge()`,
  `WindowCompat.setDecorFitsSystemWindows(window, false)` and transparent
  system bars. The UI uses `viewport-fit=cover` and `env(safe-area-inset-*)`.
  `res/values-v31/themes.xml` now sets
  `android:windowLayoutInDisplayCutoutMode="always"` for non-floating windows,
  matching the Android 15 edge-to-edge requirement.
- `mediaPlayback` is not one of the `dataSync` or `mediaProcessing` foreground
  service types that get the 6 hour timeout and `Service.onTimeout`, and the
  app has no `BOOT_COMPLETED` receiver or `SYSTEM_ALERT_WINDOW` permission.
  Audio focus requests run from the top app or the media foreground service.
- Predictive back is opted in with
  `android:enableOnBackInvokedCallback="true"`; `MainActivity` handles back
  through `OnBackPressedCallback`. The web UI history back is asynchronous, so
  there is no custom predictive progress preview, but back navigation itself
  is migrated off `onBackPressed`.

## android 16 (api 36)

- Edge-to-edge opt-out was removed in the manifest and code; the activity
  already draws under the bars and applies insets in the WebView UI.
- Predictive back is on by default for target 36. The manifest opt-in and
  `OnBackPressedCallback` path above are kept; `MainActivity` does not rely on
  `onBackPressed` or `KEYCODE_BACK`.
- Local network permission: Android 16 introduced local network protection as
  an opt-in test (via the `RESTRICT_LOCAL_NETWORK` compat flag and
  `NEARBY_WIFI_DEVICES`), and Android 17 makes `ACCESS_LOCAL_NETWORK` mandatory
  for apps targeting 37. The official guidance is not to declare or request
  `ACCESS_LOCAL_NETWORK` while targeting 36 or lower, because `INTERNET`
  grants local network access for those apps and loopback is exempt. The
  manifest therefore does not declare it, and Sonarium Jam's loopback listener
  and same-LAN access keep working under target 36 rules. Raising `targetSdk`
  to 37 later requires declaring and requesting the runtime permission before
  LAN connections, while loopback remains exempt.
- The 16 KB compatibility mode dialog does not apply because `libapp_lib.so`
  is 16 KB aligned; `android:pageSizeCompat` is not set.
- Large-screen orientation, resizability and aspect-ratio restrictions are
  ignored on sw600dp+ displays. The app has no orientation lock, and
  `MainActivity` already handles orientation and screen size configuration
  changes.
- Broadcast priority ordering is no longer global. No receiver in the app
  uses `android:priority` or ordered broadcasts. The app does not use
  `JobScheduler` or `WorkManager`.
- Intent redirection hardening does not affect the app: it launches explicit
  settings intents and a text share chooser, not nested sub-intents.

## android 17 (api 37)

- Background audio hardening applies to all apps running on Android 17: the
  audio framework requires a visible activity or a foreground service that is
  not `SHORT_SERVICE`, and target 37 adds a while-in-use requirement for
  background playback. Sonarium uses Media3 `MediaSessionService` and starts
  the `mediaPlayback` foreground service before starting playback; the service
  is started while the app is visible or from a notification, widget or media
  button action, which qualifies for while-in-use. Keep the service alive
  during transient focus/buffering interruptions under 10 minutes and stop it
  when playback truly ends. `SonariumMediaService` is owned by the Auto
  changes; verify its pause and focus detach timers against this rule on
  hardware.
- Local network access is blocked by default only for apps targeting 37.
  Since the app targets 36, LAN servers and Sonarium Jam keep working;
  loopback (`127.0.0.1`) is exempt from the permission in all cases. Android
  17 blocks cross-profile loopback traffic, which does not affect Sonarium's
  same-profile local stream proxy.
- `usesCleartextTraffic` is planned for deprecation in a future release. The
  app already ships `network_security_config.xml` that limits cleartext to
  `127.0.0.1` and `localhost`; the manifest placeholder remains for the debug
  build. Keep new cleartext exceptions in the network security config.
- `MainActivity` handles orientation and screen-size configuration changes, so
  the Android 17 IME rotation visibility change applies to that handled path;
  the existing `adjustResize` behavior is unchanged.
- Widget updates and memory limits target Android 17 behaviors for apps
  targeting 37; the app stays at target 36 and its widget artwork is already
  capped by `DeviceTierPolicy`, so no target 37 widget memory change is needed
  yet.

## device test steps

These steps are for a debug build (`com.sonarium.app.debug`). Do not run
destructive data wipes on a personal device; use a test profile or emulator.

1. Confirm the OS and page size:
   `adb shell getprop ro.build.version.sdk`,
   `adb shell getprop ro.build.version.release`,
   `adb shell getconf PAGE_SIZE` (must print `16384` on a 16 KB device).
2. Packaging check on the release APK:
   `node scripts/check-apk.mjs Sonarium-release.apk --no-budget` must print
   passing `ELF page alignment` and `native libraries 16 KB zip alignment`
   checks. `zipalign -c -P 16 -v 4 Sonarium-release.apk` is the platform
   cross-check.
3. Android 14 permissions and foreground service: clear app data on a test
   profile, launch, deny notifications, play a track and verify audio and the
   lock screen/shade media notification behavior. Check
   `adb shell dumpsys package com.sonarium.app.debug | grep -E
   "POST_NOTIFICATIONS|READ_MEDIA_AUDIO|FOREGROUND_SERVICE"` and
   `adb shell dumpsys activity services com.sonarium.app.debug | grep
   SonariumMediaService`. Scan local music with the audio permission denied
   and then granted.
4. Android 14/15 background start: put the app in the background (HOME) and
   try starting playback only from media button, notification, widget and the
   visible app. A background-only start must fail cleanly without a false
   playing UI; notification and widget controls must still enter the
   foreground service.
5. Android 15/16 edge-to-edge: on gesture and 3-button navigation with a
   cutout device, check the top bar, bottom nav, dialogs and Now Playing
   sheet against the status bar, cutout and navigation bar in light and dark
   themes. Rotate and resize in split screen on a large screen.
6. Android 15 16 KB: boot an Android 15 16 KB emulator image, verify
   `getconf PAGE_SIZE` is `16384`, install the universal APK, play local,
   streaming and YouTube audio, open Album/Artist/Playlist artwork, run the
   widget and check no `dlopen`/linker error appears in `adb logcat`.
7. Android 15/16/17 predictive back: with gesture navigation and 3-button
   long-press, go back through nested UI and history, confirm UI back works
   and root back moves the task to the background without a crash.
8. Android 16/17 local network and Jam: enable Jam in loopback mode and
   connect from the same device; then enable LAN mode and pair from another
   device on the same Wi-Fi. On Android 16 opt-in testing, only enable
   `adb shell am compat enable RESTRICT_LOCAL_NETWORK <package>` if you also
   plan to test the future permission path; the current target 36 manifest
   does not declare `NEARBY_WIFI_DEVICES` or `ACCESS_LOCAL_NETWORK`. Disable
   it with `am compat disable RESTRICT_LOCAL_NETWORK <package>` afterward.
9. Android 17 background audio hardening: with the screen off, verify audio
   continues, focus loss pauses/resumes, and track transitions keep one
   foreground service. Check
   `adb shell cmd audio set-enable-hardening enable` (then `disable`) and
   `adb logcat | grep AudioHardening`; failures logged with `level: full` or
   `level: partial` mean the foreground service was not active or did not
   qualify for while-in-use.
10. Android 17 rotation keyboard: focus a text field, rotate with and without
    a hardware keyboard, and confirm the WebView keyboard state is usable.
    Check `adb shell dumpsys activity services` and `adb logcat` for crashes
    or ANRs after each pass.

## follow-ups for target 37

- install `android-37` platform and build-tools, then raise `compileSdk` and
  `targetSdk` in one change after the device passes above
- declare `android.permission.ACCESS_LOCAL_NETWORK` in the manifest only in
  that same change, add a runtime request for LAN hosts in the bridge and JS,
  keep loopback exempt, and test denial with `RESTRICT_LOCAL_NETWORK`
- re-check `SonariumMediaService` while-in-use behavior and transient pause
  handling against Android 17 background audio hardening
- keep the universal `arm64-v8a` + `armeabi-v7a` APK and the 16 KB checks in
  `scripts/check-apk.mjs`; 32-bit stays 4 KB aligned
