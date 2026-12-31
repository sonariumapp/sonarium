# removed features

sonarium keeps the nuclear engine and the parts that make listening better on
android. it does not carry every upstream surface. this page records what was
removed and why. the file-level boundary is in
[fork-boundary](../fork-boundary.md).

## p2p and lan sync

removed in beta.6, together with the lan sync server and its pairing flow. the
server let two devices replicate library and queue state over the local
network. it duplicated jam's pairing and listener surface, kept peer state and
token material around, and did not improve listening on one phone. jam stays
for remote control, not for library replication.

## spotify account sync

removed. it needed account cookies or a loopback oauth handoff, which breaks the
no-accounts rule and adds a credential path to a music player. public spotify
playlists can still be imported read-only by url; that covers the migration
case without an account.

## stream verification

removed, including the third-party mapping service. the check sent artist,
title and a generated author id to an external service on every track. it was
both a privacy leak and unreliable. the app now retries candidates, resolves a
fresh url on 403/stale streams, and uses the local host blocklist.

## sponsorblock

removed. it looked up segments per track on an external service. the local
host blocklist in the http layer and stream proxy covers ad and tracker hosts
without a per-track third-party call.

## self updater and in-app apk install

removed. there is no updater plugin, no updater artifact and no apk installer
bridge. android updates through the signed release page or obtainium, or an
app store that ships the same signed apk (f-droid when available). an app that
can download and silently replace itself is a much larger attack surface than
a signed release the user installs.

## telemetry, wrapped stats and vibe cards

removed. there is no analytics, crash reporting or server-side listening
profile. history and stats are local to the device. the wrapped and vibe
surfaces depended on that kind of profile and were not carried over.

## mcp and lsp

not ported. they are desktop and llm developer surfaces with no mobile
listening value, and they add dependencies and code paths that would have to be
maintained and secured.

## desktop app and services

sonarium is android-only. mpd, desktop discord ipc, the windows mixer, desktop
media controls, desktop window management, flatpak/appimage/wayland setup,
title bar/frameless controls, desktop profiles, desktop yt-dlp setup and
verification, the desktop keyboard-shortcuts settings ui, the local plugin
loader branch, the unused fs watch capability and upload plugin wiring, and
unused desktop branding assets/copy are removed from this tree. android does
not carry desktop cfg branches or desktop-only dependencies.

the optional mobile discord rich presence host is separate: it binds to the
installed official discord android app's local binder rpc service, cannot run
without that app, and uses no discord login, token or bundled sdk. hardware
keyboard/keypad handling remains for hardware keyboards and keypads.

## what this is not

this is not a claim that upstream is bad. nuclear is the engine and the
upstream we sync from. playback, resolver, plugin and security fixes still
flow in selectively. the removals are product and threat-model decisions for a
private, account-free android player, not a fork of everything for its own
sake.
