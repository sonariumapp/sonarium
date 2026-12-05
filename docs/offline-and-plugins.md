# offline downloads and plugins

two different trust problems sit behind the same settings screen. a download is data the app keeps. a plugin is code the app runs. this page separates them.

## offline downloads

### what a download contains

a download starts by resolving a playable stream. hls candidates are skipped, so the app can fetch a single file instead of a playlist ([downloadStore.ts:135-172](../packages/player/src/stores/downloadStore.ts#L135-L172)). the audio is written under the app data directory as `downloads/<key>.<m4a|webm>` ([downloadStore.ts:310-339](../packages/player/src/stores/downloadStore.ts#L310-L339)).

the sidecar index lives in `downloads.json` in the same app data root. each entry stores:

- `fileName`, `title`, `artist`, `durationMs`
- `container`, `codec`, `streamId`, `provider`, `candidateTitle`
- `artworkUrl`
- optional `replayGain`
- `downloadedAtIso`

that shape is declared in [downloadStore.ts:77-95](../packages/player/src/stores/downloadStore.ts#L77-L95). it is a sidecar record, not tags written into the audio file. the app reads the file's tags for replaygain, it does not rewrite them.

artwork is only a url. no image bytes are downloaded. the offline drawer currently draws a placeholder instead of a cover ([MobileAndroidShell.tsx:1048-1052](../packages/player/src/components/MobileAndroidShell.tsx#L1048-L1052)). a downloaded track may still show artwork online because the player loads the stored url directly, but that is a webview image request, not an offline asset.

replaygain is read from the finished file only when the file is 16 MiB or smaller and carries track or album gain tags ([downloadStore.ts:184-211](../packages/player/src/stores/downloadStore.ts#L184-L211)). the read happens after the download completes and does not block the queue ([downloadStore.ts:447-465](../packages/player/src/stores/downloadStore.ts#L447-L465)).

exporting a copy to the public Downloads folder is optional and off by default ([coreSettings.ts:256-263](../packages/player/src/services/coreSettings.ts#L256-L263)). on android it goes through MediaStore and is best effort. offline playback always uses the app-private copy ([downloadStore.ts:318-350](../packages/player/src/stores/downloadStore.ts#L318-L350)).

### resume and retry behavior

the native download command writes to a `.part` file, requests 4 MiB ranges, retries each chunk up to three times, flushes, and renames the file into place only after success ([commands.rs:129-180](../packages/player/src-tauri/src/commands.rs#L129-L180), [commands.rs:270-286](../packages/player/src-tauri/src/commands.rs#L270-L286)).

there is no resume across attempts. if the transfer fails, the `.part` file is deleted and the next attempt starts from byte zero ([commands.rs:281-284](../packages/player/src-tauri/src/commands.rs#L281-L284)).

the download store adds a second layer of retries above the file transfer:

- reuse a fresh non-hls candidate when one already exists
- resolve candidates again when needed
- refresh a url on an http 403, 401, or expired response
- try one last fresh candidate search before giving up

see [downloadStore.ts:135-172](../packages/player/src/stores/downloadStore.ts#L135-L172) and [downloadStore.ts:356-408](../packages/player/src/stores/downloadStore.ts#L356-L408). already-downloaded and currently-downloading guards prevent duplicate work for the same track key ([downloadStore.ts:281-291](../packages/player/src/stores/downloadStore.ts#L281-L291)).

batch downloads run two workers at a time ([downloadStore.ts:487-528](../packages/player/src/stores/downloadStore.ts#L487-L528)).

### integrity checks

audio downloads are not hash-verified. there is no published audio hash to compare, and no signature check. integrity comes from https, a successful http status, and the atomic `.part` rename.

plugin zips are different. the app refuses to install a store entry unless it carries a sha256, and it refuses to extract a zip whose hash does not match ([useInstallPlugin.ts:24-35](../packages/player/src/hooks/useInstallPlugin.ts#L24-L35), [pluginDownloader.ts:27-47](../packages/player/src/services/plugins/pluginDownloader.ts#L27-L47)). do not read the plugin hash guarantee as covering music downloads.

### storage, eviction, and limits

the storage locations are:

- audio files: app data directory, `downloads/`
- index: app data directory, `downloads.json`

both constants are in [downloadStore.ts:77-79](../packages/player/src/stores/downloadStore.ts#L77-L79). on android this is the app's private data directory, not shared storage.

there is no quota, no size cap, no lru eviction, and no automatic cleanup. files stay until the user removes a single download or clears all downloads ([downloadStore.ts:546-590](../packages/player/src/stores/downloadStore.ts#L546-L590)). clearing android app data or uninstalling the app removes them too. if the public export setting is on, a second copy may exist in the public Downloads folder and is not tracked or removed by the app.

### offline playback and search

playback checks the download index before any network resolution. when a download exists, the app starts a local stream at `http://127.0.0.1:<port>/local/<fileName>` and plays that ([streamResolution.ts:37-115](../packages/player/src/services/streamResolution/streamResolution.ts#L37-L115)). if the local stream server fails, the code falls through to online resolution.

downloaded tracks are listed in the mobile offline drawer. tapping one builds a synthetic queue item and plays it ([MobileAndroidShell.tsx](../packages/player/src/components/MobileAndroidShell.tsx)). the store now exposes queued, downloading, verifying and failed states; failed downloads persist across restarts and stay in the drawer with retry, a running batch can be cancelled, and completed files are size-checked before they enter the download index ([downloadStore.ts](../packages/player/src/stores/downloadStore.ts)).

search is not local. the search page queries the active metadata provider and is enabled only when a provider and a query exist ([Search.tsx:112-130](../packages/player/src/views/Search/Search.tsx#L112-L130)). downloaded tracks are not added to that index.

so the honest answer is:

- **playable offline:** yes, from app-private storage through the local stream server
- **findable offline:** yes, in the offline drawer and the Downloads tab
- **searchable offline:** no, the search view itself needs a metadata provider

## plugin distribution and hardening

### where the list comes from

the plugin store reads `plugins.json` from GitCafe first and falls back to raw GitHub when GitCafe fails:

- `https://git.cafe/api/repos/sonariumapp/sonarium-plugins/raw?ref=master&path=plugins.json`
- `https://raw.githubusercontent.com/sonariumapp/sonarium-plugins/master/plugins.json`

see [pluginMarketplaceApi.ts](../packages/player/src/apis/pluginMarketplaceApi.ts) and [ApiClient.ts](../packages/player/src/apis/ApiClient.ts). the client tries each source in order, adds a timestamp query parameter to avoid stale responses, and the marketplace query keeps a five minute stale time ([useMarketplacePlugins.ts](../packages/player/src/hooks/useMarketplacePlugins.ts)).

desktop-only entries are filtered out on android by the `platforms` field ([pluginMarketplaceApi.ts:50-57](../packages/player/src/apis/pluginMarketplaceApi.ts#L50-L57)).

### builtins, upstream sync, and overrides

the registry is built in `sonarium-plugins`, not in this repo. the sync script merges three sources:

1. `builtins.json`, first-party entries
2. upstream nuclear plugins from `NuclearPlayer/plugin-registry`
3. `plugins.json` entries that are not upstream and not ignored

the merge is in `sonarium-plugins/scripts/sync.mjs:73-96`. builtins are placed first and win when an id collides with upstream. every entry defaults to desktop and android unless an override pins it (`sonarium-plugins/scripts/sync.mjs:66-71`).

`builtins.json` currently carries the youtube and discogs entries, with version, download url, and sha256 (`sonarium-plugins/builtins.json:1-44`). `sonarium-overrides.json` is the ignore, patch, and add control file. its current patches mark the mini player and mediasession plugin as desktop-only (`sonarium-plugins/sonarium-overrides.json:1-17`).

despite the name, the app does not keep a hardcoded builtin list in this source tree. it fetches the merged `plugins.json` and installs through the normal store flow. a builtin still needs a version, download url, and sha256 to install.

### install path and android restriction

an install is refused unless the registry entry has `version`, `downloadUrl`, and `sha256` ([useInstallPlugin.ts:24-35](../packages/player/src/hooks/useInstallPlugin.ts#L24-L35)). the sequence is:

1. download the zip into `plugins/.downloads`
2. compute sha256 and compare it with the pinned value
3. extract only on a match
4. delete the zip
5. copy the extracted plugin into the managed plugin directory

see [pluginDownloader.ts:13](../packages/player/src/services/plugins/pluginDownloader.ts#L13), [pluginDownloader.ts:27-47](../packages/player/src/services/plugins/pluginDownloader.ts#L27-L47) and [pluginDir.ts:35-52](../packages/player/src/services/plugins/pluginDir.ts#L35-L52). zip extraction uses `mangled_name()` to prevent zip-slip paths escaping the destination ([commands.rs:60-70](../packages/player/src-tauri/src/commands.rs#L60-L70)).

android is store-only. loading a plugin from a local path throws unless the path is inside the managed plugins directory ([pluginStore.tsx:77-86](../packages/player/src/stores/pluginStore.tsx#L77-L86)), and the "add plugin" button is hidden on android ([InstalledPlugins.tsx:42-45](../packages/player/src/views/Plugins/InstalledPlugins.tsx#L42-L45)). the desktop build still allows local development plugins.

"no user-supplied code" means no android sideload path. it does not mean plugins are first-party. installed plugins are third-party code from the store.

### schema validation

the registry schema is draft-07 and requires `id`, `name`, `description`, `author`, `repo`, `addedAt`, and one of `category` or `categories`. `sha256` must match 64 lowercase hex characters when present (`sonarium-plugins/schema/plugins.schema.json:28-185`). `version`, `downloadUrl`, and `sha256` are optional in the schema, which is why the app has its own install-time check.

ci validates the registry with `json-schema-library` and rejects duplicate ids (`sonarium-plugins/scripts/validate.ts:51-77`). the app validates the same document with zod before using it ([pluginMarketplaceApi.ts:16-37](../packages/player/src/apis/pluginMarketplaceApi.ts#L16-L37)). individual plugin manifests are validated separately with zod ([pluginManifest.ts:22-31](../packages/player/src/services/plugins/pluginManifest.ts#L22-L31), [pluginManifest.ts:104-120](../packages/player/src/services/plugins/pluginManifest.ts#L104-L120)).

unknown permissions are collected and shown as warnings, not enforced as a capability boundary ([pluginStore.tsx:91-103](../packages/player/src/stores/pluginStore.tsx#L91-L103)).

### updates and failure fallback

plugin auto-update is on by default ([coreSettings.ts:304-312](../packages/player/src/services/coreSettings.ts#L304-L312)). it runs during plugin bootstrap ([pluginBootstrap.ts:86](../packages/player/src/services/plugins/pluginBootstrap.ts#L86)) and only touches store installs ([pluginAutoUpdate.ts:26-29](../packages/player/src/services/plugins/pluginAutoUpdate.ts#L26-L29)).

the update path skips an entry when:

- the remote entry has no version, download url, or sha256
- the remote version is not greater than the installed version
- the remote sha256 matches the last updated sha256

see [pluginAutoUpdate.ts:39-50](../packages/player/src/services/plugins/pluginAutoUpdate.ts#L39-L50). a real update downloads the new zip, checks the hash, unloads the old plugin, loads the new copy from the managed path, re-enables it if it was enabled, and records the new sha256 ([pluginAutoUpdate.ts:52-75](../packages/player/src/services/plugins/pluginAutoUpdate.ts#L52-L75)).

failure handling is a logged warning and a move to the next plugin ([pluginAutoUpdate.ts:76-80](../packages/player/src/services/plugins/pluginAutoUpdate.ts#L76-L80)). there is no user-facing rollback in that catch path. because the old plugin is unloaded before the new copy is loaded, a failed load can leave the plugin unloaded for the rest of the session. the previous version directory is not deleted unless it has the same version path.

the android mini player is skipped explicitly during auto-update ([pluginAutoUpdate.ts:34-37](../packages/player/src/services/plugins/pluginAutoUpdate.ts#L34-L37)).

### sandbox and trust reality

there is no plugin sandbox. plugin source is compiled with esbuild wasm and evaluated with `new Function` in the webview's javascript context ([PluginLoader.ts:35-42](../packages/player/src/services/plugins/PluginLoader.ts#L35-L42)). the module allowlist only controls what a plugin can `require`:

- `@nuclearplayer/plugin-sdk`
- `@nuclearplayer/ui`
- `react`
- `react/jsx-runtime`

see [PluginLoader.ts:20-33](../packages/player/src/services/plugins/PluginLoader.ts#L20-L33). that allowlist does not remove access to globals such as `window`, `fetch`, or `document`.

the plugin api is powerful on purpose. plugins can register views, navigation entries, settings, streaming providers, metadata providers, lyrics providers, and playback hooks. see [Plugins.md](./wiki/Plugins.md#L12-L24).

what the sha256 pin actually protects is the bytes between the registry and the device. it catches a corrupted or swapped zip. it does not prove who published the plugin. if the registry entry itself is changed to a malicious url and matching hash, the app will install it. there is no publisher signature.

treat plugin installs like browser extensions from a small registry: the hash helps, the publisher matters more. auto-update is on by default, so an update is new code execution without a separate prompt when the version changes.

themes are not covered by the plugin hash flow. a theme is schema-validated json written under `themes/store`, with no sha256 check ([useInstallTheme.ts:20-31](../packages/player/src/hooks/useInstallTheme.ts#L20-L31), [schema.ts:1-30](../packages/themes/src/advanced/schema.ts#L1-L30)). they are data, not plugin code, but they are also not hash-pinned.

### practical rules

- install plugins only from publishers you trust
- treat every plugin update as new code
- do not assume the sha256 means safe, it means unmodified
- on android there is no local plugin sideload path
- check the plugin's network behavior like you would for any browser extension
