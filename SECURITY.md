# security policy

## supported versions

only the latest release gets security fixes. beta builds get fixes when the
fix lands in the next release.

## what this covers

- the sonarium android app and the rust backend inside it
- sonarium jam, the lan remote control http api
- the android kotlin bridge (media session, notifications, exports)
- the plugin system and its marketplace

## how it is kept safe

- no random shell-string execution. commands are argv/structured
- network access is limited to what the app actually needs: streaming, metadata, lyrics, plugins. works fine with vpn/proxy setups
- downloads and file writes are scoped to app data. exports go through android mediastore
- plugins are powerful. only install plugins you trust, and report sketchy plugin behavior
- local files and downloads are treated as untrusted input. parsing fails safely
- no secrets in the repo, ever

## known tradeoffs, stated plainly

- sonarium jam requires LAN-only access plus browser pairing: a 6-digit code
  (5 attempts per IP per minute) issues a per-device bearer token, and only
  SHA-256 token hashes are stored. every route except the exact `/health`
  and `/pair` routes requires that token. it is still plain HTTP on the LAN
  with no token scopes or audit log, so do not expose it on public Wi-Fi
  (see `docs/jam-security.md`)
- plugins run with the app's capabilities. the marketplace sha256 pinning
  protects the download, not the publisher. install plugins like browser
  extensions

## reporting a problem

if you find a security issue, don't post exploit details in a public issue
first. report it privately through github security advisories on this repo,
or contact the maintainer (visadaking) directly. include steps to reproduce,
affected version/device, and impact.

if it's not sensitive, a normal bug report is fine.
