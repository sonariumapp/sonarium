# upstream sync policy

we track upstream nuclear (nukeop/nuclear) selectively. no blind merges, ever.
sonarium is an android-only fork; desktop-only surfaces are skipped.

what we take

- playback / stream resolution fixes
- plugin system and security fixes
- core store and queue logic fixes
- bug fixes that affect mobile

what we skip by default

- desktop-only servers and integrations (mpd, desktop discord ipc, desktop
  http remote control extras, window management, desktop keyboard shortcut ui)
- desktop ui and packaging (title bars, flatpak/appimage/wayland, desktop
  profiles)
- ai/ml dependencies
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

- took the **prefetch idea**. it was ported to our resolver instead of copying
  the file, because our resolver also carries cross-provider fallback, native-
  queue lookahead and the keep-audible transition.
- the item-resolver split was skipped. it is a useful cleanup, but our
  `streamResolution` has diverged enough that a direct port would regress the
  queue fixes. revisit if the playback split changes enough to be worth it.
- upstream snapshots/docs and the desktop release entries were skipped.

keep the policy: review one commit at a time, adapt, test on android, no blind
merges. the current fork boundary is documented in [fork-boundary.md](fork-boundary.md).
