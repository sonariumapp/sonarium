# sonarium

sonarium is an android music player based on nuclear by nukeop,
through ivan's nuclear-mobile fork. same idea, rebuilt for phones.

- android first. tauri webview ui, media3 media session for the
  notification, lock screen and widget. the native media3 engine is the
  default player on android; the webview player remains available when
  `playback.nativeAudio` is off, see [[playback]]
- 1.0.6 (in preparation on `dev`): exclusive USB output opt-in on Android
  14+, plugin logic worker isolation with CSP without `unsafe-eval`, storage
  breakdown and cache clearing, history retention, baseline profiles and APK
  budget checks, Smart Shuffle, Bluetooth delay and Cloudflare-check fixes,
  Hebrew localization with RTL layout support, the Sonarium brand default
  theme, and HoloMarket/Komi Store release support
- 1.0.5: native media3 default with audio focus handling and synced system
  controls, per-launch stream proxy token, strict-offline artwork filtering,
  plugin `["none"]` default-deny capability mode, safer backup restore, and
  monochrome wrong-version reporting
- lossless streaming: monochrome flac reported up to 24-bit / 96 khz, with
  the provider's reported depth and rate in the stream picker
- local files, downloads, playlists, lyrics
- plugins still work through the sonarium plugin registry, which syncs
  upstream nuclear plugins
- android audio remains non-exclusive and mixed by android; no bit-perfect
  claim
- nuclear related apis only. no random apis, no llm stuff
- no telemetry, no tracking
- agpl 3.0 only. package is com.sonarium.app

pages

- [[installation]] get the apk
- [[building]] build it yourself
- [[security-model]] what we removed and why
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

1.0.5 is the current published release. 1.0.6 is version-bumped and prepared
on `dev`, not tagged or released, with the changes listed in [[roadmap]]. apk
releases on
[github releases](https://github.com/sonariumapp/sonarium/releases), indexed on
[Komi Store](https://komistore.app/), with HoloMarket submission pending review.
no f-droid yet.
