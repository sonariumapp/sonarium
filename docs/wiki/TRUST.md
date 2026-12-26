# trust, antivirus warnings and "is this a rat?"

short answer: no. sonarium is an agpl music player, not a remote access tool.
this page explains what it does, what it does not do, and how to check the
apk yourself instead of trusting a warning dialog.

## why people ask

sonarium is not on the play store yet. android therefore treats the apk as an
unknown app, and play protect shows the same "unsafe app blocked" or "app
scanned" prompt it shows for every sideloaded build, including f-droid apps.
an antivirus can also flag a self-signed, sideloaded player because it packs a
webview, a native media service, an adblock host list and a plugin loader.
those are heuristics, not evidence of a rat.

a real rat needs things sonarium does not have: accessibility service access,
device admin, overlay windows, sms or call access, contacts, location,
screen capture, or a remote command server. the manifest below does not ask
for any of them.

## what sonarium is

- a fork of nuclear, agpl 3.0, with the source public:
  <https://github.com/sonariumapp/sonarium>
- local-first: local files, downloads, lyrics and the queue work offline
- no accounts, no telemetry, no analytics, no crash reporting, no ads
- no self-updater. the app never downloads and installs another apk

## permissions and why

| permission | why |
| --- | --- |
| internet | search, stream and fetch artwork/lyrics from the providers you choose |
| wake lock | keep playback alive with the screen off |
| foreground service (media playback) | the media notification and lock screen controls |
| notifications | the playback notification on android 13+ |
| read media audio | only when you scan local music |
| ignore battery optimizations | optional prompt so android does not freeze playback |
| vibrate | optional haptics |

it does not request location, camera, microphone, contacts, sms, call log,
accessibility, device admin, overlay, or "install unknown apps".

## where the network goes

- music providers and metadata sources you select (spotify, youtube,
  soundcloud, monochrome, archive.org, deezer and the like)
- the public plugin and theme registries on github/git.cafe
- nowhere else. there is no sonarium account backend and no analytics endpoint

the privacy dashboard keeps a local, redacted request log. strict offline mode
blocks non-loopback requests at the plugin and native http boundaries. from
1.0.3 a direct native audio url is skipped in strict offline mode so the
loopback proxy and its policy checks stay in the path.

## the apk you download

- built from the tagged source and signed with the sonarium release key
  (`CN=Sonarium Release`, sha-256
  `c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6`)
- every release publishes the apk sha-256 and a `release-manifest.json`
- github releases also carry a build provenance attestation
- the release workflow refuses a debug signer, a missing abi or a version
  mismatch

check it:

```bash
sha256sum sonarium-1.0.6.apk
apksigner verify --print-certs sonarium-1.0.6.apk
```

compare the hash with the release page and the certificate with the fingerprint
above. if they do not match, do not install it.

## google developer verification

android apps on certified devices with play services will require developer
identity verification from 2026/2027. sonarium is a foss/sideloaded app and
uses the [FreeDroidWarn](https://github.com/woheller69/FreeDroidWarn) notice to
explain this once per version. the app continues to work on lineageos, /e/os,
calyxos, grapheneos and any device without play services, and it can always be
installed over adb.

## if an antivirus still complains

1. compare the hash with the release page; a modified apk is the real risk
2. check the signer certificate, not only the file name
3. build from source if you want zero trust in binaries:
   see [Building](wiki/Building.md)
4. report the exact vendor, version and detection name so it can be submitted
   as a false positive; do not install from a mirror that does not publish a
   hash

## what we do not do

- no remote shell, no screen streaming, no keylogging, no background sms
- no hidden second apk, no dynamic code download outside curated plugins
- logic plugins are sha-256 pinned, compiled on the host and run in a
  restricted web worker with host-enforced capabilities; view plugins still
  render in the app page until phase 3 iframe isolation, and the same-realm
  worker still has prototype/dynamic-import escape limits, so install only
  plugins you trust
- no "anti-theft" or device-admin features

if you find behaviour that contradicts this page, that is a security bug.
report it through the security policy in the repository root.
