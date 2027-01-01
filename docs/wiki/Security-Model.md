# security model

sonarium drops or hardens a few things from the upstream engine. here is the
honest list.

## not a rat

sonarium is not a remote access tool. it has no accessibility service,
device admin, overlay windows, screen capture, sms or contacts access, no
remote shell and no self-updater. the antivirus/play protect question, the
permission table and the apk verification steps are in [[trust]].

## removed

- telemetry. there is none here. no analytics or crash reporting
  libraries in the deps at all
- desktop services and desktop-only code. mpd, desktop discord ipc,
  windows mixer, desktop media controls and desktop window management are
  removed from this repository. the optional mobile discord rich presence host
  only binds to the official android discord app
- p2p sync and spotify account sync. the lan sync server, its pairing
  flow and the spotify handoff are gone
- stream verification. no artist, title or generated author id is sent
  to a third-party mapping service
- sponsorblock. the external segment lookup is gone
- the android self-updater and its apk installer bridge. android builds
  update through the store or the release page, never by downloading an
  apk inside the app

## built-in adblocker

the native http layer and the local stream proxy refuse a generated host list
compiled from the ad and privacy lists AdNauseam enables by default (EasyList
and EasyPrivacy), plus explicit ad and AI-widget hosts the lists miss. only
network host rules are used; path, cosmetic and scriptlet rules do not apply
to a native host filter. matching is exact or dot-parent, so
`evil-doubleclick.net` is not treated as doubleclick, and blocked requests
never leave the device.

provider and media hosts are allowlisted because a broad privacy list would
otherwise break their APIs: youtube, soundcloud, spotify, deezer, bandcamp,
discogs, musicbrainz, cover art archive, listenbrainz, last.fm, khinsider,
lrclib, kugou, qq music, github, the registries and the app itself. allow wins
over block.

sonarium does not reproduce AdNauseam's click simulation. only the network
list defaults are used. regenerate the list with
`node scripts/update-adblock.mjs`; the generated file is committed so release
builds stay offline and reproducible.

## strict offline

strict offline mode blocks non-loopback network destinations at the app api,
plugin `api.Http`, native `http_fetch`, the youtube resolver commands, the
monochrome native bridge, the stream proxy, download commands and the native
service artwork loader. stream candidates are re-checked before provider
lookups, stream resolution retries, recovery retries and native ExoPlayer
handoff, so direct provider urls and remote HLS sources are rejected before
they reach the webview audio element or ExoPlayer. loopback stays available so
local files, downloads and jam keep working.
remote artwork is filtered across the ui, player bar and media session paths.

it is not a complete firewall: a compromised ui or a view plugin running in the
page realm can still call `fetch` directly, and a stream already handed to the
audio element while strict offline is turned on continues until it is stopped
or fails. view plugin code still runs in the page realm (logic plugins are in a
hardened worker). local files and downloads remain playable while strict
offline is on.

## stream proxy

the local stream proxy binds `127.0.0.1` only, requires a random 128-bit
per-launch token in the `token` query parameter on every `/stream/`, `/local/`
and `/media/` data route, and refuses non-loopback cleartext upstreams,
ad/tracker hosts, and private or loopback proxy targets. the token is handed
only to the app WebView through the `stream_server_token` Tauri command and
compared in constant time; persisted local urls are rebound to the current
port/token when used. upstream response header waits are bounded to 30 seconds
and chunked fallback requests to 45 seconds. the SSRF checks still matter
because the app's own WebView is a caller: without them the proxy would be an
SSRF bridge into other loopback services. local `/local/` files are confined to
the canonical downloads directory so symlinks cannot escape, and `/media/`
files are limited to audio extensions under canonical shared storage.

## media session lyrics

the current track's lyrics are published as MediaSession extras
(`lyrics.lrc`, `lyrics.plain`, `lyrics.offset_ms`) so controllers can sync
them. any app with media-control or notification-listener access can read
them. they stay in the local session and are never uploaded by Sonarium, but
the privacy model has to say so.

## scoped writes

the webview downloads things (music, plugin zips). the download
command resolves the target path and refuses anything outside the
app's private data directory. it canonicalizes the parent and checks
it starts with the app data dir. so a compromised ui cannot write into
shared storage or overwrite arbitrary files. exporting a finished
download to your public downloads folder goes through the one
android bridge method that uses MediaStore, not raw file writes.

## sonarium jam

the http remote control server. see [[sonarium-jam]]. it is opt in and
off by default. every browser pairs with a qr code or a 6 digit code
and receives a per-device bearer token. only sha256 hashes of tokens
are stored, pairing is limited to 5 attempts per minute per address,
and devices can be revoked from the qr popover or with
`DELETE /api/v1/auth/revoke-all`.

it still filters callers by source ip and host header: private,
loopback and link local addresses only, and the host header must be an
ip, localhost, or a private dns name such as .lan, .local, .home,
.internal or .localdomain. a public domain gets a 403.

pairing is auth, but the transport is still plain http on the lan and
a hostile device on the same wifi can reach the pairing endpoint. do
not enable jam on public wifi.

## plugins

install plugins from the Sonarium marketplace; android is store-only and
refuses local plugin paths. the registry is verified with a pinned ed25519
signature, each install/update must carry a version, download url and sha256,
and the app refuses to extract a zip whose hash does not match. logic plugins
compile on the host and run in a dedicated web worker with a hardened global
scope and typed JSON-only RPC; the CSP has no `unsafe-eval`. native bridge,
file, DOM, storage and raw network globals are locked down before plugin code
runs. worker-hosted logic plugins cannot register custom views/widgets yet.
the worker is same-origin, not a process sandbox: own-property shadowing does
not remove `Object.getPrototypeOf(globalThis)` WebIDL methods and dynamic
`import()` of `blob:`/`data:` modules still runs in the worker realm, so a
hostile logic plugin can reach unshadowed worker primitives (documented in
`docs/plugin-isolation.md`). install only plugins you trust until a stronger
cross-origin/worker isolation host moves the worker boundary out of the realm.
custom view sources/plugins still run in the app page realm and can reach the
app DOM/bridge; that is the main remaining plugin isolation gap until phase 3
iframe isolation.

host-enforced permissions cover network scopes, guarded domain hosts
(`history`, `favorites`, `playlists`, `shell`), and global settings behind
`storage` (including cross-plugin namespace isolation). a missing or empty
`permissions` list keeps legacy full access for existing registry plugins;
`["none"]` opts into default-deny. unknown permissions are warnings and grant
nothing. auto-update is on by default. themes are schema-validated json css
vars under `themes/store`; they are not hash- or signature-pinned.

## encrypted backups

backups are encrypted with argon2id + aes-256-gcm and contain settings,
playlists, queue, favorites, downloads metadata and history; audio files,
downloads, plugins and existing backups are left out. restore checks archive
limits, paths and compression ratios, validates and migrates the SQLite
history database before replacing live files, clears stale WAL/SHM sidecars
and swaps the live history pool safely. after a successful restore the app
stops native playback and position checkpoints, then reloads so in-memory
stores cannot overwrite the restored files. a wrong passphrase or malformed
archive is rejected before live files are touched.

## local snapshots and portable copies

the app keeps up to five rolling local snapshots in `backups/auto/` inside
app data. snapshots include the same user data files as an encrypted backup
(settings, favorites, playlists, queue, downloads metadata, themes and the
SQLite history database) and stay on the device in plain files, just like the
live stores they copy. on startup a missing, empty or corrupt favorites or
library state is restored automatically from the newest snapshot that passes
zip, JSON and history database validation; first installs and good live data
are left alone, and manual restores refresh the snapshot so restoring an
empty archive cannot be undone by an older snapshot.

`Save portable copy` creates an unencrypted zip archive with a versioned
manifest for moving data between phones or file storage. it contains the same
data files as backups, leaves audio files, plugin code and installed plugins
out, and drops setting keys whose names look like secrets (API keys, tokens,
passwords, credentials). portable restore validates the manifest version,
archive limits, paths and history database before replacing live files; older
SNRB1 encrypted backups keep restoring through the passphrase flow.

