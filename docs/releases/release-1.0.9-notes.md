# sonarium 1.0.9

Android audio and focus reliability, Discord RPC fixes, Monochrome fallback
fixes, plugin isolation hardening, low-end phone support, Android Auto/car
support, PonyDroidOS support and performance improvements.

## highlights

- audio focus and calls: videos and calls pause Sonarium, transient/can-duck
  loss pauses with call/SCO-aware resume polling, and the foreground
  notification stays alive through long calls so resume state is kept.
- Bluetooth and audio stability: system effects are disabled on remote routes
  (fixing earbud interference), neutral DSP never creates or rebinds effects,
  ExoPlayer mirror churn and repeated effect writes are removed, and USB
  exclusive fallback is safer.
- Android Auto and car support through a MediaLibraryService session with
  browse/search/transport controls and full metadata.
- PonyDroidOS R / Kyocera GRATINA KYF42 support: keypad navigation, compact
  320dp layout, outer-screen MediaSession metadata and low-RAM adaptation.
- low-end and older phone support: automatic device-tier performance mode,
  reduced work, smaller artwork/widget bitmaps, lower cache budgets and safer
  Android 8.1+ compatibility.
- mobile network speed: DNS cache, pooled HTTP/2 keepalive clients, 1 MiB
  pipelined stream chunks, request coalescing and next-track prefetch after
  local playback.
- memory reductions: smaller SQLite pool/page cache, bounded history reads,
  low-memory cache trimming, fixed local-import blob URL leak and widget
  bitmap retention.
- Discord Rich Presence host is registered in the Tauri permission manifest
  and capability; local Binder frames now settle after a successful
  transaction instead of waiting for a nonexistent acknowledgement, so
  presence shows in the official Discord client; status parsing, app id
  validation and rate limiting are fixed.
- missing-artwork placeholder tiles use separate
  `--artwork-placeholder-bg` and `--artwork-placeholder-icon` theme tokens.
- Monochrome no longer silently falls back to YouTube on Cloudflare challenges,
  slow searches or lookup timeouts; challenge origin matches Turnstile
  message parents.
- plugin worker isolation and capability hardening, Rust archive/download/
  privacy hardening, translation backfill for all locales, F-Droid 1.0.8
  metadata, and remaining desktop-only code removal.

## android build

- version `1.0.9`, versionCode `1000090`
- one universal APK with `arm64-v8a` and `armeabi-v7a`
- `minSdk 27` (Android 8.1), `targetSdk 36`, `compileSdk 36`
- signed with the Sonarium release key (certificate SHA-256
  `c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6`)

## verification

- phone tests on Nord `3b9e5721` (Android 17): route audit 11/11, provider
  matrix 12/12, light suite 35/35, heavy suite 73/73 (1 skipped for PIN
  safety), Kotlin unit tests passed.
- hardware-only items still to verify on physical devices: Bluetooth headset
  and car head unit, incoming calls, Android Auto head unit, USB DAC, and
  Kyocera KYF42 PonyDroidOS.

## re-release note

- v1.0.9 was re-released on 2026-12-31 with the Discord RPC frame-delivery
  fix and placeholder theming. The earlier v1.0.9 asset (93,343,590 bytes,
  SHA-256 b8cb523a8156b31d9c4ffc0d66b016c3073b5b2649698ba3b6918ac5616461a4)
  was replaced by explicit maintainer instruction; the new SHA-256 is
  published with the release and in scripts/apk-budget.json.
