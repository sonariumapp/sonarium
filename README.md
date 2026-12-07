<div align="center">
  <img src="assets/sonarium.svg" width="120" alt="sonarium logo" />
  <h1>sonarium</h1>
  <p>a mobile-first music player built on the nuclear backend</p>
</div>

built on the [Nuclear](https://github.com/nukeop/nuclear) backend and API ecosystem.

## what it is

sonarium is an android music player built on the nuclear backend and api ecosystem.

- **android-first playback:** a flat ui with a foreground media service for lock screen, notification, bluetooth/headset buttons and audio focus. audio plays through the webview so local eq and replaygain stay available.
- **built for phones:** designed for older and newer android devices, with queue and player updates isolated from playback ticks. measurements live in `docs/resource-measurements.md`.
- **your music:** local files, offline downloads, playlists, lyrics and plugins.
- **nuclear backend:** uses the nuclear backend and api packages. no unrelated third-party services.
- **private by default:** no telemetry, no tracking, no accounts, no google play, no microtransactions. a small built-in host blocklist drops known ad and tracker requests.
- **hardened:** no in-app apk sideloading, no p2p or spotify sync server, scoped file access, and stream verification removed.
- **hifi aware:** replaygain for local files and downloads, a dsp bypass / external eq mode, and output device info for usb dacs. webview audio is still decoded and mixed by android, so this is not bit-perfect. native dsd is on the roadmap.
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
mirror and updates the latest signed release apk in place. if a build is ever published
as a pre-release, enable "include prereleases".

## build it yourself

you'll need: node 24+, pnpm, rust (android targets), jdk 21, android sdk/ndk.

```bash
# deps
corepack pnpm install

# build apk
export ANDROID_HOME=/path/to/android-sdk
export ANDROID_SDK_ROOT=$ANDROID_HOME
export NDK_HOME=$ANDROID_HOME/ndk-bundle
corepack pnpm --filter @nuclearplayer/player tauri android build --apk
```

apk ends up in `packages/player/src-tauri/gen/android/app/build/outputs/apk/`
as `Sonarium-<version>-<abi>-<distribution>-<build>.apk`.

## forking nuclear mobile

the delta patch, fork notes and regeneration scripts live in
[sonarium-patches](https://git.cafe/sonariumapp/sonarium-patches):

- github: https://github.com/sonariumapp/sonarium-patches
- git.cafe: https://git.cafe/sonariumapp/sonarium-patches

work on a new branch, not on `main`. the repo is archived once 1.0.0 ships.

## credits

- [nuclear](https://github.com/nukeop/nuclear) backend and API by nukeop and contributors

## license

AGPL-3.0-only. see [LICENSE](LICENSE).
