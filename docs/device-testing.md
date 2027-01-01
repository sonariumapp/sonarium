# Sonarium scripts: device testing

release-testing suite for the Android debug build of Sonarium. It drives the
installed app through `adb` and the debug WebView DevTools protocol, and writes
a JSON report per device. The older `scripts/heavy-test.py` navigation/soak
harness is also in the repo, but the light/heavy profiles below are the
current release checks.

## requirements

- `adb` on `PATH` (or set `$ADB`) with one or more devices in `device` state
- Python 3.10+
- [`websocket-client`](https://pypi.org/project/websocket-client/) for WebView
  CDP. On this machine it is already installed in the dedicated venv:

```sh
/tmp/opencode/venv-android/bin/python3 scripts/sonarium-light.py
```

If the package is missing, the scripts exit with a clear dependency error and
tell you to install it or use that venv.

- a **debug** Android build (`com.sonarium.app.debug` by default). Release
  builds do not expose the WebView devtools socket; the suite fails clearly
  instead of silently skipping browser checks. Override the package with
  `--package <id>` if needed.

## usage

```sh
# lightweight/fast release torture: about 30-60 seconds per device
/tmp/opencode/venv-android/bin/python3 scripts/sonarium-light.py

# full release torture
/tmp/opencode/venv-android/bin/python3 scripts/sonarium-heavy.py

# explicit serial, or positional serials; --serial is repeatable
python3 scripts/sonarium-heavy.py --serial SERIAL
python3 scripts/sonarium-light.py SERIAL_A SERIAL_B

# skip a named test block
python3 scripts/sonarium-heavy.py --skip notification_media
```

With no serials the scripts auto-detect every connected device and run the
profile on each one. Reports are written to:

```
/tmp/opencode/sonarium-scripts/<serial>-<profile>.json
```

Each device finishes with a `PASS`/`FAIL` line plus a list of failures, and the
process exits nonzero when any check fails (exit `2` for setup errors such as
no device or missing `websocket-client`).

## android 8.1/9 (API 27/28)

The light and heavy profiles support Android 8.1 (API 27) and Android 9 (API
28) emulators. `scripts/sonarium/device.py` parses the legacy `dumpsys
media_session` numeric PlaybackState codes, the legacy `dumpsys audio`
`u/pid:<uid>/<pid> -- state:...` player lines and the API 27/28 `media volume
--stream 3 --get/--set` command when `cmd media_session` is unavailable.

Stock AOSP API 27 and API 28 emulator images ship very old system WebViews
(61 and 66 here). The app needs a current WebView: the Tauri opener inline
script uses optional chaining/nullish coalescing and the app bundle uses
top-level await, so stock images render a blank page. A test AVD can run with
a newer WebView provider (for example the pinned Chromium `com.android.webview`
x86_64 build from `holtdroid/chromium-builds`) installed after removing the
obsolete system WebView on a writable-system AVD. Use a 300 second or longer
test track so cold-start and restart checks do not race the end of the track.

```sh
# boot with a writable system partition, then replace the system WebView
emulator -avd sonarium_api28 -no-window -no-audio -no-boot-anim -gpu off \
  -no-snapshot -writable-system -memory 2048 -cores 4
adb root && adb remount
adb shell 'rm -rf /system/app/webview' && adb reboot
adb install webview-<version>-x86_64.apk
adb shell cmd webviewupdate set-webview-implementation com.android.webview
adb shell dumpsys webviewupdate | head -12
```

The raw stock-image failures and full run notes are kept with the maintainer's
release testing reports.

## 1.0.10 work in progress checks

not run yet for 1.0.10; add these to the device pass before release:

- Android 13+ notification permission row in Downloads, denial-to-settings
  flow, and local audio permission on Scan
- MIUI/HyperOS Xiaomi guide row, Autostart/Battery settings shortcuts and
  offline fallback (full steps in [miui14.md](miui14.md))
- legacy favorites/playlist/queue migration, automatic snapshot restore after
  missing/corrupt live data, manual Restore last snapshot, portable zip
  export/import with secret-shaped settings redacted, and encrypted SNRB1
  backup restore

## low-end and older Android checks

- run the light profile on an Android 8.1/API 27 and 9/API 28 emulator with a
  current WebView (stock 61/66 is too old), and on a low-RAM (1-2 GB) or armv7
  phone if one is available
- verify `html[data-performance='true']`, `data-device-tier`, capped dashboard
  shelves, no backdrop blur/marquee/vinyl animation, and that the performance
  mode toggle in Preferences still turns it off and stays off after restart
- verify the widget still updates and renders cover art (downscaled to 192 px
  on low-RAM), and that `dumpsys meminfo` does not grow while browsing
- no low-end hardware or armv7 run is recorded yet; note the device model,
  build type and API level in the report

## profiles

### light (`scripts/sonarium-light.py`)

- preflight: unlocked state note, installed package/version, media volume guard
- cold start and content ready budget (`< 15s`), native Media3 `PLAYING`,
  started audio track, UI icon/title sync
- media-key pause/resume with native/UI/audio sync and same-track check
- HOME background position advance and UI resync on return
- rapid 4x next burst settling, frame-gap check and UI title sync
- tokenized stream-server auth probe (`stream_server_port` +
  `stream_server_token` via Tauri from CDP, then `/local/nonexistent` with
  missing/wrong token -> `403`, correct token -> `404`; `/stream/not-base64`
  with correct token -> `400`)
- clean WebView console, crash/ANR scan, volume check, foreground restore

note: the suite treats generic `Sonarium` / `Playing|Paused` native media session metadata as valid because the media privacy shield is on by default in 1.0.10; the in-app UI still checks the real track title.

The light profile never runs backup restore or the force-stop/restart
persistence test. Cold start still starts from a stopped process so it is a
real cold start.

### heavy (`scripts/sonarium-heavy.py`)

runs the light coverage plus:

- app switch to Android Settings and back while playing
- optional screen-off media-key checks (`--screen-off`, auto-skipped with note
  otherwise)
- backup create and restore through the real app **Preferences** UI (menu ->
  Preferences pane, export passphrase dialog, `.snb` file input, restore
  passphrase dialog); wrong passphrase must be rejected before the correct one
  succeeds
- post-restore checks: old native playback stopped, UI/audio agree with native,
  console clean, pause/resume works
- force-stop and restart playback-position persistence
- MediaStyle media notification check
- repeated tokenized stream-server auth probe
- final console clean, crash/ANR scan and volume checks

## safety notes

- **volume guard**: media volume is read with `cmd media_session volume
  --stream 3 --get`. It must stay at `0/15` or `1/15` (`<= 1/15`). If it is
  higher at preflight, the suite lowers it to `1` and never raises it; the
  final check fails if the level is above `1/15` or above its starting value.
- **backup passphrase test**: the heavy profile uses a fixed test passphrase
  (`sonarium-device-test-passphrase`) and deliberately tries a wrong
  passphrase first. The test backup is created through the app's Android
  export path, so the app may leave a `sonarium-backup-*.snb` file in the
  device's `Downloads/Sonarium` folder. Do not use a real personal passphrase
  in device tests.
- **screen-off is opt-in**: screen-off media-key tests are skipped by default
  and reported with an auto-skip note. Pass `--screen-off` only on a device
  without a secure PIN/lock that could lock you out; the suite wakes and tries
  to dismiss the keyguard after the check, but cannot bypass a secure lock.
- **debug-only CDP**: WebView CDP requires a debuggable build. The suite
  attaches to the app's devtools socket through `adb forward`, invokes the
  stream server port/token from the Tauri bridge, and probes the loopback
  proxy from the host through a temporary forward. Auth is proven with real
  HTTP status codes; tokens are only stored as a short hash fingerprint in the
  report.
- **cleanup**: stay-awake (`svc power stayon true`), the notification status
  bar shade and CDP/ADB forwards are always restored in `finally`, even when a
  check fails.
- **no commits or device data wipes**: the suite does not clear app data or
  uninstall anything. Only force-stop is used for cold start and the explicit
  restart persistence test.
