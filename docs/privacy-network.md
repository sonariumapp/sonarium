# privacy and network

sonarium has no telemetry. it is still a network client: search, streams, lyrics, artwork, plugins and themes leave the device when you use them. this page separates those two claims.

## no telemetry

the claim is narrow and testable: the app does not include analytics, crash reporting, or account telemetry. the project states it in the readme ([README.md:17](../README.md#L17)), the faq ([FAQ.md:3-7](./wiki/FAQ.md#L3-L7)), and the security model ([Security-Model.md:8-9](./wiki/Security-Model.md#L8-L9)).

there is no analytics or crash-reporting dependency in the player package ([player/package.json:19-63](../packages/player/package.json#L19-L63)) or in the rust crate ([Cargo.toml:24-58](../packages/player/src-tauri/Cargo.toml#L24-L58)). there is no `google-services.json` in the tree, and the android manifest asks only for internet, wake lock, modify audio settings, battery optimization exemption, foreground media playback, notifications, audio library read access (plus legacy external-storage read/write for Android 12 and below), and vibration ([AndroidManifest.xml:3-18](../packages/player/src-tauri/gen/android/app/src/main/AndroidManifest.xml#L3-L18)).

### how to verify it

run these from the repo root:

```bash
# app dependencies
grep -riE 'sentry|posthog|mixpanel|amplitude|firebase|crashlytics|bugsnag|google-analytics|googletagmanager' \
  package.json packages/*/package.json

# rust dependencies and source
grep -riE 'sentry|posthog|mixpanel|amplitude|firebase|crashlytics|bugsnag' \
  packages/player/src-tauri/Cargo.toml packages/player/src-tauri/src

# android permissions
grep -n 'uses-permission' \
  packages/player/src-tauri/gen/android/app/src/main/AndroidManifest.xml

# google services config
find . -name google-services.json -not -path './node_modules/*'
```

expected result: no analytics or crash-reporting matches, no `google-services.json`, and an android permission list that contains no advertising id or analytics permission.

this is a source, dependency and manifest audit. it is not a packet capture. a clean grep finds no known telemetry library, which is the useful check for a shipped build. it does not make the app anonymous: every metadata, lyrics and streaming request still shows the service your ip and the query you sent.

ci also sets `DO_NOT_TRACK=1` ([ci.yml:13-14](../.github/workflows/ci.yml#L13-L14)), but that is a build-environment convention, not the runtime privacy guarantee.

## outbound destinations

the table lists automatic and feature-triggered requests. user-initiated browser links are separate.

| destination | when | what leaves the device | evidence |
| --- | --- | --- | --- |
| `git.cafe/api/repos/sonariumapp/sonarium-plugins/raw`, then `raw.githubusercontent.com/sonariumapp/sonarium-plugins/master/plugins.json` | plugin store opens, plugin auto-update runs | https get for the plugin list; GitCafe first, GitHub fallback; normal ip and user agent | [pluginMarketplaceApi.ts](../packages/player/src/apis/pluginMarketplaceApi.ts) |
| plugin `downloadUrl`, usually `github.com/.../releases/download/.../plugin.zip` | install or update | https get for the pinned zip; the registry decides the host | [pluginDownloader.ts:27-47](../packages/player/src/services/plugins/pluginDownloader.ts#L27-L47) |
| `git.cafe/api/repos/sonariumapp/sonarium-themes/raw`, then `raw.githubusercontent.com/sonariumapp/sonarium-themes/master/v2/themes.json` | themes view loads | https get for the theme list; GitCafe first, GitHub fallback | [themeRegistryApi.ts](../packages/player/src/apis/themeRegistryApi.ts) |
| theme file path from the registry | install theme | https get for one theme json | [themeRegistryApi.ts:25-27](../packages/player/src/apis/themeRegistryApi.ts#L25-L27) |
| `lrclib.net/api/search` | lyrics fallback, default fallback provider | artist, title, album and duration query fields | [providers.ts:208-292](../packages/player/src/services/mobileLyrics/providers.ts#L208-L292) |
| `music.163.com/api/search/get` and `/api/song/lyric` | netease lyrics fallback | artist and title search, then song id; user agent and referer headers | [providers.ts:322-382](../packages/player/src/services/mobileLyrics/providers.ts#L322-L382) |
| `krcs.kugou.com/search` and `lyrics.kugou.com/download` | kugou lyrics fallback | artist, title, duration and candidate id | [providers.ts:394-452](../packages/player/src/services/mobileLyrics/providers.ts#L394-L452) |
| `api.lyrics.ovh/v1/<artist>/<title>` | ovh lyrics fallback | artist and parenthetical-free title in the path | [providers.ts:454-478](../packages/player/src/services/mobileLyrics/providers.ts#L454-L478) |
| `api.deezer.com` | personalized feed and discovery | seed artist, then artist, album and playlist ids | [personalizedFeed.ts:469-517](../packages/player/src/services/personalizedFeed.ts#L469-L517) |
| `itunes.apple.com/search` | personalized feed fallback for artists missing from deezer | seed artist | [personalizedFeed.ts:581-584](../packages/player/src/services/personalizedFeed.ts#L581-L584) |
| `www.youtube.com` innertube endpoints and `sw.js_data` | built-in android search, stream resolution, playlist resolution | query text, video id, visitor data, normal request metadata | [ytdlp.rs:237-283](../packages/player/src-tauri/src/ytdlp.rs#L237-L283), [ytdlp.rs:500-507](../packages/player/src-tauri/src/ytdlp.rs#L500-L507), [ytdlp.rs:685-690](../packages/player/src-tauri/src/ytdlp.rs#L685-L690) |
| `googlevideo.com` stream hosts | playback and download | video id and stream request; playback goes through the local stream server, downloads are fetched directly by the native download command | [stream_server.rs:12-13](../packages/player/src-tauri/src/stream_server.rs#L12-L13), [commands.rs:129-180](../packages/player/src-tauri/src/commands.rs#L129-L180) |
| `pipedapi.kavin.rocks`, `api.piped.private.coffee`, `pipedapi.adminforge.de` | fallback when innertube is rate-limited | video id | [ytdlp.rs:580-588](../packages/player/src-tauri/src/ytdlp.rs#L580-L588) |
| artwork and thumbnail hosts from the provider | any list, album, player or queue view with artwork | image get by url; the host depends on the metadata or streaming provider | [MobileAndroidShell.tsx:406-414](../packages/player/src/components/MobileAndroidShell.tsx#L406-L414), [tauri.conf.json:23](../packages/player/src-tauri/tauri.conf.json#L23) |
| plugin-defined hosts | any plugin feature that calls the network | whatever the plugin sends; plugins use the app http host or their own requests | [PluginLoader.ts:20-33](../packages/player/src/services/plugins/PluginLoader.ts#L20-L33), [http.rs:129-153](../packages/player/src-tauri/src/http.rs#L129-L153) |
| `http://<lan-ip>:4120-4129` | sonarium jam is enabled | local lan http; see the jam section | [http_api/mod.rs:16-17](../packages/player/src-tauri/src/http_api/mod.rs#L16-L17) |

sonarium does not download, install or update a yt-dlp binary. YouTube search,
streams and playlists go through the kotlin NewPipe plugin and the in-process
innertube fallback instead.

third-party plugins are code. they can make their own requests. the no-telemetry claim covers the app and its first-party modules, not the behavior of a plugin you install.

the native http layer blocks non-loopback cleartext http and the generated ad and tracker host list before a request leaves the device ([http.rs:129-153](../packages/player/src-tauri/src/http.rs#L129-L153), [adblock.rs:1-70](../packages/player/src-tauri/src/adblock.rs#L1-L70)). the list is generated from EasyList and EasyPrivacy (the defaults AdNauseam enables) and provider APIs are allowlisted so playback and lyrics keep working. the local stream proxy applies the same blocklist ([stream_server.rs:150-164](../packages/player/src-tauri/src/stream_server.rs#L150-L164)). strict offline mode also gates provider lookups, stream resolution and recovery retries, direct native/HLS source creation and ExoPlayer handoff, while the stream proxy confines `/local/` files to the downloads directory and bounds upstream response waits ([privacyGuard.ts](../packages/player/src/services/privacyGuard.ts), [audioSource.ts](../packages/player/src/services/streamResolution/audioSource.ts), [stream_server.rs](../packages/player/src-tauri/src/stream_server.rs)).

### user-initiated links

the social buttons still point at the inherited nuclear links: discord, github, mastodon and the nuclear website ([SocialLinks.tsx:8-28](../packages/player/src/components/SocialLinks.tsx#L8-L28)). they open in the browser through `openUrl`, not as background requests ([SocialLinks.tsx:35](../packages/player/src/components/SocialLinks.tsx#L35)). sharing a track can open a spotify, youtube or other provider url ([shareService.ts:34-43](../packages/player/src/services/shareService.ts#L34-L43)).

### update checks

there is no app self-update check. `createUpdaterArtifacts` is false ([tauri.conf.json:33](../packages/player/src-tauri/tauri.conf.json#L33)) and there is no updater plugin in the crate dependencies. android builds update through the store or by installing a release apk manually.

the update-like requests that do exist are:

- plugin registry fetch and plugin auto-update
- theme registry fetch when the themes view loads

## what stays local

these are app-private files or in-memory state. the app does not upload them on its own.

| data | where it lives | evidence |
| --- | --- | --- |
| settings | `settings.json` in app data | [settingsStore.ts:10-11](../packages/player/src/stores/settingsStore.ts#L10-L11) |
| queue | `queue.json` in app data | [persistence.ts:13-14](../packages/player/src/stores/queue/persistence.ts#L13-L14) |
| favorites | `favorites.json` in app data | [favoritesStore.ts:14-15](../packages/player/src/stores/favoritesStore.ts#L14-L15) |
| playlists | `playlists/index.json` and `playlists/<id>.json` | [PlaylistIndexStore.ts:8-11](../packages/player/src/services/playlistFileService/PlaylistIndexStore.ts#L8-L11), [PlaylistFileStore.ts:10-20](../packages/player/src/services/playlistFileService/PlaylistFileStore.ts#L10-L20) |
| listening history | `databases/history.db`, sqlite | [history/mod.rs:19-39](../packages/player/src-tauri/src/history/mod.rs#L19-L39) |
| downloads | `downloads.json` plus `downloads/` | [downloadStore.ts:77-79](../packages/player/src/stores/downloadStore.ts#L77-L79), [downloadStore.ts:310-311](../packages/player/src/stores/downloadStore.ts#L310-L311) |
| lyrics cache | in-memory bounded cache of 80 entries, not written to disk | [mobileLyrics/index.ts:17-57](../packages/player/src/services/mobileLyrics/index.ts#L17-L57) |
| installed themes | `themes/store/<id>.json` | [useInstallTheme.ts:25-31](../packages/player/src/hooks/useInstallTheme.ts#L25-L31) |
| plugin registry and installed code | `plugins.json` and `plugins/` in app data | [pluginRegistry.ts:5-7](../packages/player/src/services/plugins/pluginRegistry.ts#L5-L7), [pluginDir.ts:10-20](../packages/player/src/services/plugins/pluginDir.ts#L10-L20) |

android backup is disabled in the manifest, so these files are not part of the normal android backup flow ([AndroidManifest.xml:19](../packages/player/src-tauri/gen/android/app/src/main/AndroidManifest.xml#L19)).

local auto snapshots live in `backups/auto/` inside app data (plain files, up to five), and the manual encrypted backup or portable copy exports from the panel. portable copies are unencrypted and drop secret-shaped setting keys, audio files and plugin code; encrypted backups keep the passphrase boundary and both stay on-device unless the user exports them ([backup.rs](../packages/player/src-tauri/src/backup.rs)).

the local library scan is in-memory state from the android bridge, not an uploaded library index ([useLocalLibraryScan.ts:16-103](../packages/player/src/hooks/useLocalLibraryScan.ts#L16-L103)). favorites, playlists and history are the durable local library records.

## sonarium jam

jam is a local lan remote control server. it is off by default ([coreSettings.ts:313-320](../packages/player/src/services/coreSettings.ts#L313-L320)). the server process only starts when the setting is turned on, or at app start when it was already on ([httpApiHandler.ts:129-135](../packages/player/src/services/httpApi/httpApiHandler.ts#L129-L135)).

what it exposes:

- playback control: play, pause, seek, next, previous, volume
- queue: add, remove, go to, clear
- search and add results to the queue
- lyrics for the current track
- favorites and save queue as playlist
- some settings, including theme and language
- navigation actions

the routes are in [routes.rs:168-209](../packages/player/src-tauri/src/http_api/routes.rs#L168-L209).

the security model, stated plainly:

- **pairing is required.** every browser pairs with the qr code or 6-digit code and receives a per-device bearer token. requests without a valid token get a 401. only sha256 hashes of tokens are stored ([auth.rs:20-40](../packages/player/src-tauri/src/http_api/auth.rs#L20-L40)).
- **pairing is rate limited.** 5 attempts per minute per source address ([auth.rs:150-158](../packages/player/src-tauri/src/http_api/auth.rs#L150-L158)).
- **lan exposure.** the server binds `0.0.0.0` on ports 4120 to 4129 ([http_api/mod.rs:16-17](../packages/player/src-tauri/src/http_api/mod.rs#L16-L17), [http_api/mod.rs:88-99](../packages/player/src-tauri/src/http_api/mod.rs#L88-L99)).
- **ip and host filter.** callers must come from a private, loopback or link-local address, and the host header must be an ip, localhost, or a private dns suffix. public addresses and public domains get a 403 ([access.rs:14-90](../packages/player/src-tauri/src/http_api/access.rs#L14-L90)).
- **cleartext http.** the remote browser talks to the phone over plain http on the lan. there is no tls.
- **revocable devices.** `GET /api/v1/auth/devices` lists paired devices and `DELETE /api/v1/auth/revoke-all` revokes every token. the qr popover exposes the same actions.

the privacy tradeoff is that a convenience feature turns the phone into a lan server. the app's no-telemetry claim still holds, but anyone on the same network can reach the pairing endpoint and control local playback once paired.

use it at home, then turn it off. do not enable it on cafe, airport, hotel or other shared wifi.

## media privacy shield

Sonarium has a media privacy shield on by default (`core.privacy.mediaShield`,
Preferences -> Privacy) so Google apps and other apps cannot quietly read what
is playing or browse the library:

- **playback capture blocked**: `android:allowAudioPlaybackCapture="false"` in
  the manifest and `ALLOW_CAPTURE_BY_NONE` on Media3 ExoPlayer, USB AudioTrack
  and audio-output attributes, so other apps cannot capture Sonarium's rendered
  audio to identify tracks.
- **media controllers locked down**: the Media3 session `onConnect` rejects
  packages outside Sonarium, Android system media components
  (`com.android.systemui`, `com.android.bluetooth`, car/phone system packages)
  and Android Auto projection clients; other apps cannot bind to the exported
  `MediaLibraryService` to control or scrape playback.
- **metadata shield**: while on, the media session metadata, notification,
  lock screen, widget, Bluetooth/AVRCP and Android Auto metadata expose only
  "Sonarium" plus Playing/Paused (no title, artist, album, artwork, album
  artist or lyrics), notification visibility is private, native artwork
  fetching is skipped, Android Auto library browsing/search/resumption is
  refused, and Discord Rich Presence updates are rejected. Playback controls
  and the in-app UI keep working normally. Turn the setting off to show track
  details on the lock screen, car head unit, Bluetooth display or Discord; the
  playback-capture block and untrusted-controller rejection stay on.
- **no embedded big-tech SDKs**: the app still has no analytics, crash
  reporting, advertising or Google Play Services libraries, no
  `google-services.json`, and package visibility queries remain limited to the
  Discord RPC service and Xiaomi settings shortcuts ([AndroidManifest.xml](../packages/player/src-tauri/gen/android/app/src/main/AndroidManifest.xml)).
  Helium/browser audio-jitter patching is not part of Sonarium ([audio-support.md](audio-support.md)).

limits: apps with accessibility access can still read the on-screen UI, Android
usage stats can see that Sonarium is in the foreground (not the track), and a
microphone in the room can still hear speakers. The shield reduces system
metadata and internal-audio capture, it does not stop ambient listening or
screen-reader-level surveillance.

## short version

- no telemetry libraries, no accounts, no analytics
- network is used for plugins, themes, lyrics, artwork, metadata and streams
- downloads, queue, history, settings and caches stay in app-private storage
- jam is opt-in, pairs each browser with a revocable token, and is still plain http on the lan
- there is no app self-updater
