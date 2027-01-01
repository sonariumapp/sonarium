# miui 14, hyperos and android 13 support

1.0.10 work in progress (not released). current published release is 1.0.9.

this note covers MIUI 14 on Android 13 (API 33), including the Xiaomi Redmi
Note 10S (`MIUI Global 14.0.11`, `TP1A.220624.014`). HyperOS detection shares
the same path; the optional HyperOS island notification remains planned, not
implemented.

## what the app does

### android 13 runtime permissions

- `POST_NOTIFICATIONS` is no longer requested blindly at activity start.
  `MainActivity` exposes explicit request methods and the WebView triggers them
  from the UI. the shell shows a one-time toast on launch and a persistent row
  in the Downloads drawer while notifications are missing. the first tap asks
  Android for the permission; after denial the row switches to "Notifications
  are blocked" and opens the app notification settings page for regranting.
- `READ_MEDIA_AUDIO` is requested only when the user taps Scan for local music.
  `useLocalLibraryScan` checks `hasLocalAudioPermission()` first, requests the
  permission when missing, and offers an app settings shortcut after denial.
  Android 13 no longer asks for `READ_EXTERNAL_STORAGE`; that permission stays
  capped at API 32.
- native permission results are sent back to the WebView through
  `window.__SONARIUM_PERMISSION_RESULT__`, and every check is repeated on
  `focus` / `visibilitychange` so the drawer does not keep stale state after
  returning from system settings.

### foreground media service

- the manifest declares `FOREGROUND_SERVICE`,
  `FOREGROUND_SERVICE_MEDIA_PLAYBACK` and the service uses
  `foregroundServiceType="mediaPlayback"`. `startForeground` passes
  `FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK` on Android 10+ and catches
  background-start failures so the WebView does not show a false playing state.
- the playback service owns the partial wake lock, keeps WebView timers
  running in the background, and keeps the Media3 session / notification
  channel (`sonarium_playback`) alive while paused for audio focus. a denied
  notification permission does not stop playback, but it can hide the
  notification controls, which is why the drawer row exists.

### xiaomi / miui / hyperos detection and settings

- `MiuiSupport.kt` is a pure Kotlin helper that detects Xiaomi, Redmi and POCO
  from `Build.MANUFACTURER` / `Build.BRAND` and reads `ro.miui.ui.version.*`
  and `ro.mi.os.version.*` through `VendorSettingsLauncher`. no property read
  or vendor check is done in UI code.
- the bridge exposes `getVendorInfo()` (JSON), `openAutostartSettings()`,
  `openMiuiBatterySettings()`, `openNotificationSettings()` and
  `openAppSettings()`. targets are tried in order and checked with
  `resolveActivity` before `startActivity`; a missing or renamed MIUI activity
  falls back to Android app details instead of crashing.
- MIUI security center targets: `AutoStartManagementActivity` with
  `miui.intent.action.OP_AUTO_START`, the implicit action, the permissions
  editor with `extra_pkgname`, and `HiddenAppsConfigActivity` with
  `package_name` / `package_label` for battery saver. the manifest queries
  `com.miui.securitycenter` so Android 11+ package visibility allows the
  check.
- the Downloads drawer shows the Xiaomi guide row with the detected label
  (`MIUI 14.0`, `HyperOS ...`, or `Xiaomi`). opening it shows the
  dontkillmyapp guide. if strict offline mode is on or the request fails,
  `dontkillmyapp.com/api/v2/xiaomi.json` falls back to built-in steps for
  autostart, battery saver and recent-app locking; Redmi and POCO map to the
  same `xiaomi` guide. for detected MIUI/Xiaomi devices the dialog also has
  direct Autostart settings and Battery settings buttons.

## hyperos island (planned)

HyperOS 3 ships a "super island" notification surface. it is vendor-specific
and optional: the standard Media3 notification already covers the lock screen,
notification shade, Bluetooth and headset controls on every Android device.

if implemented, an island module would:

- detect HyperOS (`ro.mi.os.version` / manufacturer) and only then register a
  custom notification layout
- mirror the same playback state the media session already has: title, artist,
  artwork, play/pause, next/previous, position
- fall back silently to the standard notification on any other ROM, or when the
  island API changes
- be opt-in and off by default, with no new data source, no custom service,
  no second player and no extra permissions
- require a real HyperOS 3 device test before shipping

`ginozza/Atomic` (AGPL-3.0, same upstream mobile base) has a working
implementation in `HyperIslandNotificationManager.kt` and `layout_island_*.xml`.
it is a useful reference for the notification extras and receiver, not code to
copy blind.

## what is not changed

- no custom HyperOS island layout or second notification surface. the standard
  Media3 notification covers lock screen, shade, Bluetooth and headset
  controls. MIUI theme/notification styling is left to the system.
- no new playback service, audio focus path or foreground service type. audio
  focus, call pausing and noisy-route handling keep their existing behavior.
- no claim of hardware testing is made here. the changes were verified by code
  review, vitest helpers and JVM unit tests only; a Redmi Note 10S run is still
  required before calling MIUI 14 verified on hardware.

## redmi note 10s (android 13) verification steps

run a debug build from the main agent build flow, then on the device:

1. confirm the device and package:
   `adb devices`, `adb shell getprop ro.build.version.release`,
   `adb shell getprop ro.miui.ui.version.name`,
   `adb shell dumpsys package com.sonarium.app.debug | grep -E
   "POST_NOTIFICATIONS|READ_MEDIA_AUDIO|READ_EXTERNAL_STORAGE|FOREGROUND_SERVICE"`.
2. fresh install permission flow: clear app data, launch, allow the battery
   prompt if shown, deny the notification prompt or the drawer row. play a
   track and verify playback still runs, then open Downloads and check the
   "Allow notifications" or "Notifications are blocked" row. tap it, deny,
   confirm the row switches to blocked, tap again and confirm MIUI app
   notification settings opens. allow notifications and confirm the media
   notification with play/pause/next/previous appears in the shade and lock
   screen.
3. local music flow: put audio files in the device music folder, open
   Downloads > Scan with the music/audio permission denied. confirm the
   permission dialog and guidance toast appear, allow access, tap Scan again
   and confirm tracks are found and play through the local stream server.
   deny once to confirm the toast Settings shortcut opens app details.
4. MIUI background settings: from the Downloads drawer open the Xiaomi guide
   row, verify the local/online guide renders, then use Autostart settings and
   Battery settings. check they open MIUI Security pages on this build or fall
   back to app details. set Autostart on and Battery saver to No restrictions,
   lock the app in recents.
5. background and screen off: start playback, turn the screen off and leave
   the phone idle for 10 minutes. verify audio continues, lock screen controls
   work, and
   `adb shell dumpsys activity services com.sonarium.app.debug | grep SonariumMediaService`
   still shows the foreground service. repeat after opening YouTube or another
   player and starting a call to confirm pause and resume behavior.
6. memory and widget: place the home screen widget, switch several albums and
   check cover art updates. watch
   `adb shell dumpsys meminfo com.sonarium.app.debug | grep TOTAL` stay stable;
   remember the device has 6 GB RAM so the standard artwork tier is expected.
7. strict offline and theme: enable strict offline mode, verify the Xiaomi
   guide still opens with built-in steps and no network call is logged. switch
   system dark mode and confirm status/navigation bars and edge-to-edge padding
   remain readable in both themes.
