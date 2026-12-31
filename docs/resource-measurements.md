# resource measurements

historical baseline measured on the maintainer's OnePlus Nord N10 5G, Android
17 (API 37), 1080x2400, build `1.0.0-beta.6` (versionCode 1000011), debug APK.
newer debug numbers are in [performance.md](performance.md); release build
measurements are still pending.

these are debug-build numbers and include the WebView, debug symbols and
dev tooling. do not treat them as release benchmarks.

## startup

cold start via `adb shell am start -W`:

- `LaunchState: COLD`
- `TotalTime: 749 ms`
- `WaitTime: 755 ms`

the launch theme now uses the sonarium background and an Android 12 splash
icon, so the pre-WebView frame is not white.

## memory

`adb shell dumpsys meminfo`:

- app process PSS: about 237 MB, RSS about 361 MB
- WebView sandbox process PSS: 261 to 295 MB depending on the sample
- combined foreground PSS: about 500 MB in this debug build

the webview dominates. the app process itself is mostly code, Dalvik and
graphics memory; the queue and UI isolate playhead updates so the shell does
not re-render four times a second.

no post-change memory measurement has been recorded yet. rerun the benchmark
on the same device and build type before comparing numbers.

## cache and app data

`adb shell run-as com.sonarium.app.debug du`:

- `cache`: about 68 KB after the first launch (WebView code cache)
- `databases`: about 180 KB (history)
- `plugins`: about 64 KB
- `app_webview`: about 266 KB
- `files`: about 7.5 KB

downloads live under the app's private `downloads` directory and were empty
during this measurement. there is no automatic eviction policy yet; deleting
a download is manual.

## battery

not measured over a full discharge. the app uses a foreground media service
and a partial wake lock while it is alive, plus the standard Android media
session. a real battery number needs a 30 to 60 minute screen-off run on a
release build; this is a manual device check in
[device-testing.md](device-testing.md), not a claimed figure.

## low-end devices

no low-RAM, armv7 or Android 8.1/9/10/11 device measurements are recorded yet.
the low-end policy bounds (device tier, 32 MiB low-RAM cache budget, plugin
concurrency 1, 300 px artwork cap, 192 px widget artwork) are code-level
settings listed in `docs/performance.md`; run `scripts/perf-benchmark.py` on
real hardware and label the build type before comparing them.

## what this means

- the webview memory cost is the main lower-end risk, not the Rust service
- startup is under a second on this device
- cache is small; the real storage cost is downloaded music
- release builds should be measured again before publishing numbers
