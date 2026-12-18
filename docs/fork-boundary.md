# fork boundary

sonarium is an android fork of nuclear, not a clean-room player. the boundary is deliberate: keep the nuclear backend contract, change the product around it, and port upstream only when it earns its place.

this page records what is inherited, what is sonarium's, how upstream sync works, and which upstream surfaces are deliberately not carried into the android runtime. the product rationale for the removals is in [removed-features](./wiki/Removed-Features.md).

## inherited from nuclear

the backend packages keep their nuclear names and contracts. that is the stable part of the fork.

| area | what it provides | evidence |
| --- | --- | --- |
| data model | track, album, artist, queue, stream candidate, lyrics and playlist types | `@nuclearplayer/model`, imported across the app and sdk ([package.json:2](../packages/model/package.json#L2)) |
| plugin sdk | plugin api types, runtime api and model re-exports | `@nuclearplayer/plugin-sdk` ([package.json:2](../packages/plugin-sdk/package.json#L2)) |
| ui | shared components, including the jam remote ui | `@nuclearplayer/ui` ([package.json:2](../packages/ui/package.json#L2)) |
| themes | theme schemas and theme runtime | `@nuclearplayer/themes` ([package.json:2](../packages/themes/package.json#L2)) |
| audio engine | web audio graph, dsp, eq, crossfade | `@nuclearplayer/hifi` ([package.json:2](../packages/hifi/package.json#L2)) |
| translations | i18n runtime and locale files | `@nuclearplayer/i18n` ([package.json:2](../packages/i18n/package.json#L2)) |
| player shell | queue, playback, plugin loader, routing, jam http api | `@nuclearplayer/player` ([package.json:2](../packages/player/package.json#L2)) |
| desktop services | mpd, discord rich presence, desktop media controls | compiled for desktop only, see below |

the mobile shell descends from nuclear-mobile and upstream nuclear. the readme credits nuclear and its contributors, and the faq credits ivan for nuclear-mobile ([README.md:7](../README.md#L7), [FAQ.md:52-58](./wiki/FAQ.md#L52-L58)).

inherited does not mean untouched. the player package has sonarium changes in playback, android bridging, downloads, plugins, themes, and jam. the package names are the boundary marker, not a claim that every file is upstream.

## sonarium-specific modules

these are the parts that exist because this is sonarium on android, not nuclear on desktop.

| area | what it does | evidence |
| --- | --- | --- |
| plugin marketplace client | fetches the sonarium plugin registry and filters desktop-only entries | [pluginMarketplaceApi.ts:41-58](../packages/player/src/apis/pluginMarketplaceApi.ts#L41-L58) |
| theme registry client | fetches the sonarium theme registry and theme files | [themeRegistryApi.ts:8-27](../packages/player/src/apis/themeRegistryApi.ts#L8-L27) |
| offline downloads | resolves and stores audio, indexes it, plays it from a local stream | [downloadStore.ts:281-485](../packages/player/src/stores/downloadStore.ts#L281-L485) |
| offline playback wiring | checks the download index before network resolution | [streamResolution.ts:37-115](../packages/player/src/services/streamResolution/streamResolution.ts#L37-L115) |
| android bridge and native playback | media session, notification, widget, optional native playback, haptics, exports | `window.SonariumAndroid` and `NativeSound` ([NativeSound.tsx:6-16](../packages/player/src/components/NativeSound.tsx#L6-L16)) |
| mobile lyrics | lrclib, netease, kugou and ovh fallbacks with a bounded cache; genius is not fetched automatically | [providers.ts:480-508](../packages/player/src/services/mobileLyrics/providers.ts#L480-L508) |
| android stream resolver | innertube search and playback, piped fallback, local stream proxy | [ytdlp.rs:237-283](../packages/player/src-tauri/src/ytdlp.rs#L237-L283), [stream_server.rs:12-13](../packages/player/src-tauri/src/stream_server.rs#L12-L13) |
| adblock | generated host blocklist (EasyList/EasyPrivacy via AdNauseam defaults) in the native http layer and stream proxy, with provider allowlists | [adblock.rs:1-70](../packages/player/src-tauri/src/adblock.rs#L1-L70) |
| jam | lan remote control, kept from nuclear and hardened by the ip and host filter | [http_api/access.rs:14-90](../packages/player/src-tauri/src/http_api/access.rs#L14-L90) |
| sonarium changelog | product history shown in what's new | [WhatsNew.tsx:6-8](../packages/player/src/views/WhatsNew/WhatsNew.tsx#L6-L8) |
| release and fdroid work | android release workflow, signing, fdroid metadata | `.github/workflows/release-android.yml`, `fdroid/` |

the stream resolver is a good example of the split. the inherited plugin system still resolves streams through a streaming provider, but the android build has its own innertube and piped path instead of a desktop yt-dlp binary. the youtube plugin is still the product surface, the resolver underneath is mobile-specific.

## upstream merge policy

the written policy is selective. no blind merges, ever ([upstream-sync-policy.md:1-3](./upstream-sync-policy.md#L1-L3)).

take:

- playback, stream resolution and yt-dlp fixes
- plugin system and security fixes
- core store and queue logic fixes
- bug fixes that affect mobile

skip by default:

- desktop-only servers such as mpd, http remote control extras and discord rpc
- desktop ui such as title bars, window management and keyboard shortcuts
- ai and ml dependencies
- telemetry of any kind
- features that add maintenance without making listening better on mobile

the manual port rule is in [upstream-sync-policy.md:18-22](./upstream-sync-policy.md#L18-L22):

1. review every upstream change one by one
2. ask whether it touches playback, resolver, plugins or security on android
3. adapt it to mobile, with no desktop-only paths and minimal deps
4. run mobile lint, type-check, tests and the android build before merging

this is a port rule, not a cherry-pick rule. an upstream commit is evidence, not a patch to apply unchanged.

## automated upstream-sync issues

the repository runs an upstream sync check every six hours at minute 17 ([upstream-sync.yml:1-6](../.github/workflows/upstream-sync.yml#L1-L6)). it does not merge, cherry-pick, or push code. it opens issues.

the workflow:

- ensures an `upstream-sync` label exists
- reads the latest `nukeop/nuclear` release and opens one tracked issue per release tag
- reads recent commits in `packages/plugin-sdk`, `packages/api`, `packages/player`, `packages/ui`, `packages/model` and `packages/themes`
- opens one tracked issue per path and latest sha
- dedupes with html markers in the issue body
- includes a review checklist on each issue

see [upstream-sync.yml:20-133](../.github/workflows/upstream-sync.yml#L20-L133).

the `packages/api` path in that list is an upstream path. this repo has no local `packages/api`, so those issues are signals to inspect, not a local directory to patch.

the issue is step one. the manual port rule is step two. a closed issue with no code change is a valid outcome.

## patches deliberately not carried forward

this table records the upstream-facing surfaces that are not part of the android product. some are deleted from the tree. some remain as inherited desktop code behind cfg gates and are never initialized on android. the difference matters when reading the source.

| surface | status in this fork | evidence |
| --- | --- | --- |
| mcp | not present in this tree. no client, server, dependency, setting, route, or source reference. if upstream carries an mcp patch, it was not ported. | `grep -rniE '\bmcp\b' packages/*/src` returns nothing |
| lsp | not present in this tree. no language server client, dependency, setting, route, or source reference. | `grep -rniE '\blsp\b' packages/*/src` returns nothing |
| windows api | windows mixer and windows media-control platform code remain in the inherited tree, but compile only for windows or desktop. the android build never initializes them. | [lib.rs:20-21](../packages/player/src-tauri/src/lib.rs#L20-L21), [lib.rs:227-228](../packages/player/src-tauri/src/lib.rs#L227-L228), [platform/mod.rs:11-14](../packages/player/src-tauri/src/media_controls/platform/mod.rs#L11-L14) |
| desktop servers | mpd and discord rich presence remain in the inherited desktop code. they are gated to non-mobile builds and are never initialized on android. | [lib.rs:215-224](../packages/player/src-tauri/src/lib.rs#L215-L224), [CHANGELOG.md](../CHANGELOG.md) beta.6 |
| peer sync and p2p | removed with the lan sync server and its pairing flow. the remaining `streamingPairingSync` pairs a metadata provider with its streaming provider, not two devices. | [CHANGELOG.md](../CHANGELOG.md) beta.6, [Security-Model.md:12-13](./wiki/Security-Model.md#L12-L13), [streamingPairingSync.ts:8-34](../packages/player/src/services/streamingPairingSync.ts#L8-L34) |
| spotify account sync | removed. the only remaining spotify reference is a share url builder for a track id, not an account handoff. | [CHANGELOG.md](../CHANGELOG.md) beta.6, [shareService.ts:38-39](../packages/player/src/services/shareService.ts#L38-L39) |
| stream verification | removed, including the third-party mapping service. no artist, title, or generated author id is sent to it. | [CHANGELOG.md](../CHANGELOG.md) beta.6, [Security-Model.md:14-15](./wiki/Security-Model.md#L14-L15) |
| sponsorblock | removed. the external segment lookup is replaced by the local host blocklist in the http layer and stream proxy. | [CHANGELOG.md](../CHANGELOG.md) beta.6, [adblock.rs:1-70](../packages/player/src-tauri/src/adblock.rs#L1-L70) |
| wrapped listening stats | removed. | [CHANGELOG.md](../CHANGELOG.md) beta.6 |
| vibe cards | removed. | [CHANGELOG.md](../CHANGELOG.md) beta.6 |
| self-updater | removed. there is no updater plugin, no updater artifact, and no apk installer bridge. android updates through the store or the release page. | [tauri.conf.json:33](../packages/player/src-tauri/tauri.conf.json#L33), [CHANGELOG.md](../CHANGELOG.md) beta.6 |

the desktop rows are the easiest to misread. mpd and discord are not deleted from the source. they are inherited desktop services that are never started on android. the product boundary is the mobile runtime, not the file list.

the same applies to the windows mixer. it is real code, but only for windows builds. it is not a hidden android dependency.

## package names stay `@nuclearplayer/*`

the workspace packages are still named `@nuclearplayer/player`, `@nuclearplayer/plugin-sdk`, `@nuclearplayer/model`, `@nuclearplayer/ui`, `@nuclearplayer/themes`, `@nuclearplayer/hifi` and so on ([player/package.json:20-27](../packages/player/package.json#L20-L27)).

this is deliberate, not leftover branding. the plugin sdk is the plugin abi. plugin code imports `@nuclearplayer/plugin-sdk` and `@nuclearplayer/ui`, and the sdk re-exports the model package ([plugin-sdk/src/index.ts:52](../packages/plugin-sdk/src/index.ts#L52), [views.md:22-26](../packages/docs/plugins/views.md#L22-L26), [navigation.md:19-23](../packages/docs/plugins/navigation.md#L19-L23)).

renaming the namespace would:

- break existing plugin imports
- make every upstream diff noisier
- turn a stable backend contract into a product rename

the product identity lives in the app config instead: `productName` is `Sonarium`, the binary is `sonarium`, and the identifier is `com.sonarium.app` ([tauri.conf.json:3-6](../packages/player/src-tauri/tauri.conf.json#L3-L6)). the readme states the split plainly: sonarium is the android fork, nuclear is the backend and upstream ([README.md:7-11](../README.md#L7-L11)).

so: sonarium is the product, nuclear is the engine and the plugin contract. keep the package names.

## rules for changes at the boundary

- do not rename `@nuclearplayer/*` packages as cleanup
- do not port desktop-only servers or windows surfaces into the android runtime
- do not blind-merge upstream
- do not treat an upstream-sync issue as an order to patch
- keep mobile playback, resolver, plugin and security fixes flowing
- run the android checks before calling a port done
