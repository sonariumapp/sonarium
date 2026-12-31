# plugins

the plugin system is nuclear's, mostly unchanged. it is one of the
reasons to keep the nuclear backend instead of starting from zero.

## how it works

a plugin is a zip with a manifest and source. on android plugins are installed
only through the Sonarium plugin store. when you install one:

1. the registry entry is verified with the pinned ed25519 key and must carry a
   version, download url and sha256. the zip is downloaded into the app's
   private data dir under `plugins/.downloads`
2. its sha256 is computed and compared against the pinned value. a mismatch
   refuses the install
3. it is extracted, registered in your local plugin registry, and compiled
   with esbuild wasm inside the webview
4. logic plugins run in a dedicated Web Worker with a typed JSON-only RPC
   boundary for the plugin api: settings, queue, providers, metadata, lyrics
   and so on. the worker locks down network, DOM, storage, wasm and bridge
   globals plus the prototype chain, blocks dynamic import and `import.meta`,
   and enforces load/hook/compile timeouts with disposal cleanup. CSP has no
   `unsafe-eval`
5. raw/MCP custom view plugins render in an opaque-origin sandboxed iframe
   with a strict CSP and a narrow postMessage API; worker-hosted component
   views remain blocked until a component bridge lands

plugins can provide streaming, metadata and lyrics providers, and react to
playback. the sdk types live in the `@nuclearplayer/plugin-sdk` package.
the installed plugin card shows declared permissions.

## permissions

declared `nuclear.permissions` are enforced by the host, not by the plugin:

- `network` or `network:<hosts>` scopes `api.Http`, with loopback always
  allowed for the local stream server. `api.Ytdlp` needs unrestricted network
- domain grants cover providers, streaming, metadata, lyrics, dashboard,
  discovery, events, navigation, views, queue, playback, favorites,
  playlists, history, shell and `discord-presence`
- `["permissions": ["none"]]` is default-deny. a missing or empty list keeps
  the legacy full-access contract for existing registry plugins, except
  `discord-presence`, which must always be declared explicitly
- provider registration is ownership-scoped, and global settings require
  `storage` while denying secrets, integration credentials, privacy switches
  and plugin switches. unknown permissions are warnings and grant nothing

see [plugin-permissions.md](../plugin-permissions.md) for the exact model and
[plugin-isolation.md](../plugin-isolation.md) for the worker boundary and the
remaining risk. the logic worker is same-origin containment, not an OS process
or origin boundary, and view plugins still run in the app page realm, so install
only plugins you trust.

## marketplace

the store reads `plugins.json` from the sonarium plugin registry,
sonariumapp/sonarium-plugins, fetched from GitCafe first and raw GitHub
as a fallback so registry changes land within minutes instead of sitting
in a cdn cache for half a day. the registry is not a plain copy of nuclear's:
it carries sonarium built-ins, a six hour automated sync of upstream
nuclear plugins, and an overrides file that decides what to ignore or
patch. entries carry id, name, repo, version, download url and sha256,
and the registry document is signed. plugins marked desktop-only are hidden on
android.

install happens only through the store flow above. an entry without a
version, download url and sha256 cannot be installed from the store.

## updating

auto update of installed plugins is a setting, on by default. updates
go through the same signature, download and hash checks, and refuse rollback
to a lower registry version.

## safety limits

- logic plugins run in a hardened worker, but the worker is same-origin and
  has no CPU or memory quota
- view plugins render in the app page and still have page realm access
- custom views and widgets are not available to worker-hosted plugins yet
- the registry is curated and hash-pinned; install only plugins you trust

## writing your own

android builds are store-only. there is no local plugin sideload path, and
loading a plugin from a local path is rejected unless the path is inside the
managed plugins directory. publish through the plugin registry for distribution.

the docs for the plugin surface live in the repo under
`packages/docs/plugins/`. read nuclear's plugin docs too, the manifest
format is the same.

if you write a streaming provider you are writing the interesting
part of the app. see [[playback]] for how resolution consumes it.
