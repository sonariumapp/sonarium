<div align="center">
  <img src="https://raw.githubusercontent.com/sonariumapp/sonarium/master/assets/sonarium-logo-256.png" width="128" alt="Sonarium logo" />
  <h1>sonarium</h1>
  <p>a private, Android-only music player with native Media3 playback and lossless FLAC streaming.</p>
</div>

[Website](https://sonariumapp.github.io) · [Docs](https://sonariumapp.github.io/docs/) · [Changelog](https://sonariumapp.github.io/changelog/) · [Releases](https://github.com/sonariumapp/sonarium/releases) · [Contributing](https://sonariumapp.github.io/docs/contributing/)

built on the [Nuclear](https://github.com/nukeop/nuclear) backend and API ecosystem.

## what it is

sonarium is a private, Android-only music player with native Media3 playback, lossless FLAC streaming up to 24-bit/96 kHz (Monochrome, plus YouTube/SoundCloud/archive.org), local files, downloads, playlists, favorites, lyrics, backups and plugins. No telemetry, accounts or Google Play; VPN/proxy-friendly; Android 8.1–17 on arm64 and armv7.

the current published release is 1.0.9 (2026-12-31, re-released with the Discord RPC frame fix). 1.0.10 is in progress on `dev` and has not been tagged or released; it adds MIUI 14 / Android 13 permission handling and library preservation (legacy migrations, rolling local snapshots and portable backups).

## features

- **native playback:** Media3/ExoPlayer engine, built in as the default with no playback toggle, with gapless queues, audio focus and call handling, lock screen and notification controls, Bluetooth/headset buttons and a home-screen widget, plus native DSP and ReplayGain.
- **Android Auto and car:** a `MediaLibraryService` session browses and searches the current queue and hands playback to Sonarium's queue and stream resolver, with automotive metadata, artwork and queue fallback. Head-unit hardware verification is still pending.
- **low-end and keypad phones:** automatic low-end device tier with performance mode, reduced work, smaller artwork and widget bitmaps and lower cache budgets. PonyDroidOS R / Kyocera GRATINA KYF42 adds keypad navigation, a compact 320dp layout and outer-screen MediaSession metadata. No KYF42 hardware run is claimed yet.
- **lossless streaming:** Monochrome FLAC up to 24-bit/96 kHz, with YouTube, SoundCloud and archive.org as additional sources.
- **your music:** local files, offline downloads, playlists, favorites, history, synced lyrics and Smart Shuffle.
- **library preservation and backups (1.0.10 WIP):** legacy favorites, playlist and queue format migration; rolling local snapshots with validated automatic or manual restore; portable plain-zip export/import with secret-shaped settings redacted; existing encrypted SNRB1 backups keep restoring with their passphrase.
- **plugins and themes:** Sonarium plugin and theme registries, logic plugins in a dedicated Web Worker with host-enforced permissions, and the Sonarium brand theme by default. View plugins still run in the app page until phase-3 iframe isolation, so install only plugins you trust.
- **Discord Rich Presence:** optional presence through the installed official Discord Android app's local Binder RPC service and the `sonarium-mobile-rpc` 0.2.1 plugin. It needs the explicit `discord-presence` permission and uses no Discord login, token or bundled SDK.
- **Android 13 and MIUI (1.0.10 WIP):** notification permission is requested from the UI instead of at startup, local audio permission is requested only when scanning local music, and Xiaomi/MIUI/HyperOS devices get autostart/battery settings shortcuts plus an offline Xiaomi guide fallback. No MIUI hardware run is claimed yet.
- **private and localized:** no telemetry, tracking, accounts or microtransactions; redacted local logs, generated ad/tracker blocking, VPN/proxy support and 11 locales including Hebrew/RTL. Strict offline mode blocks non-loopback requests at the app, plugin and native HTTP boundaries; raw WebView fetch and direct/HLS audio URLs are not covered yet.
- **honest audio limits:** ReplayGain, DSP and USB DAC info; opt-in exclusive USB output on Android 14+ where the DAC supports it, still Android-mixed by default, with no DSD support and no DAC hardware verification yet.

## screenshots

<p align="center">
  <img src="https://raw.githubusercontent.com/sonariumapp/sonarium/master/assets/screenshots/now-playing.png" width="180" alt="sonarium now playing, Tool - Fear Inoculum" />
  <img src="https://raw.githubusercontent.com/sonariumapp/sonarium/master/assets/screenshots/lyrics.png" width="180" alt="synced lyrics for Tool - Fear Inoculum" />
  <img src="https://raw.githubusercontent.com/sonariumapp/sonarium/master/assets/screenshots/queue.png" width="180" alt="Tool album queue" />
  <img src="https://raw.githubusercontent.com/sonariumapp/sonarium/master/assets/screenshots/stream-picker.png" width="180" alt="stream picker with Wrong version action and Search All Streaming Sources button" />
</p>
<p align="center">
  <img src="https://raw.githubusercontent.com/sonariumapp/sonarium/master/assets/screenshots/album.png" width="180" alt="Tool - Fear Inoculum album page" />
  <img src="https://raw.githubusercontent.com/sonariumapp/sonarium/master/assets/screenshots/dsp.png" width="180" alt="output device, DSP bypass and equalizer controls" />
  <img src="https://raw.githubusercontent.com/sonariumapp/sonarium/master/assets/screenshots/settings.png" width="180" alt="Hide Slop sources and appearance settings" />
  <img src="https://raw.githubusercontent.com/sonariumapp/sonarium/master/assets/screenshots/backup.png" width="180" alt="privacy log and encrypted backup panel" />
</p>

## downloads

get the apk from [GitCafe releases](https://git.cafe/sonariumapp/sonarium/releases),
mirrored on [GitHub](https://github.com/sonariumapp/sonarium/releases).
1.0.9 is the current published release; 1.0.10 is not released yet.

or add `https://github.com/sonariumapp/sonarium` in
[obtainium](https://obtainium.imranr.dev/). obtainium tracks the GitHub
mirror and updates the latest signed release apk in place. if a build is ever
published as a pre-release, enable "include prereleases".

[Komi Store](https://komistore.app) indexes public GitHub repositories with
published releases automatically. Sonarium's GitHub mirror is eligible, so
search for Sonarium in Komi Store or add
`https://github.com/sonariumapp/sonarium`. it serves the same signed APK from
GitHub (same signing lineage) and needs no special account.

tagged releases are also submitted to
[HoloMarket](https://neotica.id/holomarket)'s moderation queue after release
verification. the same signed APK is uploaded; an owner approves each build
before it appears in the store. HoloMarket is for older and newer android
devices; Sonarium requires Android 8.1 (API 27) or newer.

from 1.0.0, each github release also ships `sonarium-<version>.apk.sha256`
and `release-manifest.json`, plus a build provenance attestation. beta.10
predates these files. rebuild and
verification steps are in [`docs/reproducible-builds.md`](docs/reproducible-builds.md).

## build it yourself

you'll need: node 24+, pnpm, rust (android targets), jdk 21, android sdk/ndk.

```bash
# deps
corepack pnpm install

# build apk (linux/macos)
export ANDROID_HOME=/path/to/android-sdk
export ANDROID_SDK_ROOT=$ANDROID_HOME
export NDK_HOME=$ANDROID_HOME/ndk-bundle
corepack pnpm build:android
```

on windows (powershell):

```powershell
corepack pnpm install
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:NDK_HOME = "$env:ANDROID_HOME\ndk\28.2.13676358"
corepack pnpm build:android
```

`build:android` builds one universal APK with `arm64-v8a` and
`armeabi-v7a`. Pass `-- --debug` for a debug build, or
`-- --targets aarch64` to build a single ABI. Set
`SONARIUM_KEYSTORE_PATH`, `SONARIUM_KEYSTORE_PASSWORD`, `SONARIUM_KEY_ALIAS`
and `SONARIUM_KEY_PASSWORD` to sign a release build.

apk ends up in `packages/player/src-tauri/gen/android/app/build/outputs/apk/`
as `Sonarium-<version>-<flavor>-<build>.apk`, for example
`Sonarium-1.0.0-beta.10-universalGithub-release.apk`. the release workflow
copies it to `sonarium-<version>.apk` for upload.

## forking nuclear mobile

the delta patch, fork notes and regeneration scripts live in
[sonarium-patches](https://git.cafe/sonariumapp/sonarium-patches):

- github: https://github.com/sonariumapp/sonarium-patches
- git.cafe: https://git.cafe/sonariumapp/sonarium-patches

work on a new branch, not on `master` or `dev`.

## contributing

Sonarium needs more developers, testers and translators. See
[CONTRIBUTING.md](CONTRIBUTING.md) and the
[contributing guide](https://sonariumapp.github.io/docs/contributing/).

## credits

- [nuclear](https://github.com/nukeop/nuclear) backend and API by nukeop and contributors
- media session lyrics extras by [Jecka](https://github.com/jecka22lr)

## license

AGPL-3.0-only. see [LICENSE](LICENSE).
