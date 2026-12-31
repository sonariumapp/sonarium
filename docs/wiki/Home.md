# sonarium

sonarium is an android-only music player based on nuclear by nukeop,
through ivan's nuclear-mobile fork. same idea, rebuilt for phones.

- android only. tauri webview ui over a rust core, with a native
  media3/exoplayer playback path inside the media library session service for
  the notification, lock screen, widget, Bluetooth/headset controls and Android
  Auto/car. the native engine is built in as the default with no playback
  toggle; the webview path remains a fallback when native playback is
  unavailable, see [[playback]]
- current published release: 1.0.9 (tagged and re-released 2026-12-31 with
  the Discord RPC frame-delivery fix and separate placeholder theme tokens).
  1.0.10 is work in progress in the dev tree, not tagged or released; it adds
  MIUI 14 / Android 13 permission handling and library preservation (legacy
  favorites/playlist/queue migration, rolling local snapshots and portable
  backups)
- 1.0.6-1.0.9 highlights: plugin logic worker isolation and host-enforced
  capabilities, exclusive USB output opt-in on Android 14+, storage breakdown
  and safe cache clearing, history retention, baseline profiles and APK
  budgets, Smart Shuffle, Bluetooth/audio focus/call fixes, Android Auto/car
  MediaLibraryService, Discord Rich Presence host and `sonarium-mobile-rpc`
  0.2.1, low-end/older phone device tiers, PonyDroidOS R / Kyocera GRATINA
  KYF42 support, Hebrew/RTL localization, the Sonarium brand default theme,
  mobile network and memory reductions, and remaining desktop-only code
  removal
- lossless streaming: monochrome flac reported up to 24-bit / 96 khz, with
  the provider's reported depth and rate in the stream picker
- local files, downloads, playlists, favorites, lyrics, backups
- plugins use the sonarium plugin registry, which syncs upstream nuclear
  plugins. logic plugins run in a dedicated Web Worker with host-enforced
  capabilities; view plugins still render in the app page until phase-3
  iframe isolation, so install only plugins you trust (see [[plugins]])
- android audio is non-exclusive and mixed by android by default; no
  bit-perfect claim. opt-in exclusive USB output on Android 14+ has no DSD
  support and no DAC hardware verification yet
- nuclear related apis only. no random apis, no llm stuff
- no telemetry, no tracking
- agpl 3.0 only. package is com.sonarium.app

pages

- [[installation]] get the apk
- [[building]] build it yourself
- [[security-model]] what we removed and why
- [[trust]] antivirus warnings, permissions and apk verification
- [[removed-features]] what was removed and why
- [docs/README.md](https://github.com/sonariumapp/sonarium/blob/dev/docs/README.md) repo doc index
- [[sonarium-jam]] control the player from a browser
- [[api]] the jam http api and pairing
- [[plugins]] how the plugin system works
- [[playback]] stream resolution and native audio
- [[roadmap]] where this goes next
- [[faq]]

upstream

we track nuclear selectively. see
[docs/upstream-sync-policy.md](https://github.com/sonariumapp/sonarium/blob/dev/docs/upstream-sync-policy.md)
in the repo.

status

1.0.9 is the current release (annotated `v1.0.9`, re-released on GitHub and
GitCafe 2026-12-31). 1.0.10 is in progress on dev and has not been tagged or
released. apk releases on
[github releases](https://github.com/sonariumapp/sonarium/releases), indexed on
[Komi Store](https://komistore.app/) and submitted to HoloMarket after
verification. no f-droid build yet.
