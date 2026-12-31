# xiaomi hyperos island

hyperos 3 ships a "super island" notification surface. it is vendor-specific
and optional: the standard media3 notification already covers the lock screen,
notification shade, bluetooth and headset controls on every android device.

## what an island module would do

- detect hyperos (`ro.mi.os.version` / manufacturer) and only then register a
  custom notification layout
- mirror the same playback state the media session already has: title, artist,
  artwork, play/pause, next/previous, position
- fall back silently to the standard notification on any other rom, or when the
  island api changes

## rules

- opt-in setting, off by default. a vendor surface is not worth a crash on a
  device we cannot test.
- no new data source. the island reads the same `NowPlaying` snapshot and the
  same media session that already exist.
- no custom service, no second player, no extra permissions.
- test on a real hyperos 3 device before shipping. without that, the module
  stays planned, not merged.

## reference

`ginozza/Atomic` (AGPL-3.0, same nuclear mobile base) has a working
implementation in `HyperIslandNotificationManager.kt` and `layout_island_*.xml`.
it is a useful reference for the notification extras and receiver, not code to
copy blind.

## status

planned for after 1.0.0 audio work. hyperos devices keep the standard media3
notification until then. MIUI 14 and Android 13 permission, service and settings
notes live in `docs/miui14.md`.
