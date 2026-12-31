# fork boundary

sonarium is an android-only fork of nuclear, not a clean-room player. the
boundary is deliberate: keep the nuclear backend contract, change the product
around it, and port upstream only when it earns its place.

this page records what is inherited, what is sonarium's, how upstream sync
works, and which upstream surfaces are deliberately not carried into the
android runtime. the product rationale for the removals is in
[wiki/Removed-Features.md](wiki/Removed-Features.md).

## inherited from nuclear

the backend packages keep their nuclear names and contracts. that is the
stable part of the fork.

| area | what it provides |
| --- | --- |
| data model | track, album, artist, queue, stream candidate, lyrics and playlist types (`@nuclearplayer/model`) |
| plugin sdk | plugin api types, runtime api and model re-exports (`@nuclearplayer/plugin-sdk`) |
| ui | shared components, including the jam remote ui (`@nuclearplayer/ui`) |
| themes | theme schemas and theme runtime (`@nuclearplayer/themes`) |
| audio engine | web audio graph, dsp, eq, crossfade for the webview fallback (`@nuclearplayer/hifi`) |
| translations | i18n runtime and locale files (`@nuclearplayer/i18n`) |
| player shell | queue, playback, plugin loader, routing, jam http api (`@nuclearplayer/player`) |

the mobile shell descends from nuclear-mobile and upstream nuclear. the readme
credits nuclear and its contributors, and the faq credits ivan for nuclear-mobile
([README.md](../README.md), [wiki/FAQ.md](wiki/FAQ.md)).

inherited does not mean untouched. the player package has sonarium changes in
playback, android bridging, downloads, plugins, themes, backups and jam. the
package names are the boundary marker, not a claim that every file is upstream.

## sonarium-specific modules

these are the parts that exist because this is sonarium on android, not nuclear
on desktop.

| area | what it does |
| --- | --- |
| plugin marketplace client | fetches the sonarium plugin registry, verifies the signature and filters desktop-only entries (`packages/player/src/apis/pluginMarketplaceApi.ts`) |
| theme registry client | fetches the sonarium theme registry and theme files (`packages/player/src/apis/themeRegistryApi.ts`) |
| offline downloads | resolves and stores audio, indexes it, plays it from a local stream (`packages/player/src/stores/downloadStore.ts`) |
| offline playback wiring | checks the download index before network resolution (`packages/player/src/services/streamResolution/streamResolution.ts`) |
| android bridge and native playback | media session, MediaLibraryService/Android Auto, notification, widget, native Media3 playback, haptics, exports (`window.SonariumAndroid`, `NativeSound.tsx`, `SonariumMediaService.kt`) |
| mobile lyrics | lrclib, netease, kugou and ovh fallbacks with a bounded cache and optional LibreTranslate-compatible translation; genius is not fetched automatically |
| android stream resolver | innertube search and playback, piped fallback, local stream proxy (`packages/player/src-tauri/src/ytdlp.rs`, `stream_server.rs`) |
| adblock | generated host blocklist (EasyList/EasyPrivacy via AdNauseam defaults) in the native http layer and stream proxy, with provider allowlists (`adblock.rs`) |
| backups and snapshots | encrypted SNRB1 backups, rolling local snapshots, portable library copies (`backup.rs`, `BackupPanel.tsx`) |
| android device support | MIUI/HyperOS detection and permission flows, PonyDroidOS/KYF42 keypad and outer-screen support, low-end device tiers (`MiuiSupport.kt`, `DeviceTierPolicy.kt`, `deviceProfile.ts`) |
| discord presence | android local Binder RPC host for the official Discord app and the `sonarium-mobile-rpc` plugin (`DiscordPresenceHost.kt`) |
| jam | lan remote control, kept from nuclear and hardened by the ip and host filter (`packages/player/src-tauri/src/http_api/`) |
| sonarium changelog | product history shown in what's new (`WhatsNew.tsx`) |
| release and fdroid work | android release workflow, signing, fdroid metadata (`.github/workflows/release-android.yml`, `fdroid/`) |

the stream resolver is a good example of the split. the inherited plugin system
still resolves streams through a streaming provider, but the android build has
its own innertube and piped path instead of a desktop yt-dlp binary. the youtube
plugin is still the product surface, the resolver underneath is mobile-specific.

## upstream merge policy

the written policy is selective. no blind merges, ever. see
[upstream-sync-policy.md](upstream-sync-policy.md).

take:

- playback, stream resolution and resolver fixes
- plugin system and security fixes
- core store and queue logic fixes
- bug fixes that affect mobile

skip by default:

- desktop-only servers such as mpd, desktop http remote control extras and
  desktop discord ipc
- desktop ui such as title bars, window management and desktop shortcut
  settings
- ai and ml dependencies
- telemetry of any kind
- features that add maintenance without making listening better on mobile

the manual port rule:

1. review every upstream change one by one
2. ask whether it touches playback, resolver, plugins or security on android
3. adapt it to mobile, with no desktop-only paths and minimal deps
4. run mobile lint, type-check, tests and the android build before merging

this is a port rule, not a cherry-pick rule. an upstream commit is evidence, not
a patch to apply unchanged.

## automated upstream-sync issues

the repository runs an upstream sync check every six hours at minute 17
(`.github/workflows/upstream-sync.yml`). it does not merge, cherry-pick, or push
code. it opens issues:

- ensures an `upstream-sync` label exists
- reads the latest `nukeop/nuclear` release and opens one tracked issue per
  release tag
- reads recent commits in `packages/plugin-sdk`, `packages/api`,
  `packages/player`, `packages/ui`, `packages/model` and `packages/themes`
- opens one tracked issue per path and latest sha
- dedupes with html markers in the issue body
- includes a review checklist on each issue

the `packages/api` path in that list is an upstream path. this repo has no local
`packages/api`, so those issues are signals to inspect, not a local directory to
patch.

the issue is step one. the manual port rule is step two. a closed issue with no
code change is a valid outcome.

## patches deliberately not carried forward

this table records the upstream-facing surfaces that are not part of the android
product. desktop-only servers, window management and platform integration code
have been removed from this tree rather than carried behind desktop cfg gates.

| surface | status in this fork |
| --- | --- |
| mcp | not present in this tree. no client, server, dependency, setting, route, or source reference. |
| lsp | not present in this tree. no language server client, dependency, setting, route, or source reference. |
| windows api | windows mixer and windows media-control platform code were removed. android media controls live in the kotlin media session service. |
| desktop services | mpd, desktop discord ipc, desktop media controls, desktop window state, flatpak/appimage/wayland setup and desktop release tooling were removed. the optional mobile discord rich presence host is separate: it talks only to the installed official discord android app over its local binder rpc service. |
| keyboard shortcuts settings | the desktop settings tab and view are gone; runtime shortcut handling stays for hardware keyboards and keypads. |
| peer sync and p2p | removed with the lan sync server and its pairing flow. the remaining `streamingPairingSync` pairs a metadata provider with its streaming provider, not two devices. |
| spotify account sync | removed. the only remaining spotify reference is a share url builder for a track id, not an account handoff. |
| stream verification | removed, including the third-party mapping service. no artist, title, or generated author id is sent to it. |
| sponsorblock | removed. the external segment lookup is replaced by the local host blocklist in the http layer and stream proxy. |
| wrapped listening stats / vibe cards | removed. |
| self-updater | removed. there is no updater plugin, no updater artifact and no apk installer bridge. android updates through the signed release page, obtainium or an app store that ships the same signed apk. |

desktop-only code is not kept in this repository. if an upstream change touches
mpd, desktop discord ipc, window management, desktop media controls, desktop
yt-dlp setup or linux packaging, it is skipped rather than ported into a mobile
runtime.

## package names stay `@nuclearplayer/*`

the workspace packages are still named `@nuclearplayer/player`,
`@nuclearplayer/plugin-sdk`, `@nuclearplayer/model`, `@nuclearplayer/ui`,
`@nuclearplayer/themes`, `@nuclearplayer/hifi` and so on.

this is deliberate, not leftover branding. the plugin sdk is the plugin abi.
plugin code imports `@nuclearplayer/plugin-sdk` and `@nuclearplayer/ui`, and the
sdk re-exports the model package (`packages/plugin-sdk/src/index.ts`,
`packages/docs/plugins/views.md`, `packages/docs/plugins/navigation.md`).

renaming the namespace would:

- break existing plugin imports
- make every upstream diff noisier
- turn a stable backend contract into a product rename

the product identity lives in the app config instead: `productName` is
`Sonarium`, the binary is `sonarium`, and the identifier is
`com.sonarium.app` (`packages/player/src-tauri/tauri.conf.json`). the readme
states the split plainly: sonarium is the android fork, nuclear is the backend
and upstream.

so: sonarium is the product, nuclear is the engine and the plugin contract. keep
the package names.

## rules for changes at the boundary

- do not rename `@nuclearplayer/*` packages as cleanup
- do not port desktop-only servers or windows surfaces into the android runtime
- do not blind-merge upstream
- do not treat an upstream-sync issue as an order to patch
- keep mobile playback, resolver, plugin and security fixes flowing
- run the android checks before calling a port done
