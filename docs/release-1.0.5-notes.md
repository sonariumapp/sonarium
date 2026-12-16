# sonarium 1.0.5 release notes (draft)

**draft only — 1.0.5 is not tagged or published.** The release workflow
extracts `CHANGELOG.md`'s `## [1.0.5]` section for the release body; keep the
two in sync before publishing.

## highlights

- native Media3 is the default playback engine; audio focus, media keys and
  lock screen controls stay in sync.
- downloads take priority over prefetched streams; stream recovery keeps
  position, and shuffle/repeat-all edge cases are fixed.
- playback position is saved per queue item and restored paused after restart;
  a live native session is adopted after WebView or activity recreation.
- stream picker shows resolving/error states, retries, cross-source search and
  a Wrong version action for Monochrome and other provider plugins.
- native preamp, speed/pitch, EQ, bass, loudness, ReplayGain and limiter are
  applied; DSP bypass neutralizes the native chain.
- Monochrome gets faster stream starts, an isolated challenge WebView with
  retry and activity-recreation safety, and end-to-end wrong-version reports.
- strict-offline filters remote artwork across UI, player bar and media
  session; plugin permissions keep legacy `[]` compatibility, add `["none"]`
  default-deny and namespace isolation.
- backup restore validates archives and SQLite migrations before swapping live
  files, stops native playback first and cleans stale WAL/SHM files.
- the local stream proxy requires a per-launch token on stream/local/media
  routes; loopback URLs rebind after restart.
- native HTTP clients reject private-network, DNS-rebinding, unsafe redirect
  and IPv4-mapped/tunnel targets; signed URLs are redacted and artwork URIs
  validated.
- release workflows pin actions by SHA, verify checksum/version/signature/
  provenance, run Android debug + Rust + changelog/type checks in CI, and
  include Sonarium device torture scripts.

## android build

- version `1.0.5`, versionCode `1000050`
- one universal APK with `arm64-v8a` and `armeabi-v7a`
- `minSdk 27` (Android 8.1), `targetSdk 36`, `compileSdk 36`
- signed with the Sonarium release key; GitHub release carries the APK,
  `.apk.sha256`, `release-manifest.json` and build provenance attestation
- GitCafe mirror carries the APK only (checksum and manifest are GitHub-only)

## known limits

- Android output remains non-exclusive/Android-mixer; no bit-perfect claim.
- exclusive USB audio is a separate future transport.
- plugin phase 1 still evaluates in-realm; CSP keeps `unsafe-eval`/
  `wasm-unsafe-eval` until the phase 2 worker host lands.
- MicroG signature spoofing is an external platform dependency, not shipped by
  Sonarium.
- no in-app updater or app-store distribution.
- Bluetooth/call matrix and Android 8.1/9 compatibility runs remain pending;
  Android 15–17 UI edge checks (foldable/large screen, notification permission
  denied, OEM battery savers) are not fully covered yet.
