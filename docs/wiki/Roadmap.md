# roadmap

in order of intent, not in order of promises. this is a hobby scale
project and things move when they move.

## 1.0.6 - performance, plugin isolation and storage (tagged 2026-12-21)

the 1.0.6 tree keeps hardening playback and security while adding controls:

- exclusive USB output is opt-in on Android 14+ and requests bit-perfect mixer
  attributes when the DAC advertises a matching format, with automatic mixer
  fallback and no DSD claim
- logic plugins run in a dedicated Web Worker over typed JSON RPC and CSP drops
  `unsafe-eval`; view plugins still render in the app page and await the phase-3
  iframe host
- storage breakdown plus safe Clear cache, history retention, baseline
  profiles, R8 shrinking and APK size budgets in CI
- Smart Shuffle, Bluetooth route-change delay fix, and a Cloudflare playback
  check watchdog with retry and cancel instead of an endless spinner

still pending: Android 8.1/9 hardware/emulator pass, Bluetooth/call matrix,
view plugin iframe isolation, and full native/WebView state restore across
process death.

## 1.0.5 - hardening and native playback polish (published 2026-12-16)

the 1.0.5 tree focused on trust and reliability rather than new surface area:

- native Media3 play confirmation is ownership-correct (ExoPlayer transport
  state is authoritative, live native sessions survive WebView recreation)
- the local stream proxy requires a per-launch token; SSRF/DNS/redirect and
  backup restore paths have regression coverage
- Hide Slop is unified with explanations and source metadata; missing or
  empty plugin permission lists keep legacy access for existing registry
  plugins, `["none"]` opts into default-deny, and cross-plugin global settings
  namespaces are blocked
- strict-offline mode filters remote artwork across UI and media session,
  Monochrome reporting/challenge recovery is wired, and the stream picker has
  explicit resolving/error/retry and wrong-version/platform-switch actions
- release engineering pins workflow actions, verifies provenance and checks
  changelog consistency; Sonarium light/heavy device torture scripts live in
  `scripts/`

still pending after 1.0.5: Android 8.1/9 hardware/emulator pass, Bluetooth/call
matrix, and full native/WebView state restore across process death. exclusive
USB audio transport and phase-2 logic plugin worker isolation landed in 1.0.6.

## 1.0.4 - playback reliability

the 1.0.4 patch focused on making the native engine boring:

- prefetch the next queue items so next/auto-advance start without a provider
  round trip
- return the playable url before metadata/flac header enrichment and fetch
  those in parallel (landed in the 1.0.4 tree)
- a stall watchdog (landed) and an explicit playback state machine to replace
  the current guard windows
- restore exact position and player state after process death (position
  restore landed in 1.0.5; full state restore is still pending)
- bluetooth/call hardware pass: a2dp, avrcp, car head unit, duck/resume
- monochrome 404 vs 429/timeout handling and challenge only on an explicit
  play
- android 8.1/9 emulator pass, or the claim stays static-only in release copy

the 1.59 upstream stream prefetcher is the reference for the first item; the
rest of that release's resolver split is reviewed but not merged.

## native app

the current app is a tauri webview ui over a rust core. the plan is a
fully native jetpack compose app that keeps the nuclear backend: same
streaming, same plugin ideas, same data model. the webview version is
not a detour, it is the working baseline that defines what the native
app has to beat.

keeping the nuclear backend also means the selective upstream sync
stays relevant. we take playback, resolver, plugin and security fixes
from nuclear and skip desktop only stuff. see
[docs/upstream-sync-policy.md](https://github.com/sonariumapp/sonarium/blob/master/docs/upstream-sync-policy.md).

## one distribution

there is no in-app updater. updates happen through your app source,
f-droid ideally, or a manual apk install. the app never downloads and
installs an apk by itself.

## stable releases

1.0.0 shipped in december 2026. 1.0.6 is the current tagged release (annotated
`v1.0.6`, 2026-12-21); GitHub release publication/workflow was still in
progress when this was written. patch releases follow the same signing key, so
they upgrade in place. hotfixes are patch releases with a short changelog; a
published version is never replaced again.

## hifi audio

the current android audio paths are honest about their limits: replaygain
comes from local tags, dsp bypass / external eq mode neutralises Sonarium's
dsp (including the native chain), and the dsp tab shows the active output
device and sample rate. both native Media3 and webview output are still
non-exclusive and mixed by Android, so there is no bit-perfect claim.

1.0.6 adds an opt-in Android 14+ exclusive USB path that pins Media3's
AudioTrack to a USB DAC and requests `BIT_PERFECT` mixer attributes when the
DAC advertises a matching format, with automatic mixer fallback and no
hardware verification yet. it is not a custom USB host driver and DSD/DoP is
still not supported; native DSD remains future work.

## jam hardening

[[sonarium-jam]] pairs every browser with a revocable device token.
remaining work is transport hardening: jam is still plain http on the
lan. keep it off on shared wifi, and revoke devices you no longer use.

## not planned

- telemetry, ever
- ai features, llm integrations, chatbots
- app store distribution
- desktop support beyond what the fork inherited. android only
