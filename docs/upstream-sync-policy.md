# upstream sync policy

we track upstream nuclear (nukeop/nuclear) selectively. no blind merges, ever.

what we take
- playback / stream resolution / yt-dlp fixes
- plugin system and security fixes
- core store and queue logic fixes
- bug fixes that affect mobile

what we skip by default
- desktop-only servers (mpd, http remote control extras, discord rpc)
- desktop ui (title bar, window management, keyboard shortcuts)
- ai/ml dependencies (onnx, ort, that stuff)
- telemetry of any kind
- features that add maintenance without making listening better on mobile

how it works
1. review every upstream change one by one. never blind-merge.
2. ask: does it touch playback, resolver, plugins or security on android?
3. adapt it to mobile. no desktop-only paths, minimal deps.
4. run mobile lint, type-check, tests and the android build before merging.

## player@1.59.0 review (2026-12-13)

upstream shipped `player@1.59.0` with a stream prefetcher, a split of the item
resolver from the resolution service, and a `streamPrefetchCount` setting.

decision:

- take the **prefetch idea** for 1.0.4. port it to our resolver instead of
  copying the file, because our resolver also carries cross-provider fallback,
  native-queue lookahead and the keep-audible transition.
- do **not** blind-merge the item-resolver split. it is a useful cleanup, but
  our `streamResolution` has diverged enough that a direct port would regress
  the 1.0.3 queue fixes. revisit it when the playback state machine lands.
- skip the upstream snapshots/docs and the desktop release entries.

keep the policy: review one commit at a time, adapt, test on android, no
blind merges.
