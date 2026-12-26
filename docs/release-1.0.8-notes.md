# sonarium 1.0.8

Mobile presence, lyric translation, playback resilience, plugin safety and
Android hardening release.

## highlights

- Discord Rich Presence host capability on Android backed by the official
  Discord app local Binder RPC service, plus the public Sonarium Mobile RPC
  plugin with opt-in Fluxer and Stoat custom status.
- lyric translation through a configurable LibreTranslate-compatible server
  with endpoint and API key settings, batching, bounded cache, synced timing
  preservation and strict offline blocking.
- route and state hardening: malformed/duplicate/numeric search params,
  missing playlist import URLs, persisted stores, backup limits and plugin
  install/path checks no longer crash or bypass validation.
- stream resolution and native playback fixes: provider failover timeouts,
  loaded-source preservation, bounded stream proxy chunks, native Media3 queue,
  seek, metadata and cleanup fixes.
- plugin lifecycle cleanup for settings/widgets, fail-closed registry
  signature verification and legacy community plugin response compatibility.
- desktop-only code, Flatpak, MPD, desktop Discord IPC, window/title-bar code
  and desktop yt-dlp tooling removed from the Android tree.

## android build

- version `1.0.8`, versionCode `1000080`
- one universal APK with `arm64-v8a` and `armeabi-v7a`
- `minSdk 27` (Android 8.1), `targetSdk 36`, `compileSdk 36`
- signed with the Sonarium release key (certificate SHA-256
  `c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6`)

## notes

- Published release: tag `v1.0.8` at commit `5283ac6eb`, GitHub workflow run
  `51951182955`. `sonarium-1.0.8.apk` is 95,958,338 bytes (91.51 MiB),
  SHA-256 `2b1d67127f2b49b8094f8a091340a0f2b21fdc04e393ec7add009d69c9a4daee`.
  Checksum, manifest, signer certificate, ABIs, APK budget and build
  provenance were verified.
- Remaining deeper sandbox, strict-offline, capability and translation work is
  scheduled for 1.0.9.
