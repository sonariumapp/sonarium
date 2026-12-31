# performance and size tracking

this page covers the android performance regression tools: baseline profiles,
device startup/PSS benchmarks, and the release APK size/trimming checks in CI.
numbers only go here when they were measured; hardware numbers are tied to a
device model, build type and label.

## baseline profiles

- rules live in
  `packages/player/src-tauri/gen/android/app/src/main/baseline-prof.txt`
- the rules cover the startup path (`MainActivity`, generated `TauriActivity` /
  `WryActivity`, the Tauri `Rust` bridge and the WebView client) and the
  playback/UI path (`SonariumMediaService`, `SonariumAndroidBridge` transport
  calls and the widget provider)
- `androidx.profileinstaller:profileinstaller:1.4.0` is an explicit dependency
  in `app/build.gradle.kts`; AGP merges the app rules with dependency AAR
  profiles and packages them as `assets/dexopt/baseline.prof`
- rules are hand-authored from the current Kotlin descriptors, not generated
  with Macrobenchmark. update them when those classes or methods are renamed
  and replace them with a device-generated profile if macrobenchmark is added
  later
- `scripts/check-apk.mjs` fails when a release APK is missing
  `assets/dexopt/baseline.prof` or the profileinstaller runtime marker, so a
  broken profile merge cannot ship silently

to check the packaging locally:

```sh
unzip -l path/to/Sonarium-release.apk | grep -E 'baseline\.prof|profileinstaller'
node scripts/check-apk.mjs path/to/Sonarium-release.apk
```

profile installation is handled by profileinstaller on the device. after a
fresh install and a couple of launches/backgroundings, check logcat for the
`ProfileInstaller` tag if verifying installation on hardware. don't claim a
startup win from profile rules until before/after benchmarks were run.

## device startup and PSS benchmark

`scripts/perf-benchmark.py` is a repeatable adb-only benchmark for startup
time and memory. it measures per round:

- cold start via `am force-stop` + `am start -W` (`TotalTime`, `WaitTime`,
  `LaunchState`); on Android 17 the output can omit `TotalTime`, so the
  script falls back to `WaitTime` and records `totalTimeSource`
- time to the `sonarium:content-ready` WebView marker (host wall-clock from
  launch, polling about every 150 ms; it includes adb command latency)
- warm resume via HOME + `am start -W`
- idle PSS/RSS from `dumpsys meminfo <pid>` for every process named under the
  package (`com.sonarium.app` and `com.sonarium.app:*`, including the WebView
  sandbox when it uses the package prefix)
- reports the median, min and max across rounds

it never raises media volume. if the media stream is above 1/15 it lowers it
to 1/15 and records the before/after levels. it restores the
stay-awake setting when it finishes.

### protocol

use the same build type for before and after; release APK numbers are the ones
that count. debug builds include symbols and dev tooling and must be labelled
debug. run each phone separately, screen awake and unlocked, same network and
brightness conditions, media volume 0-1/15. (re)install the same APK on both
devices before the run and reboot neither mid-run. use 5 rounds for a
before/after comparison (3 is fine for a quick check). record the label, APK
versionName/versionCode and commit with the reports.

```sh
# Nord (OnePlus N10 5G)
python3 scripts/perf-benchmark.py \
  --serial 3b9e5721 --rounds 5 \
  --label 1.0.6-before

# Samsung S26
python3 scripts/perf-benchmark.py \
  --serial RFGL718660Y --rounds 5 \
  --label 1.0.6-before
```

reports go to `/tmp/opencode/sonarium-perf/<serial>-<label>.json` and `.md`.
after applying the change, rebuild/reinstall the same variant and run with
`--label 1.0.6-after`. compare one device at a time against its own before
report:

```sh
python3 scripts/perf-benchmark.py \
  --serial 3b9e5721 --rounds 5 --label 1.0.6-after \
  --baseline /tmp/opencode/sonarium-perf/3b9e5721-1.0.6-before.json \
  --max-regression-percent 10
```

add hard limits with `--max-cold-start-ms`, `--max-content-ready-ms`,
`--max-idle-pss-kb` or `--max-total-pss-kb` when a release budget is agreed.
the script exits non-zero on a failed budget or baseline regression.

### emulator and CI

the same script works against an attached emulator (`adb devices` shows
`emulator-5554`), and accepts `--package com.sonarium.app.debug --debug` for
debug builds. emulator timings are not comparable to Nord/S26 hardware; use
them only for relative checks. CI emulator device coverage is owned separately;
no emulator benchmark job is added here.

### recorded numbers

release APK size:

| release | APK bytes | source |
| --- | --- | --- |
| 1.0.5 | 95,948,314 | published GitHub release asset metadata (`sonarium-1.0.5.apk`, sha256 `ef69fcdd763bcd003c2c94377d63c4b43b77b731c9e10c93ba0624c87aa06b11`) |
| 1.0.6 | 95,814,066 | published GitHub release asset metadata (`sonarium-1.0.6.apk`, sha256 `4ef96ef5e64983768d2bf8b81a77d3eb4d4cb6805a93caa4a90fa1d1f5923aba`) |
| 1.0.8 | 95,958,338 | published GitHub release asset metadata (`sonarium-1.0.8.apk`, sha256 `2b1d67127f2b49b8094f8a091340a0f2b21fdc04e393ec7add009d69c9a4daee`) |
| 1.0.9 | 93,345,126 | published GitHub release asset metadata (`sonarium-1.0.9.apk`, sha256 `0e162b97d6446bd35679547b2bbfd75211f26232a26d4395a22dbdc1501106f5`) |

startup/PSS on hardware for release builds: not measured yet. debug numbers are
labelled below; release builds should be measured again before publishing
numbers. the recorded debug numbers are:

- 1.0.0-beta.6 debug on the Nord: cold start 749 ms, app process PSS about
  237 MB, WebView sandbox PSS 261-295 MB (`docs/resource-measurements.md`).
- 1.0.6 uncommitted debug build on the Nord (`com.sonarium.app.debug`,
  versionName 1.0.5, Android 17, 3 rounds, 2026-12-18, label
  `nord-after-1.0.6`): cold start median 751 ms (744-776), warm start median
  56 ms, content-ready median 2804 ms, idle PSS median 232,008 KiB
  (227,272-232,516). report:
  `/tmp/opencode/sonarium-perf/3b9e5721-nord-after-1.0.6.json`.
- 1.0.9 debug build on the Nord (3 rounds, 1.0.8 baseline vs 1.0.9 final,
  recorded in the 1.0.9 release report): cold start 722 -> 730 ms (+1.1%),
  warm 72 -> 80 ms (+2.6%), content-ready 2915 -> 2837 ms (-3.3%), idle PSS
  232,838 -> 241,303 kB (+3.6%). debug numbers only; release measurements
  were not run.
- S26 numbers are not measured yet.

do not treat debug numbers as release benchmarks.

## memory trim path

these are code-level bounds in place, not device measurements yet:

- Android drops rebuildable in-memory caches at
  `TRIM_MEMORY_RUNNING_LOW` and above (React Query cache, lyrics and
  translation, provider, candidate/stream and plugin compile caches). Small
  caches drop on every trim callback.
- React Query frees inactive queries after 2 minutes instead of 5.
- the widget provider drops the decoded cover bitmap when no widget is
  placed; `MainActivity` releases its service listeners, JS bridge and WebView
  reference on destroy; `SonariumApplication` trims provider/widget/app caches
  when only the media service keeps the process alive.
- the history SQLite pool is capped at 4 connections with a 2 MiB page cache
  per connection, and history pages are clamped to 500 rows.
- importing local audio no longer creates a blob URL for a file that was
  already copied into app storage.

measure idle/total PSS before and after on the same release APK with
`scripts/perf-benchmark.py`; debug numbers stay labelled debug.

## low-end devices

code-level behavior for low-end and older phones (not device measurements
yet; measure on hardware with `scripts/perf-benchmark.py` before claiming
numbers):

- device tier detection lives in `packages/player/src/services/deviceTier.ts`
  (user-agent Android/WebView version, `navigator.deviceMemory`,
  `hardwareConcurrency`, optional native `isLowRamDevice` and a future
  `getDeviceCapabilities` JSON bridge, `saveData`/2g). low-RAM flag, Android
  below 10, WebView below 80, 32-bit ABI, <= 4 GB RAM or <= 4 cores on a
  phone default performance mode on once; the user toggle still wins on later
  launches
- `data-device-tier` and `data-performance` are applied before the first React
  paint in `initPlayerApp`, so low-end phones do not render a full-effects
  frame first
- performance/power-save stops CSS animations, transitions, backdrop blur,
  shadows, gradients and infinite marquee/vinyl layers, sets `will-change:
  auto`, caps artwork targets (300 px covers, 128 px thumbnails) and ticks the
  lyric position at 4 Hz instead of every animation frame
- plugin hydration compiles one plugin at a time on low-end (three otherwise)
  and defers the update check longer; stream prefetch and dominant-color
  extraction already skip under performance/power-save
- native `DeviceTierPolicy.kt` is a pure helper with JVM tests; native cache
  trimming drops to 32 MiB on low-RAM (16 MiB when storage is low), widget
  artwork is downscaled to 192 px on low-RAM (512 px otherwise), and
  `SonariumApplication` releases caches on `onTrimMemory` and `onLowMemory`
- the JS bridge does not yet expose `getDeviceCapabilities` (SDK, total RAM,
  cores, 32-bit ABI, WebView major); `deviceTier.ts` already parses that JSON
  when present. wire `DeviceTierPolicy.detect` into a bridge method returning
  it when main-activity work allows. until then the frontend uses the user
  agent, navigator hints and `isLowRamDevice`

## release APK size and trimming checks

`scripts/check-apk.mjs` is a pure Node checker for a universal release APK:

- both `arm64-v8a` and `armeabi-v7a` are present with `libapp_lib.so` and the
  same library set, and every library is an ELF matching its ABI
- native libraries contain no `.debug*`, `.symtab`, `.strtab` or debuglink
  sections
- `DebugProbesKt.bin` and `kotlin-tooling-metadata.json` are excluded
- dex output exists, `assets/dexopt/baseline.prof` and the profileinstaller
  runtime marker are packaged
- APK size is within the hard budget and growth limits in
  `scripts/apk-budget.json`

`app/build.gradle.kts` enables R8 minification, resource shrinking
(`isShrinkResources = true`) and the packaging exclusions for release builds.

run it locally:

```sh
node scripts/check-apk.mjs \
  path/to/Sonarium-1.0.9-universalGithub-release.apk \
  --report /tmp/opencode/apk-report.json
```

### CI and release gates

- `.github/workflows/ci.yml` has an `apk-budget` job that builds the unsigned
  universal release APK for `aarch64` + `armv7` and runs `check-apk.mjs`
- `.github/workflows/release-android.yml` runs `check-apk.mjs` on the signed
  release APK before checksums, manifest creation and draft upload; a budget
  or trimming failure stops the release
- `.github/workflows/verify-release.yml` runs `check-apk.mjs --no-budget` on
  the published APK to verify ABI integrity, trimming and baseline profile
  packaging without re-evaluating today's size budget against an old release
- warnings and failures are emitted as GitHub annotations and written to the
  job summary; CI uploads `apk-report.json` as an artifact

### budgets and per-release tracking

`scripts/apk-budget.json` holds the limits and the release history:

- hard cap: 100 MiB (`104,857,600` bytes)
- growth warning: more than 2 MiB over the last recorded release baseline
- growth failure: more than 6 MiB over the last recorded release baseline
- current baseline: 1.0.9 at 93,345,126 bytes (previous releases are kept as
  history in `scripts/apk-budget.json`)

after a release is published and verified, append its exact APK size and
sha256 as a new entry at the end of `releases` in
`scripts/apk-budget.json` (keep previous entries). the latest entry becomes the
next cycle's baseline. do not edit an entry for an already-published release.
