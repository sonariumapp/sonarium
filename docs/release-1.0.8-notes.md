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

- Local signed release candidate (built from `c005831a5`): 96,046,424 bytes,
  SHA-256 `6fa30f2d07164bbc78ff6defa70ec95cad402537a02b64f327f08d04e9682689`.
  The published checksum and size come from the GitHub tag workflow build.
- Remaining deeper sandbox, strict-offline, capability and translation work is
  scheduled for 1.0.9.
