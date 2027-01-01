# sonarium 1.0.10

**status: tagged and release workflow running.** Verify published APK assets and
checksums after the workflow completes.

## highlights

- MIUI 14 and Android 13 support:
  - notification permission (`POST_NOTIFICATIONS`) is requested from the UI
    when needed instead of at activity start; the Downloads drawer shows a
    persistent "allow notifications" or "notifications are blocked" row and
    opens app notification settings after denial
  - local audio permission (`READ_MEDIA_AUDIO` on Android 13+) is requested
    only when scanning local music, with an app settings shortcut after denial;
    `READ_EXTERNAL_STORAGE` stays capped at API 32
  - Xiaomi/Redmi/POCO detection from manufacturer/brand and MIUI/HyperOS
    properties, with safe autostart, battery, notification and app-details
    settings shortcuts checked with `resolveActivity` and falling back to app
    details when a vendor activity is missing
  - the Downloads drawer adds a Xiaomi guide row with the detected MIUI/HyperOS
    label, dontkillmyapp battery guide and built-in offline steps for
    autostart, battery saver and recent-app locking when strict offline is on
    or the fetch fails
  - HyperOS island notification remains planned, not implemented
- favorites and library preservation:
  - legacy favorites keys/bundles, legacy playlist files/index entries and
    legacy queue formats migrate to the current shapes on load, with invalid or
    duplicate entries dropped safely
  - rolling automatic local snapshots (up to five in `backups/auto/` inside app
    data) are created after favorites/library/playlist/queue/download/settings
    changes and on backgrounding. on startup a missing, empty or corrupt
    favorites/playlist/queue/downloads/history state is restored from the newest
    snapshot that passes zip, JSON and SQLite history validation; first
    installs and good live data are left alone
  - `Restore last snapshot` in Preferences restores the newest valid snapshot
    by hand and refreshes the snapshot after restore so an empty archive cannot
    be undone by an older snapshot
  - `Save portable copy` creates an unencrypted plain zip with a versioned
    `sonarium-backup.json` manifest for moving data between phones. it includes
    settings, favorites, playlists, queue, downloads metadata, themes and
    history, leaves audio files, plugin code and installed plugins out, and
    drops setting keys whose names look like secrets (API keys, tokens,
    passwords, passphrases, credentials, authorization, remote URL)
  - portable restore validates the manifest version, archive limits, paths and
    history database before replacing live files; existing encrypted SNRB1
    backups (argon2id + aes-256-gcm) continue to restore with their passphrase
  - after a successful restore the app stops native playback and position
    persistence, reloads, and refreshes the automatic snapshot
- Android 13 notification permission no longer requested blindly at startup;
  local audio permission is checked and requested when scanning the library
- new backup panel actions: `Save portable copy`, `Restore last snapshot`, and
  restore auto-detection for portable zip vs encrypted SNRB1 archives
- Android 14-17 support: 16 KB ELF/zip alignment validation, NDK 28 pin,
  edge-to-edge/cutout handling, API 27-37 permission policy, and support docs
- Android Auto/car completion: native library browse/search plus JS library
  push and `auto-play` handling
- full process-death session restore with legacy migration and paused-session
  restore
- Discord Rich Presence links and reconnect: song/album/artist lines link to
  MusicBrainz or Discogs search pages built locally; listening stats sharing
  was removed; Android and desktop hosts retry and republish current playback
  when Discord quits or reopens
- community fixes from codebam (https://github.com/codebam) are included:
  performance mode/device tier fixes, queue/plugin test flake fixes, Jam auth
  and `/local`/redaction/bridge hardening, Android USB audio/native playback/
  Auto/keypad fixes, release/helper script fixes, reduced-work refactor and
  documentation accuracy updates
- media privacy shield (on by default): blocks playback capture by other apps,
  rejects untrusted media session/library controllers, hides track details and
  lyrics from the media session/notification/lock screen/widget/Bluetooth/
  Android Auto metadata and blocks Android Auto library browsing, and blocks
  Discord presence updates while on. playback controls still work; turn it off
  in Preferences -> Privacy for lock-screen, car, Bluetooth or Discord track
  details
- mobile streaming service resilience: provider-scoped candidate resolution,
  studio-version preference in multi-provider fallback, explicit candidate
  selection preserved through retries (alternate Monochrome versions), and
  HTTP 204/205/304 handling in plugin workers
- Monochrome source lookup fix: search, stream resolution and reporting use
  Spectrima's current catalog and v2 API, root-relative media paths resolve
  correctly under `/api`, and Turnstile verification is requested only after a
  401 instead of failing source lookups up front
- stream fallback and truncation guards: truncated previews are rejected
  before and during playback, wrong-duration candidates are filtered, and
  explicit stream selections persist through recovery instead of switching to
  a ~40s SoundCloud version
- artist pages: Similar Artists moved below Popular tracks with a Play button
  above the songs
- audio integrity: deterministic Web Audio DSP with range-clamped preamp/EQ/bass/loudness/speed, 4x ReplayGain cap matching native, and bit-perfect bypass that routes around the limiter; no dither, random noise or AudioBuffer/PCM mutation anywhere in the audio path (stream proxy is byte-for-byte passthrough).
- strict-offline hardening across provider lookup, retries, recovery, cached
  HTTP, downloads, yt-dlp probes, direct native/HLS and native handoff, with
  symlink confinement and expanded redaction
- accessibility/UI polish and localized MIUI/backup strings; docs cleanup and
  F-Droid 1.0.9 metadata

## android build

- tree version `1.0.10`, versionCode `1000100` (not released)
- one universal APK with `arm64-v8a` and `armeabi-v7a`
- `minSdk 27` (Android 8.1), `targetSdk 36`, `compileSdk 36`
- signed with the Sonarium release key when released (certificate SHA-256
  `c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6`)

## verification status

- release workflow is running for the `v1.0.10` tag; confirm the published apk
  assets and checksums after it completes.
- `node scripts/check-changelog.mjs` passed. `pnpm --filter @nuclearplayer/player type-check` passed.
- `pnpm --filter @nuclearplayer/player test` passed except 2 pre-existing
  integration failures (`candidate-selection` restart-on-current-item,
  `stream-resolution` cached-candidate reuse); 1661 tests passed, 1 todo.
- android debug builds were installed/tested on Nord N10 5G and S26 during
  development, but no full 1.0.10 release/device pass is recorded after the
  final fixes.
- MIUI/Android 13 changes were verified by code review, vitest helpers and JVM
  unit tests only according to [miui14.md](../miui14.md); a Redmi Note 10S /
  MIUI 14 hardware run is still required (steps are in that file).
- website changelog was updated for 1.0.10.

## known limits

- no MIUI 14 / Android 13 hardware verification yet
- existing hardware-only items remain open: Bluetooth/call matrix, Android
  Auto/car head unit, PonyDroidOS/KYF42, S26 device pass, Android 8.1/9,
  USB DAC exclusive/bit-perfect/DSD, release-build performance/PSS on Nord and
  S26, low-end/armv7 hardware checks
- phase-3 plugin view isolation: raw/MCP view plugins now render in a
  sandboxed opaque-origin iframe with a strict CSP and a narrow postMessage
  API (Navigation/Playback only, theme/playback data); worker-hosted component
  `Views.register` is still rejected until a source/component bridge lands, and
  the iframe still shares the WebView process (containment, not process
  isolation). no device WebView run of the view sandbox is recorded yet.
- raw WebView fetch limitation remains open
- media privacy shield is on by default, so lock screen, notification, widget,
  Bluetooth/Android Auto metadata and Android Auto browsing show generic
  "Sonarium" playback state until the user turns it off; no hardware pass of
  the shield, controller allowlist or audio-capture block is recorded yet
- streaming service live smoke checks passed for Archive.org, Monochrome
  search/challenge gating, SoundCloud, Spotify public, YouTube InnerTube, Apple
  and Deezer; device playback/seek/HLS/Range/recovery checks remain pending
- F-Droid recipe metadata is updated to 1.0.9; no F-Droid build published and
  1.0.10 recipe entry is pending its tag
