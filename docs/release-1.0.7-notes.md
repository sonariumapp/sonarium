# sonarium 1.0.7

Performance hotfix and stability release for Android.

This cycle is focused on making normal use and performance mode faster on real
devices, while keeping playback and recovery behavior safe.

## highlights

- performance mode now actually reduces work: motion/image-reveal animations are
  disabled in performance or battery-saver mode, dashboard shelves/items are
  capped, heavy dashboard sections are skipped, and long mobile track rows avoid
  offscreen rendering work.
- Android battery saver/power-save now auto-enables performance-mode behavior
  (without overwriting the user's saved setting).
- startup/cache overhead is lower in normal use: query cache defaults are
  bounded, stream prefetch is capped to one item and skipped on power-save,
  data-saver, or very slow connections.
- the native audio engine is built in when available (no playback toggle).
- Android audio focus handling no longer tries to steal focus back after a
  permanent audio-focus loss; noisy-route handling is safer when the active
  route cannot be confirmed.
- history SQLite storage is hardened and can recover from a corrupted history
  database.
- unused legacy dashboard widget code was removed.

## android build

- version `1.0.7`, versionCode `1000070`
- one universal APK with `arm64-v8a` and `armeabi-v7a`
- `minSdk 27` (Android 8.1), `targetSdk 36`, `compileSdk 36`

## notes

- Compare performance numbers only across the same build type on the same real
  device. Use `scripts/perf-benchmark.py` for startup/PSS smoke checks and a
  Perfetto/WebView trace for scroll-jank investigation.
