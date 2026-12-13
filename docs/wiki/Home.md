# sonarium

sonarium is an android music player based on nuclear by nukeop,
through ivan's nuclear-mobile fork. same idea, rebuilt for phones.

- android first. tauri webview ui, media3 media session for the
  notification, lock screen and widget. the native media3 engine can own
  playback, or the webview can keep the dsp, see [[playback]]
- 1.0.3: native monochrome playback streams directly from the provider,
  falls back across installed sources when one is blocked, recovers from a
  stalled buffer, and keeps the queue playing across next/previous and
  bluetooth route changes
- lossless streaming: monochrome flac up to 24-bit / 96 khz, with the real
  depth and rate in the stream picker
- local files, downloads, playlists, lyrics
- plugins still work, nuclear marketplace included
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

1.0.3 is the current stable release. 1.0.4 is the playback reliability
cycle: prefetched next tracks, lower start latency, a proper playback state
machine, and a bluetooth/call pass. apk releases on
[github releases](https://github.com/sonariumapp/sonarium/releases).
no f-droid yet.
