<div align="center">
  <img src="https://raw.githubusercontent.com/sonariumapp/sonarium/master/assets/sonarium-logo-256.png" width="128" alt="Sonarium logo" />
  <h1>sonarium</h1>
  <p>a private, android and desktop first music player with native Media3 playback and lossless FLAC streaming.</p>
</div>

[Website](https://sonariumapp.github.io) · [Docs](https://sonariumapp.github.io/docs/) · [Changelog](https://sonariumapp.github.io/changelog/) · [Releases](https://github.com/sonariumapp/sonarium/releases) · [Contributing](https://sonariumapp.github.io/docs/contributing/)

built on the [Nuclear](https://github.com/nukeop/nuclear) backend and API ecosystem.

## what it is

sonarium is a private, android and desktop first music player with native Media3 playback, lossless FLAC streaming up to 24-bit/96 kHz (Monochrome, plus YouTube/SoundCloud/archive.org), local files, downloads, playlists, lyrics and plugins. No telemetry, accounts or Google Play; VPN/proxy-friendly; Android 8.1–17 on arm64 and armv7.

## features

- **native playback:** Media3/ExoPlayer engine with gapless queues, audio focus, lock screen and notification controls, Bluetooth/headset buttons and a home-screen widget, plus native DSP and ReplayGain.
- **lossless streaming:** Monochrome FLAC up to 24-bit/96 kHz, with YouTube, SoundCloud and archive.org as additional sources.
- **your music:** local files, offline downloads, playlists, favorites, history, synced lyrics and plugins.
- **plugins and themes:** Sonarium plugin and theme registries, logic plugins in a dedicated Web Worker, and the Sonarium brand theme by default.
- **private and localized:** no telemetry, tracking, accounts or microtransactions; redacted local logs, generated ad/tracker blocking, VPN/proxy support and 11 locales including Hebrew/RTL.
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

work on a new branch, not on `main`.

## contributing

Sonarium needs more developers, testers and translators. See
[CONTRIBUTING.md](CONTRIBUTING.md) and the
[contributing guide](https://sonariumapp.github.io/docs/contributing/).

## credits

- [nuclear](https://github.com/nukeop/nuclear) backend and API by nukeop and contributors
- media session lyrics extras by [Jecka](https://github.com/jecka22lr)

## license

AGPL-3.0-only. see [LICENSE](LICENSE).
