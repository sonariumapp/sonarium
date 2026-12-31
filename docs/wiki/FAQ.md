# faq

## does it collect data?

no. no analytics, no crash reporting, no tracking libraries in the
build. listening history is stored locally on your device for the
stats pages and goes nowhere.

## is it a rat or malware? why did my antivirus warn me?

no. sonarium is an agpl music player, not a remote access tool. it is not on
the play store yet, so every sideloaded build triggers the same play protect
"unknown app" prompt that f-droid apps get. an antivirus can also flag a
self-signed player that uses a webview and a media service; that is a
heuristic, not evidence.

it does not request accessibility, device admin, overlay, sms, contacts,
location, camera or screen capture, and it has no remote shell or self-updater.
the source and the apk hashes are public. the full explanation, permission
table and verification steps are in [trust](TRUST.md).

## why does it need internet?

because it is a streaming player. the app talks to the nuclear
related metadata and streaming apis to search, resolve stream urls,
fetch lyrics and artwork. the plugin marketplace and first-run default
plugin downloads and streaming also need network. sonarium does not download a
yt-dlp helper. the app does not update itself; updates come from the store or
the release page. if you only
play local files you can use it offline.

strict offline mode blocks non-loopback requests at the app api, plugin
`api.Http`, monochrome native bridge, stream proxy, YouTube resolver commands
and native artwork loaders; loopback stays allowed so local files and downloads keep
working. it is not a full network firewall: raw webview fetch paths and
direct/HLS audio stream urls are not covered yet.

## how does backup restore work?

backups are encrypted with argon2id + aes-256-gcm and contain settings,
playlists, queue, favorites, downloads metadata and history, not audio
files or plugin code. restore rejects malformed, truncated, duplicate or
unsafe-path archives and validates and migrates the SQLite history
database before replacing live files. it then stops native playback,
clears stale WAL/SHM sidecars, reloads the app and replaces only the
backed-up data files; audio downloads and installed plugins are untouched.

sonarium also keeps rolling local snapshots on the device and restores one
automatically if favorites or library data goes missing or is empty after an
update. `Restore last snapshot` in preferences restores the newest valid one
by hand. `Save portable copy` writes an unencrypted archive with a versioned
manifest for another phone or file storage; it leaves out audio, plugin code
and secret-shaped setting keys (API keys, tokens, passwords). older
encrypted backups still restore with their passphrase.

## why are p2p sync, spotify sync and stream verification gone?

they were removed on purpose. p2p/lan sync duplicated jam's listener and kept
peer state for a feature that does not help one phone. spotify account sync
needed cookies or a loopback oauth handoff, which breaks the no-accounts rule.
stream verification sent artist, title and a generated id to a third-party
mapping service. the self-updater, sponsorblock, telemetry, wrapped stats, mcp
and lsp are gone for the same kind of reason: less attack surface, no hidden
accounts or external lookups. the full list with evidence is in
[[removed-features]].

## will it be on f-droid?

planned, not yet. see [[installation]] and [[roadmap]].

## is it free?

fully. no accounts, no store, no microtransactions, no google play
anything. the whole app is agpl and every feature is in the build you
download.

## how do i verify an apk?

from 1.0.0 each release publishes `sonarium-<version>.apk.sha256`, a
`release-manifest.json` and a build provenance attestation on github.
compare the checksum:

```bash
sha256sum sonarium-*.apk
```

and check the signature matches our release key:

```bash
apksigner verify --print-certs sonarium-*.apk
```

the cert fingerprint should match across releases from us. from
beta.3 onward the release key is fixed. beta.1 was signed with a debug
key and beta.2 was unsigned, so their fingerprints will not match. if
you build from source you skip the trust question entirely, that is
the best verification there is.

## what is the google developer verification warning?

starting in 2026/2027 google will require every developer to submit personal
identity details before an app can run on a certified android device with play
services. sonarium uses the
[FreeDroidWarn](https://github.com/woheller69/FreeDroidWarn) library to show
that notice once per app version, with links to the alternatives.

the practical options are: use a free android system without play services
(lineageos, /e/os, calyxos, grapheneos), remove play services if it is a system
app, or keep installing apps over adb. a device without play services, like
lineageos, is not subject to the certified-device requirement.

## what if an artist is blocked in my country?

sonarium keeps several streaming sources. a track that the active source
cannot serve falls through to the other installed providers, so a creator
missing from one catalogue in your region can still play from another. if
every configured source is blocked, import the album or track as a local
file; local playback never touches a provider.

sonarium does not ship a vpn or proxy and does not bypass a provider's
geo-block itself. it works normally when you route it through your own vpn or
per-app proxy.

## why does audio pause when i unplug headphones or change bluetooth?

a move back to the phone speaker or a usb headphone/speaker disconnect
pauses cleanly and releases audio focus. from 1.0.3 a change to a
bluetooth or cast route no longer pauses, and a brief "not playing" state
while a stream starts no longer stops it. 1.0.6 also reports the routed
Bluetooth profile and device-supported sample rates (up to 96 kHz for
LDAC-capable headsets) in diagnostics; Android still negotiates the codec
and owns the mixer path, so Bluetooth is never claimed bit-perfect. bluetooth
hardware coverage is still thin; report the headset/car model if something
misbehaves.

## does it run on android 8.1?

yes, `minSdk 27`. the oreo storage, notification and foreground-service paths
are built and audited, but there is no oreo device in the test lab yet, so
treat 8.1 as best-effort until a real run is reported (android 8.1/9 remain
pending in the release checklist).

## does it work with a vpn or proxy?

yes. streams resolve over normal http(s) requests and built-in resolvers,
nothing phones home, so routing it through a vpn or a socks/http proxy in an
android per-app vpn setup is fine.

## why is it called sonarium if it is based on nuclear?

because it is a fork with its own identity, not a reskin of nuclear's
name. nuclear is the engine and the upstream we sync from. sonarium is
the android product built on it, with its own decisions about security
and mobile behavior. credit belongs to nukeop and nuclear contributors
and to ivan for nuclear-mobile, and the license stays agpl 3.0.

## can i build it myself?

yes. see [[building]].

## is there an ios version?

no. android only.
