# offline downloads and plugins

two different trust problems sit behind the same settings screen. a download
is data the app keeps. a plugin is code the app runs. this page separates them.

## offline downloads

### what a download contains

a download starts by resolving a playable stream. hls candidates are skipped,
so the app can fetch a single file instead of a playlist. the audio is written
under the app's private data directory as `downloads/<key>.<m4a|webm>`.
downloads check free space before saving.

the sidecar index lives in `downloads.json` in the same app data root. each
entry stores `fileName`, title, artist, duration, container, codec, stream id,
provider, candidate title, artwork url, optional replaygain and downloaded
timestamp. that shape is a sidecar record, not tags written into the audio
file; the app reads replaygain from the finished file and does not rewrite tags.

artwork is only a url. no image bytes are downloaded. offline rows use a
placeholder tile; a downloaded track may still show artwork online when the
player loads the stored url, which is a webview image request, not an offline
asset.

replaygain is read from the finished file only when the file is 16 MiB or
smaller and carries track or album gain tags. the read happens after the
download completes and does not block the queue.

exporting a copy to the public Downloads folder is optional and off by
default. on android it goes through MediaStore and is best effort. offline
playback always uses the app-private copy.

### resume and retry behavior

the native download command writes to a `.part` file, requests ranged chunks,
retries each chunk up to three times, flushes, and renames the file into place
only after success. there is no resume across separate attempts: if the
transfer fails, the `.part` file is deleted and the next attempt starts from
byte zero.

the download store adds a second layer of retries above the file transfer:

- reuse a fresh non-hls candidate when one already exists
- resolve candidates again when needed
- refresh a url on an http 403, 401, or expired response
- try one last fresh candidate search before giving up

already-downloaded and currently-downloading guards prevent duplicate work for
the same track key. batch downloads run two workers at a time.

### integrity checks

audio downloads are not hash-verified. there is no published audio hash to
compare against, and no signature check. integrity comes from https, a
successful http status, and the atomic `.part` rename. plugin zips are
different: the registry is signed and each store entry must carry a sha256, and
the app refuses to extract a zip whose hash does not match.

### storage and limits

the storage locations are:

- audio files: app data directory, `downloads/`
- index: app data directory, `downloads.json`

both are in the app's private data directory, not shared storage. settings has
a storage breakdown for cache, downloads, local files, history and plugins plus
a safe Clear cache action that leaves user data untouched. downloaded files
stay until the user removes a single download or clears all downloads;
clearing android app data or uninstalling the app removes them too. the public
Download export copy is not tracked or removed by the app.

### offline playback and search

playback checks the download index before any network resolution. when a
download exists, the app starts a local stream through the loopback stream
server and plays that. downloading a track wins over a prefetched stream. if
the local stream server fails, the code falls through to online resolution.

downloaded tracks are listed in the mobile offline drawer. tapping one builds a
synthetic queue item and plays it. failed downloads persist across restarts and
stay in the drawer with retry; a running batch can be cancelled, and completed
files are size-checked before they enter the download index.

search is not local. the search page queries the active metadata provider and
is enabled only when a provider and a query exist. downloaded tracks are not
added to that index.

so the honest answer is:

- **playable offline:** yes, from app-private storage through the local stream
  server
- **findable offline:** yes, in the offline drawer and the Downloads tab
- **searchable offline:** no, the search view itself needs a metadata provider

## plugin distribution and hardening

### where the list comes from

the plugin store reads `plugins.json` from GitCafe first and falls back to raw
GitHub when GitCafe fails:

- `https://git.cafe/api/repos/sonariumapp/sonarium-plugins/raw?ref=master&path=plugins.json`
- `https://raw.githubusercontent.com/sonariumapp/sonarium-plugins/master/plugins.json`

the registry document is verified with the pinned ed25519 key; desktop-only
entries are filtered out on android by the `platforms` field.

### builtins, upstream sync, and overrides

the registry is built in `sonarium-plugins`, not in this repo. the sync script
merges three sources:

1. `builtins.json`, first-party entries
2. compatible upstream plugins from the upstream plugin registry
3. `plugins.json` entries that are not upstream and not ignored

builtins are placed first and win when an id collides with upstream. entries
default to desktop and android unless an override pins them.

### install path and android restriction

an install is refused unless the signed registry entry has `version`,
`downloadUrl` and `sha256`. the sequence is:

1. download the zip into `plugins/.downloads`
2. compute sha256 and compare it with the pinned value
3. extract only on a match
4. delete the zip
5. copy the extracted plugin into the managed plugin directory

zip extraction enforces entry-count and extracted-size limits and rejects
traversal, absolute paths and symlink writes. recursive copy rejects symlink
escapes and cycles.

android is store-only. loading a plugin from a local path throws unless the
path is inside the managed plugins directory, and the installed plugins view
has no add-plugin button. "no user-supplied code" means no android sideload
path; installed plugins are still third-party code from the curated store.

### updates and failure fallback

plugin auto-update is on by default. it only touches store installs and
verifies the registry signature and hash before updating; it refuses rollback
to a lower registry version. an update skips an entry when the remote entry has
no version, download url or sha256, the remote version is not greater than the
installed version, or the remote sha256 matches the last updated sha256.

a real update downloads the new zip, checks the hash, unloads the old plugin,
loads the new copy from the managed path, re-enables it if enabled, and records
the new sha256. failure handling logs a warning and moves on; there is no
user-facing rollback in that catch path, and the previous version directory is
not deleted unless it has the same version path. the android mini player is
skipped during auto-update.

### sandbox and trust reality

logic plugins run in a dedicated Web Worker over typed JSON-only RPC. the
worker locks down network, DOM, storage, wasm and bridge globals plus their
prototype chain, blocks dynamic import and `import.meta`, removes the bootstrap
global before plugin code runs, enforces load/hook/compile timeouts, and
disposes worker state cleanly. CSP has no `unsafe-eval`. declared
`nuclear.permissions` are enforced by the host: network scopes, domain grants,
provider ownership, and secret/privacy setting restrictions. see
[plugin-isolation.md](plugin-isolation.md) and
[plugin-permissions.md](plugin-permissions.md).

what the worker boundary does not do:

- the worker is same-origin containment, not a separate process or origin
  sandbox, and has no CPU or memory quota
- view plugins and custom views still render in the app page realm and can
  reach the app DOM/bridge until phase 3 iframe isolation lands
- registry signatures and sha256 pins protect the bytes between the registry
  and the device and refuse rollback, but installing a plugin is still running
  code you chose to trust

treat plugin installs like browser extensions from a small registry: the hash
helps, the publisher matters more. auto-update is on by default, so an update is
new code execution without a separate prompt when the version changes.

themes are not covered by the plugin hash flow. a theme is schema-validated
json written under `themes/store`, with no sha256 check. they are data, not
plugin code, but they are also not hash-pinned.

### practical rules

- install plugins only from publishers you trust
- treat every plugin update as new code
- do not assume the sha256 means safe, it means unmodified and signed by the
  registry key
- on android there is no local plugin sideload path
- check the plugin's network behavior like you would for any browser extension
