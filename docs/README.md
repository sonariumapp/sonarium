# sonarium docs

sonarium is an android-only music player. current published release: 1.0.9
(2026-12-31, re-released the same day). 1.0.10 is work in progress on `dev` and
not released; see [releases](releases/README.md).

## start here

- [fork-boundary.md](fork-boundary.md): what is inherited from upstream, what is
  sonarium-specific, and the upstream port policy
- [upstream-sync-policy.md](upstream-sync-policy.md): what we take or skip from
  upstream and how the sync check works
- [wiki/Home.md](wiki/Home.md): wiki index and release status
- [wiki/Installation.md](wiki/Installation.md): apk install, supported android,
  app stores
- [wiki/Playback.md](wiki/Playback.md): stream resolution, expiry, recovery, native
  Media3 audio, Android Auto
- [wiki/Plugins.md](wiki/Plugins.md): plugin install, worker isolation and store
- [wiki/API.md](wiki/API.md) and [wiki/Sonarium-Jam.md](wiki/Sonarium-Jam.md): jam
  http api and remote control
- [wiki/Removed-Features.md](wiki/Removed-Features.md) and
  [wiki/TRUST.md](wiki/TRUST.md): removed surfaces, permissions, apk checks

## audio and playback

- [audio-support.md](audio-support.md): audio support matrix, ReplayGain, DSP,
  USB DAC, Bluetooth, DSD limits and sources
- [bit-perfect-usb.md](bit-perfect-usb.md): opt-in Android 14+ exclusive USB
  output boundary and fallbacks
- [playback-design.md](playback-design.md): current native/webview playback
  architecture and service lifecycle
- [playback-state-ownership.md](playback-state-ownership.md): state authority
  contract
- [android-auto.md](android-auto.md): Android Auto/car MediaLibraryService
  browse and playback
- [ponydroidos.md](ponydroidos.md): PonyDroidOS R / Kyocera GRATINA KYF42 keypad,
  compact layout and outer-screen support
- [miui14.md](miui14.md): MIUI 14, HyperOS and Android 13 permission/settings
  support
- [android-14-17.md](android-14-17.md): Android 14-17 support matrix, 16 KB
  alignment, edge-to-edge and permissions

## plugins, privacy and backends

- [plugin-isolation.md](plugin-isolation.md): logic worker boundary, threat
  model and remaining phase-3 risk
- [plugin-permissions.md](plugin-permissions.md): host-enforced capability model
- [offline-and-plugins.md](offline-and-plugins.md): downloads, plugin
  distribution and trust limits
- [privacy-network.md](privacy-network.md): telemetry, outbound destinations and
  local data
- [jam-security.md](jam-security.md): jam host filter, pairing and tokens
- [navidrome.md](navidrome.md): Subsonic/Navidrome plugin setup
- [wiki/Security-Model.md](wiki/Security-Model.md) and
  [wiki/FAQ.md](wiki/FAQ.md): security model, backups/snapshots and common
  questions

## testing and performance

- [device-testing.md](device-testing.md): light/heavy device suites, Android
  8.1/9 notes and safety rules
- [performance.md](performance.md): baseline profiles, startup/PSS benchmark,
  low-end tiers, APK size/budget checks and recorded debug numbers
- [resource-measurements.md](resource-measurements.md): historical debug
  measurements

## build and release

- [reproducible-builds.md](reproducible-builds.md): release assets, toolchain,
  rebuild and verification steps, F-Droid notes
- [wiki/Building.md](wiki/Building.md): build and signing instructions
- [releases/README.md](releases/README.md): release notes and checklists

## removed docs

stale 1.0.0/1.0.5-era notes (`audio-quality.md`, `media3-owner.md`,
`playback-test-matrix.md`, `heavy-testing.md`, `release-audit-1.0.0.md`,
old release checklists) were removed in the 1.0.10 docs cleanup. current
behavior lives in the pages above.
