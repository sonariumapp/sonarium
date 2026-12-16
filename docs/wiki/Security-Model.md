# security model

this fork drops or hardens a few things from nuclear. here is the
honest list.

## not a rat

sonarium is not a remote access tool. it has no accessibility service,
device admin, overlay windows, screen capture, sms or contacts access, no
remote shell and no self-updater. the antivirus/play protect question, the
permission table and the apk verification steps are in [[trust]].

## removed

- telemetry. there is none here. no analytics or crash reporting
  libraries in the deps at all
- desktop servers. mpd and discord rich presence are never initialized
  on android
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

## stream proxy

the local stream proxy binds `127.0.0.1` only, requires a random 128-bit
per-launch bearer token on every stream/local/media data route, and refuses
non-loopback cleartext upstreams, ad/tracker hosts, and private or loopback
proxy targets. the token is handed only to the app WebView through a Tauri
command and compared in constant time; persisted local urls are rebound to the
current port/token when used. the SSRF checks still matter because the app's
own WebView is a caller: without them the proxy would be an SSRF bridge into
other loopback services. local files are served separately and are limited to
audio extensions under shared storage.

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

install plugins from the marketplace. each release is pinned with a
sha256 and the app refuses to extract a zip whose hash does not match.
themes work the same way and run as styles and limited react trees.

