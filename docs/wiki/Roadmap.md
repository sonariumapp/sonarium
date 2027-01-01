# roadmap

in order of intent, not in order of promises. this is a hobby scale
project and things move when they move.

## 1.0.10 - MIUI 14 and library preservation (work in progress, not released)

current dev tree, no tag or published release:

- MIUI 14 / Android 13 permission flows: notification permission is requested
  from the UI instead of at activity start, local audio permission is asked
  only when scanning local music, and denial falls back to app settings
- Xiaomi/Redmi/POCO detection via MIUI/HyperOS properties, safe autostart,
  battery and notification settings shortcuts with `resolveActivity` fallback,
  and a Downloads drawer Xiaomi guide with offline/built-in steps when
  strict offline is on or the guide fetch fails
- library preservation: legacy favorites, playlist and queue format
  migration; rolling automatic local snapshots (up to five in app data) with
  validated restore when live data is missing, empty or corrupt; manual
  `Restore last snapshot`; portable plain-zip export/import with a versioned
  manifest and secret-shaped settings redacted; encrypted SNRB1 backups stay
  compatible
- verification pending: Redmi Note 10S / MIUI 14 hardware pass and
  on-device library migration/snapshot/portable backup checks. see
  [release-1.0.10-checklist.md](../releases/release-1.0.10-checklist.md)

## 1.0.9 - audio focus, Android Auto, Discord RPC and low-end phones (published 2026-12-31)

- native Media3 focus state machine: calls, videos and other apps pause
  playback, transient/can-duck loss pauses with call/SCO-aware resume polling,
  refused requests back off, stale callbacks are ignored, and the foreground
  notification stays alive while paused for focus
- Bluetooth/route handling: shared route policy for A2DP, SCO, LE Audio,
  hearing aids, USB, HDMI and wired devices; noisy-route broadcasts keep
  playing on remote routes; system audio effects are disabled on remote routes
  and neutral DSP does not create or rebind effects
- Android Auto/car MediaLibraryService browse, search and playback control
  over the current queue, with automotive metadata/artwork/queue fallback
- Discord Rich Presence host wired through the Tauri permission manifest and
  capability; local Binder frames settle after a successful transaction so
  presence shows in the official Discord client; `sonarium-mobile-rpc` 0.2.1
- PonyDroidOS R / Kyocera GRATINA KYF42 keypad navigation, compact 320dp
  layout, outer-screen MediaSession metadata and low-RAM adaptation
- low-end/older phone device tiers, reduced work, smaller artwork/widget
  bitmaps and lower cache budgets; mobile network and memory reductions
- Monochrome no longer silently falls back to YouTube on Cloudflare
  challenges, slow searches or lookup timeouts

released and re-released 2026-12-31 with the Discord RPC frame-delivery fix
and separate `--artwork-placeholder-bg` / `--artwork-placeholder-icon` theme
tokens.

## 1.0.8 - presence, lyric translation and hardening (published 2026-12-25)

- Discord Rich Presence host capability and opt-in Fluxer/Stoat custom status
  through the mobile RPC plugin, backed by the official Discord app local
  Binder RPC service
- lyric translation through a configurable LibreTranslate-compatible server
  with endpoint and API key settings, batching, bounded cache and strict
  offline blocking
- stream resolution resilience, bounded loopback proxy chunks, native Media3
  queue/seek/cleanup fixes, plugin lifecycle cleanup, fail-closed registry
  signature verification, persisted-store sanitization
- desktop-only code, settings and dependencies removed

## 1.0.6-1.0.7 - performance, plugin isolation and storage

- 1.0.6: logic plugins moved to a dedicated Web Worker with typed JSON RPC
  and CSP without `unsafe-eval`; exclusive USB output opt-in on Android 14+
  with automatic mixer fallback and no DSD claim; storage breakdown and safe
  clear cache; history retention; baseline profiles; R8 shrinking and APK
  size budgets in CI; Smart Shuffle; Bluetooth/LDAC diagnostics; Cloudflare
  playback check watchdog; Hebrew localization and RTL layout; Sonarium brand
  theme default
- 1.0.7: performance mode and Android battery saver reduce real work, native
  audio engine is built in with no toggle, permanent focus loss no longer
  auto-resumes, noisy-route handling pauses when the route cannot be confirmed
  as remote, history database corruption recovery, unused legacy dashboard
  widget code removed

## still open

- Bluetooth and call hardware matrix: A2DP/LDAC/AVRCP/LE/hearing aid/car head
  unit, incoming/outgoing calls, focus duck/pause/resume, noisy route,
  disconnect/reconnect, earbud interference confirmation
- Android Auto / car head unit hardware pass
- PonyDroidOS R / Kyocera KYF42 hardware pass (keypad, outer screen,
  Discord/Discord-free, audio focus, low-RAM behavior; no device in lab)
- S26 (`RFGL718660Y`) device pass (not connected during the 1.0.9 pass)
- Android 8.1/9 hardware/emulator pass and broader Android 15-17 UI/a11y
- USB DAC exclusive/bit-perfect/DSD hardware pass
- release-build perf/PSS on Nord and S26 (debug numbers only so far)
- F-Droid 1.0.9+ recipe entry (1.0.8 metadata exists; no F-Droid build
  published)
- phase-3 plugin view iframe isolation (views still render in the app page
  realm; logic worker remains same-origin containment)
- full state restore across process death (current item/queue/order/position/
  repeat/shuffle/paused plus native service snapshot)
- strict-offline raw WebView fetch path and direct HLS URL coverage
- low-end/older phone hardware checks (armv7, 1-2 GB devices, Android 8.1/9
  WebView 61/66)

## native app

the current app is a tauri webview ui over a rust core. the plan is a
fully native jetpack compose app that keeps the sonarium backend: same
streaming, same plugin ideas, same data model. the webview version is
not a detour, it is the working baseline that defines what the native
app has to beat.

keeping the sonarium backend also means the selective upstream sync
stays relevant. we take playback, resolver, plugin and security fixes
from upstream and skip desktop only stuff. see
[upstream-sync-policy.md](../upstream-sync-policy.md).

## one distribution

there is no in-app updater. updates happen through your app source,
f-droid when available, or a manual apk install. the app never downloads and
installs an apk by itself.

## stable releases

1.0.0 shipped in december 2026. 1.0.9 is the current published release
(released and re-released 2026-12-31). 1.0.10 is in progress on dev and not
released. patch releases follow the same signing key, so they upgrade in
place. hotfixes are patch releases with a short changelog; published release
assets are immutable and replacing one requires an explicit maintainer
instruction and a published sha-256.

## hifi audio

the android audio paths are honest about their limits: replaygain comes from
local tags, dsp bypass / external eq mode neutralises Sonarium's dsp
(including the native chain), and the dsp tab shows the active output device
and sample rate. native Media3 and webview output default to non-exclusive
audio mixed by Android, so there is no bit-perfect claim on that path.

1.0.6 added an opt-in Android 14+ exclusive USB path that pins Media3's
AudioTrack to a USB DAC and requests `BIT_PERFECT` mixer attributes when the
DAC advertises a matching format, with automatic mixer fallback. it is not a
custom USB host driver, DSD/DoP is not supported, and no DAC hardware
verification has been run yet. Android still negotiates Bluetooth codecs such
as LDAC and owns the mixer path.

## jam hardening

[[sonarium-jam]] pairs every browser with a revocable device token.
remaining work is transport hardening: jam is still plain http on the
lan. keep it off on shared wifi, and revoke devices you no longer use.

## not planned

- telemetry, ever
- ai features, llm integrations, chatbots
- app store distribution or in-app apk self-updates
- desktop support. sonarium is android only
- microg signature spoofing (external platform dependency)
- claiming bit-perfect/hi-res quality on the Android mixed output path
