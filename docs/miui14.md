# miui 14 and android 13 support

this note covers MIUI 14 on Android 13 (API 33), including the Xiaomi Redmi
Note 10S (`MIUI Global 14.0.11`, `TP1A.220624.014`). HyperOS detection shares
the same path; the optional HyperOS island notification remains planned in
`docs/xiaomi-hyperos.md`.

## what the app does

### android 13 runtime permissions

- `POST_NOTIFICATIONS` is no longer requested blindly at activity start.
  `MainActivity` exposes explicit request methods and the WebView triggers them
  from the UI. The shell shows a one-time toast on launch and a persistent row
  in the Downloads drawer while notifications are missing. The first tap asks
  Android for the permission; after denial the row switches to "Notifications
  are blocked" and opens the app notification settings page for regranting.
- `READ_MEDIA_AUDIO` is requested only when the user taps Scan for local music.
  `useLocalLibraryScan` checks `hasLocalAudioPermission()` first, requests the
  permission when missing, and offers an app settings shortcut after denial.
  Android 13 no longer asks for `READ_EXTERNAL_STORAGE`; that permission stays
  capped at API 32.
- Native permission results are sent back to the WebView through
  `window.__SONARIUM_PERMISSION_RESULT__`, and every check is repeated on
  `focus` / `visibilitychange` so the drawer does not keep stale state after
  returning from system settings.

### foreground media service

- The manifest declares `FOREGROUND_SERVICE`,
  `FOREGROUND_SERVICE_MEDIA_PLAYBACK` and the service uses
  `foregroundServiceType="mediaPlayback"`. `startForeground` passes
  `FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK` on Android 10+ and catches
  background-start failures so the WebView does not show a false playing state.
- The playback service owns the partial wake lock, keeps WebView timers
  running in the background, and keeps the Media3 session / notification
  channel (`sonarium_playback`) alive while paused for audio focus. A denied
  notification permission does not stop playback, but it can hide the
  notification controls, which is why the drawer row exists.

### xiaomi / miui detection and settings

- `MiuiSupport.kt` is a pure Kotlin helper that detects Xiaomi, Redmi and POCO
  from `Build.MANUFACTURER` / `Build.BRAND` and reads `ro.miui.ui.version.*`
  and `ro.mi.os.version.*` through `VendorSettingsLauncher`. No property read
  or vendor check is done in UI code.
- The bridge exposes `getVendorInfo()` (JSON), `openAutostartSettings()`,
  `openMiuiBatterySettings()`, `openNotificationSettings()` and
  `openAppSettings()`. Targets are tried in order and checked with
  `resolveActivity` before `startActivity`; a missing or renamed MIUI activity
  falls back to Android app details instead of crashing.
- MIUI security center targets: `AutoStartManagementActivity` with
  `miui.intent.action.OP_AUTO_START`, the implicit action, the permissions
  editor with `extra_pkgname`, and `HiddenAppsConfigActivity` with
  `package_name` / `package_label` for battery saver. The manifest queries
  `com.miui.securitycenter` so Android 11+ package visibility allows the
  check.
- The Downloads drawer shows the Xiaomi guide row with the detected label
  (`MIUI 14.0`, `HyperOS ...`, or `Xiaomi`). Opening it shows the
  dontkillmyapp guide. If strict offline mode is on or the request fails,
  `dontkillmyapp.com/api/v2/xiaomi.json` falls back to built-in steps for
  autostart, battery saver and recent-app locking; Redmi and POCO map to the
  same `xiaomi` guide. For detected MIUI/Xiaomi devices the dialog also has
  direct Autostart settings and Battery settings buttons.

## what is not changed

- No custom HyperOS island layout or second notification surface. The standard
  Media3 notification covers lock screen, shade, Bluetooth and headset
  controls. MIUI theme/notification styling is left to the system.
- No new playback service, audio focus path or foreground service type. Audio
  focus, call pausing and noisy-route handling keep their existing behavior.
- No claim of hardware testing is made here. The changes were verified by code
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
   prompt if shown, deny the notification prompt or the drawer row. Play a
   track and verify playback still runs, then open Downloads and check the
   "Allow notifications" or "Notifications are blocked" row. Tap it, deny,
   confirm the row switches to blocked, tap again and confirm MIUI app
   notification settings opens. Allow notifications and confirm the media
   notification with play/pause/next/previous appears in the shade and lock
   screen.
3. local music flow: put audio files in the device music folder, open
   Downloads > Scan with the music/audio permission denied. Confirm the
   permission dialog and guidance toast appear, allow access, tap Scan again
   and confirm tracks are found and play through the local stream server.
   Deny once to confirm the toast Settings shortcut opens app details.
4. MIUI background settings: from the Downloads drawer open the Xiaomi guide
   row, verify the local/online guide renders, then use Autostart settings and
   Battery settings. Check they open MIUI Security pages on this build or fall
   back to app details. Set Autostart on and Battery saver to No restrictions,
   lock the app in recents.
5. background and screen off: start playback, turn the screen off and leave
   the phone idle for 10 minutes. Verify audio continues, lock screen controls
   work, and
   `adb shell dumpsys activity services com.sonarium.app.debug | grep SonariumMediaService`
   still shows the foreground service. Repeat after opening YouTube or another
   player and starting a call to confirm pause and resume behavior.
6. memory and widget: place the home screen widget, switch several albums and
   check cover art updates. Watch
   `adb shell dumpsys meminfo com.sonarium.app.debug | grep TOTAL` stay stable;
   remember the device has 6 GB RAM so the standard artwork tier is expected.
7. strict offline and theme: enable strict offline mode, verify the Xiaomi
   guide still opens with built-in steps and no network call is logged. Switch
   system dark mode and confirm status/navigation bars and edge-to-edge padding
   remain readable in both themes.
