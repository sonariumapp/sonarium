<div align="center">
  <img src="assets/sonarium.svg" width="120" alt="sonarium logo" />
  <h1>sonarium (mobile)</h1>
  <p>a mobile first music player. local files, downloads, playlists, lyrics, plugins.</p>
</div>

built on the [Nuclear](https://github.com/nukeop/nuclear) backend and API ecosystem.

## what it is

sonarium (mobile) is an android music player built on the nuclear backend and api ecosystem. local files, downloads, playlists, lyrics, plugins.

- **android-first playback:** a flat ui with a foreground media service for lock screen, notification, home-screen widget and bluetooth/headset buttons. the native media3/exoplayer engine is the default on android (`playback.nativeAudio`) and owns decode, gapless advance, audio focus and system controls; turning it off falls back to the webview player with its dsp chain.
- **lossless streaming:** monochrome streams lossless flac, reported up to 24-bit / 96 kHz, with the provider's reported depth and sample rate shown in the stream picker when supplied. youtube, soundcloud and archive.org round out the providers.
- **built for phones:** designed for older and newer android devices, with queue and player updates isolated from playback ticks. measurements live in `docs/resource-measurements.md`.
- **your music:** local files, offline downloads, playlists, lyrics and plugins. a default plugin stack is seeded on first launch on android when online.
- **nuclear backend:** uses the nuclear backend and api packages. no unrelated third-party services.
- **private by default:** no telemetry, no tracking, no accounts, no google play, no microtransactions. a generated host blocklist (EasyList and EasyPrivacy via AdNauseam's defaults) drops known ad and tracker requests, with provider allowlists.
- **hardened:** no in-app apk sideloading, no p2p or spotify sync server, scoped file access, and stream verification removed.
- **plugins and network:** streaming, metadata, lyrics, artwork, the plugin marketplace and first-run plugin downloads need internet; local files and downloads work offline. the yt-dlp helper is desktop-only; android uses its built-in innertube/newpipe resolver. logic plugins run in a dedicated Web Worker with typed JSON-only RPC and CSP without `unsafe-eval`; view plugins still render in the app page and are not sandboxed yet (phase-3 iframe host is on the roadmap).
- **hifi aware:** replaygain for local files and downloads, a dsp bypass / external eq mode, output device info for usb dacs, and an opt-in Android 14+ exclusive USB path that requests Android's bit-perfect mixer attributes when the DAC advertises a matching format and falls back to android's non-exclusive mixer otherwise. DSD/DSF/DFF is not supported and no DAC hardware verification has been run.
- **works with vpn/proxy:** built to work well on restricted networks.

## screenshots

<p align="center">
  <img src="assets/screenshots/now-playing.png" width="180" alt="sonarium now playing, Tool - Fear Inoculum" />
  <img src="assets/screenshots/lyrics.png" width="180" alt="synced lyrics for Tool - Fear Inoculum" />
  <img src="assets/screenshots/queue.png" width="180" alt="Tool album queue" />
  <img src="assets/screenshots/stream-picker.png" width="180" alt="stream picker with Wrong version action and Search All Streaming Sources button" />
</p>
<p align="center">
  <img src="assets/screenshots/album.png" width="180" alt="Tool - Fear Inoculum album page" />
  <img src="assets/screenshots/dsp.png" width="180" alt="output device, DSP bypass and equalizer controls" />
  <img src="assets/screenshots/settings.png" width="180" alt="Hide Slop sources and appearance settings" />
  <img src="assets/screenshots/backup.png" width="180" alt="privacy log and encrypted backup panel" />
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
