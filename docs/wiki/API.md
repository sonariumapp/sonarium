# http api

sonarium jam exposes a local-network http api. the canonical base is
`http://<lan-ip>:<port>/api/v1`. the old `/api` paths remain as aliases.

## authentication

every browser pairs once. open the jam qr popover in sonarium, scan the
qr or enter the 6 digit code, and the browser receives a per-device
bearer token. tokens are stored hashed on the phone and survive app
restarts.

```sh
curl -X POST http://192.168.1.20:4120/api/v1/pair \
  -H 'Content-Type: application/json' \
  -d '{"code":"123456","name":"Kitchen"}'
```

the response contains the token and a device record. send the token on
every other request:

```sh
curl http://192.168.1.20:4120/api/v1/queue \
  -H "Authorization: Bearer <token>"
```

server sent events accept the token as `?token=` because `EventSource`
cannot set headers. `GET /health` and `POST /pair` are the only
unauthenticated routes. pairing allows 5 attempts per minute per source
address.

## endpoints

- `GET /health`
- `GET /queue`, `POST /queue/add`, `/queue/remove`, `/queue/go-to`,
  `/queue/clear`
- `GET /playback`, `POST /playback/play`, `/pause`, `/toggle`, `/next`,
  `/previous`, `/seek`, `/shuffle`, `/repeat`, `GET/POST /playback/volume`
- `GET /settings`, `GET/POST /settings/{id}` (protected ids such as remote
  tokens, strict-offline and jam integration settings return `403
  protected_setting`)
- `GET /events` server sent events for queue, playback and settings
- `POST /search`, `GET /lyrics/current`
- `POST /navigation/navigate`, `/back`, `/forward`,
  `GET /navigation/current`
- `GET /playlists`, `POST /playlists/from-queue`
- `POST /favorites/tracks/add`, `/remove`
- `GET /downloads`, `POST /downloads/queue`, `POST /downloads/cancel`,
  `DELETE /downloads`
- `DELETE /downloads/{key}`, `POST /downloads/{key}/retry`
- `GET /auth/devices`, `DELETE /auth/revoke-all`

## errors

one shape for every error:

```json
{"error":{"code":"unauthorized","message":"Pair this device from Sonarium to use Jam."}}
```

common codes: `unauthorized`, `invalid_pairing_code`, `rate_limited`,
`protected_setting`, `bridge_error`.

## limits

jam is a local-network service over plain http. keep it off on public
wifi, revoke devices you no longer use, and remember that a paired
browser can change playback, the queue and some settings. see
[[sonarium-jam]].
