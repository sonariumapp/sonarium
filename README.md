<div align="center">
  <img src="assets/sonarium.svg" width="120" alt="sonarium logo" />
  <h1>sonarium</h1>
  <p>a mobile and desktop first music player. local files, downloads, playlists, lyrics, plugins.</p>
</div>

built on the [Nuclear](https://github.com/nukeop/nuclear) backend and API ecosystem.

## desktop

a desktop port using the nuclear desktop codebase is in progress. it is not
available yet. releases here are android only for now.

## what it is

sonarium is a mobile and desktop first music player. local files, downloads, playlists, lyrics, plugins. built on the nuclear backend and api ecosystem.

- **android-first playback:** a flat ui with a foreground media service for lock screen, notification and bluetooth/headset buttons. audio plays through the webview by default; an experimental native media3 engine (`core.playback.nativeAudio`) can take over decode and audio focus, and drops the webview dsp.
- **built for phones:** designed for older and newer android devices, with queue and player updates isolated from playback ticks. measurements live in `docs/resource-measurements.md`.
- **your music:** local files, offline downloads, playlists, lyrics and plugins. a default plugin stack is seeded on first launch.
- **nuclear backend:** uses the nuclear backend and api packages. no unrelated third-party services.
- **private by default:** no telemetry, no tracking, no accounts, no google play, no microtransactions. a generated host blocklist (EasyList and EasyPrivacy via AdNauseam's defaults) drops known ad and tracker requests, with provider allowlists.
- **hardened:** no in-app apk sideloading, no p2p or spotify sync server, scoped file access, and stream verification removed.
- **hifi aware:** replaygain for local files and downloads, a dsp bypass / external eq mode, and output device info for usb dacs. webview and native audio are still decoded and mixed by android, so this is not bit-perfect. native dsd is on the roadmap.
- **works with vpn/proxy:** built to work well on restricted networks.

## screenshots

<p align="center">
  <img src="assets/screenshots/home.png" width="180" alt="home" />
  <img src="assets/screenshots/playlist.png" width="180" alt="playlist with custom cover" />
  <img src="assets/screenshots/downloads.png" width="180" alt="offline downloads" />
  <img src="assets/screenshots/now-playing.png" width="180" alt="now playing" />
  <img src="assets/screenshots/album.png" width="180" alt="album" />
</p>

## downloads

get the apk from [GitCafe releases](https://git.cafe/sonariumapp/sonarium/releases),
mirrored on [GitHub](https://github.com/sonariumapp/sonarium/releases).

or add `https://github.com/sonariumapp/sonarium` in
[obtainium](https://obtainium.imranr.dev/). obtainium tracks the GitHub
mirror and updates the latest signed release apk in place. if a build is ever
published as a pre-release, enable "include prereleases".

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
`sonarium-patches`:

- github: https://github.com/sonariumapp/sonarium-patches
- git.cafe: https://git.cafe/sonariumapp/sonarium-patches

work on a new branch, not on `main`. the repo is archived once 1.0.0 ships.

## forking nuclear mobile

the delta patch, fork notes and regeneration scripts live in
[sonarium-patches](https://git.cafe/sonariumapp/sonarium-patches):

- github: https://github.com/sonariumapp/sonarium-patches
- git.cafe: https://git.cafe/sonariumapp/sonarium-patches

work on a new branch, not on `main`. the repo is archived once 1.0.0 ships.

## credits

- [nuclear](https://github.com/nukeop/nuclear) backend and API by nukeop and contributors
- media session lyrics extras by [Jecka](https://github.com/jecka22lr)

## license

AGPL-3.0-only. see [LICENSE](LICENSE).
