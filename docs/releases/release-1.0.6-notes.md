# sonarium 1.0.6 release notes

**Released on 2026-12-21 from `dev` (annotated tag `v1.0.6`, commit
`8cf77e4b6e1f6e31b3a70e296adda1cb542ea09c`).** The GitHub release body is
extracted from `CHANGELOG.md`'s `## [1.0.6]` section. Previous release: 1.0.5
(GitHub and GitCafe, 2026-12-16). HoloMarket's moderation submission failed
with HTTP 500 after publication; GitCafe publication, verification and the
Komi Store refresh succeeded.

## highlights

- Smart Shuffle joins random, balanced and explore modes; related
  recommendations fill the queue while keeping your own tracks first.
- playback restore covers the native queue and activity/process recreation,
  and Bluetooth route changes no longer reapply USB playback parameters,
  removing a pause/start delay on Bluetooth audio.
- Bluetooth/LDAC diagnostics report the routed Bluetooth profile and
  device-supported sample rates such as 96 kHz; Android keeps codec/LDAC
  negotiation and the non-exclusive mixer path.
- opt-in exclusive USB output on Android 14+ pins Media3's AudioTrack to a
  USB DAC and requests BIT_PERFECT mixer attributes when supported, with
  diagnostic fallback reasons; DSD is not supported and DAC hardware has not
  been verified.
- the Cloudflare playback check adds a per-attempt watchdog, retries stalled
  loads and shows Try again/Cancel instead of spinning forever.
- logic plugins run in a dedicated Web Worker with typed JSON-only RPC and
  CSP without `unsafe-eval`; view plugins still render in the app page and
  are not isolated yet.
- redacted logs and on-device diagnostics, strict-offline JS guard, backup
  and local stream server hardening, storage breakdown with safe Clear cache,
  and history retention.
- baseline profiles, R8 shrinking, APK size budgets/trimming checks and a
  repeatable startup/PSS benchmark script.
- lyrics provider fixes, artwork downscaling, focus-trapped dialogs, sidebar
  collapse, playlist import from empty state and accessibility/copy actions.
- Hebrew (`he_IL`) localization with right-to-left layout support and localized
  lyrics UI strings; Sonarium is now the default theme and Discovery variety
  was removed from playback settings.
- the shared lyrics engine adds a LibreTranslate translation engine and the
  backend API can cache translated lyrics with `target_language`.
- verified releases are submitted to HoloMarket and refresh the Komi Store
  index, and the contributing docs now ask for more developers and translators.

## android build

- version `1.0.6`, versionCode `1000060`
- one universal APK with `arm64-v8a` and `armeabi-v7a`
- `minSdk 27` (Android 8.1), `targetSdk 36`, `compileSdk 36`
- signing, checksum, manifest, provenance and GitCafe publication flow
  unchanged from 1.0.5; tagging and publication are manual

## known limits

- Android output remains non-exclusive/Android-mixer by default; exclusive
  USB output is opt-in on Android 14+ with compatible DAC mixer formats and
  has no hardware verification yet.
- DSD/DSF/DFF is not supported.
- view plugins still render in the app page and are not iframe-isolated yet;
  the logic worker is same-origin, not an OS process sandbox.
- Bluetooth/call matrix and Android 8.1/9 compatibility runs remain pending;
  Android 15–17 UI edge checks are not fully covered yet.
- full native/WebView state restore across process death remains pending.
- no in-app updater or app-store distribution; F-Droid recipe remains pinned
  to 1.0.5 until the 1.0.6 tag exists.
