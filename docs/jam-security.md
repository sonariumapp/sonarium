# jam security

sonarium jam is the LAN remote control server. this note records what the host
enforces and what is still open.

## enforced

- the server only admits callers whose peer address is loopback, RFC1918,
  link-local or unique-local, and whose `Host` header is an IP, `localhost` or
  a private/mDNS name. public host names are rejected (DNS rebinding).
- pairing is a 6-digit code with five attempts per IP per minute. the code is
  compared in constant time.
- tokens are 32 random bytes, stored only as SHA-256 hashes in
  `core.remote.tokens`; the raw token is never persisted.
- every route except `/health` and `/pair` requires a bearer token.
- the SSE `/events` endpoint is the only route that may take the token as a
  query parameter, because EventSource cannot set headers. every other route
  requires `Authorization: Bearer`, keeping tokens out of logs and referrers.
- state-changing routes are POST/DELETE with the token in the header.
- the remote frontend is a prebuilt bundle; it does not compile plugin TSX.

## open

- no read-only vs control token scopes yet; a paired device can control
  playback and manage tokens.
- the listener binds `127.0.0.1` when LAN access is off, so only this device
  can reach Jam. on for LAN pairing, off for this-device-only.
- no explicit `Origin` allowlist on state-changing requests beyond the token
  requirement and Host check.
- no audit log of remote commands.

## tests

`cargo test` covers the audience/host matrix, pairing rate limits, token hashing
and the query-token restriction.
