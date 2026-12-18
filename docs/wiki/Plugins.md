# plugins

the plugin system is nuclear's, mostly unchanged. it is one of the
reasons to keep the nuclear backend instead of starting from zero.

## how it works

a plugin is a zip with a manifest and source. when you install one

1. the zip is downloaded into the app's private data dir, under
   `plugins/.downloads`
2. its sha256 is computed and compared against the sha256 pinned in
   the marketplace registry entry. mismatch means the install is
   refused
3. it is extracted, registered in your local plugin registry, and
   compiled with esbuild wasm inside the webview
4. the compiled module runs in a dedicated plugin worker with a typed RPC
   shim for the plugin api: settings, queue, providers, metadata, lyrics and
   so on; providers and results cross as plain JSON. custom view/widget
   registration is not available in the worker until view iframe isolation
   lands (phase 3)

plugins can register views, panels and navigation entries, provide
streaming and metadata and lyrics providers, and react to playback.
the sdk types live in the `@nuclearplayer/plugin-sdk` package.

see [[security-model]] for how marketplace installs are verified.

## marketplace

the store reads `plugins.json` from the sonarium plugin registry,
sonariumapp/sonarium-plugins, fetched from GitCafe first and raw GitHub
as a fallback so registry changes land within minutes instead of sitting
in a cdn cache for half a day. the registry is not a plain copy of nuclear's:
it carries sonarium built-ins, a six hour automated sync of upstream
nuclear plugins, and an overrides file that decides what to ignore or
patch. entries carry id, name, repo, version, download url and sha256.
plugins marked desktop-only are hidden on android.

install happens only through the store flow above. an entry without a
version, download url and sha256 cannot be installed from the store.

## updating

auto update of installed plugins is a setting, on by default. updates
go through the same download and hash check.

## writing your own

load a plugin from a local path instead of the store if you are
developing. the docs for plugin surface live in the repo under
`packages/docs/plugins/`. read nuclear's plugin docs too, the manifest
format is the same.

if you write a streaming provider you are writing the interesting
part of the app. see [[playback]] for how resolution consumes it.
