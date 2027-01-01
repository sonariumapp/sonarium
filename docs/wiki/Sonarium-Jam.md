# sonarium jam

sonarium jam is the remote control server inherited from upstream, kept in this
fork. it serves a small web app and an http api, and lets you control
sonarium from any browser on your local network. phone in the kitchen,
player in the pocket. or the other way around.

## how to enable

1. settings, integrations, jam, enable it
2. the settings page shows the remote url and the api url. there is
   also a qr code button in the top bar once it is on
3. open that url on another device in the same network and pair it

the server binds one of the ports 4120 to 4129. the remote talks to
the api and stays in sync over server sent events on `/api/v1/events`.
the old `/api` paths remain as aliases.

## pairing and auth

every browser pairs once. the qr button shows a qr code and a 6 digit
pairing code. scanning the qr opens the jam url with the code attached;
you can also open the url and type the code.

`POST /api/v1/pair` exchanges the code for a per-device bearer token.
the token is stored in the browser and sent as
`Authorization: Bearer <token>` on every request. on the phone only a
sha256 hash of each token is stored, and tokens survive app restarts.

- pairing attempts are limited to 5 per minute per source address
- the pairing code is regenerated when the server starts
- server sent events accept the token as `?token=` because
  `EventSource` cannot set headers
- `GET /api/v1/health` and `POST /api/v1/pair` are the only
  unauthenticated routes
- `GET /api/v1/auth/devices` lists paired devices and
  `DELETE /api/v1/auth/revoke-all` revokes every one of them

## what it can do

from the browser you get

- play, pause, seek, next, previous, volume
- shuffle and repeat
- queue: add, remove, jump to, clear
- search and add results to the queue
- lyrics for the current track
- favorites and save queue as playlist
- view downloads, start downloading the queue, retry or cancel downloads
- a few settings like theme and language

## limits and risks

- a paired browser can control playback, change the queue and change
  some settings. revoke devices you no longer use from the qr popover
- the server is still plain http on the lan, with no tls
- the ip filter keeps public addresses out, but a hostile device on the
  same wifi can still reach the pairing endpoint
- so: do not enable it on public wifi. cafe, airport, hotel, do not.
  enable at home, disable after
- it is off by default and the server process does not exist until you
  turn it on

see the [[api]] reference for endpoints and payloads.
