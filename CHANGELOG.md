# changelog

all notable changes to sonarium. format follows keep a changelog.

## [1.0.10] - 2027-01-06

work in progress for the next release: Android 13-17 support, MIUI, library preservation, Android Auto, offline hardening and session restore.

### features

- MIUI 14 and Android 13 support: separate runtime notification and local-audio permission flows, MIUI/HyperOS detection, safe autostart/battery/notification/app-details settings shortcuts, Xiaomi offline battery guide fallback, and translated permission/guide strings.
- favorites and library preservation: legacy favorites, playlist and queue format migration; rolling automatic local snapshots with validated restore when live data is missing or corrupt; portable plain-zip library export/import (favorites, playlists, queue, downloads metadata, settings, themes, plugin metadata, history DB) with secret-shaped settings redacted; existing encrypted SNRB1 backups remain compatible; backup panel actions for restoring the last snapshot and saving/importing portable copies.
- Android 14-17 support: Android 14/15/16/17 compatibility audit and docs, 16 KB ELF/zip alignment validation in `check-apk.mjs` with pinned NDK 28 and uncompressed aligned jniLibs, edge-to-edge/cutout theme handling, and API 27-37 permission policy helper.
- Android Auto/car completion: native MediaLibraryService browse tree for queue/favorites/playlists/library with paging, cross-section search, playlist contexts, headless playback fallback and metadata/artwork/albumArtist; JS library snapshot push (`playbackSetLibrary`) and `auto-play` event handling.
- full process-death session restore: persisted playback snapshot (current item, queue/order, position, repeat/shuffle, active provider, paused/playing state), legacy migration, and restore without auto-playing paused sessions.
- Discord RPC links and reconnect: maps clickable `details_url` (song/title), `state_url` (artist line) and `assets.large_url` (album artwork/text) with 256-char validation, drops shared listening stats, keeps paused presence clean (artist only, no Paused/time text or timers), retries/republishes the latest playback state when Discord quits or reopens (Android host retries every 1-5s, desktop heartbeat every 5s), and the mobile RPC plugin builds MusicBrainz or Discogs album/artist links locally with no extra network call.
- media privacy shield (toggle in Preferences -> Privacy, off by default): blocks other apps from capturing Sonarium audio playback (`allowAudioPlaybackCapture="false"` and `ALLOW_CAPTURE_BY_NONE` on Media3 and USB AudioTrack paths), rejects untrusted media session/library controllers so random apps cannot bind and enumerate the queue/favorites/playlists, hides track/artist/album/artwork/lyrics from the media session, notification, lock screen, widget, Bluetooth/Android Auto metadata and Android Auto library browsing, blocks Discord presence updates while on, and keeps playback controls available. turn it off to show track details on lock screen, car or Bluetooth displays.
- artist pages: Similar Artists moved below Popular tracks and a Play button above the songs queues and plays the artist's tracks.
- mobile streaming service resilience: explicit provider candidates (for example an alternate Monochrome version) stay selectable through resolution and retry, provider-scoped candidates resolve through the provider that returned them, multi-provider fallback prefers studio versions over live/remix/cover matches, and plugin `api.Http` handles 204/205/304 responses in workers.

### fixes

- media privacy shield defaults to off and the toggle applies immediately; missing/non-boolean values no longer keep it on, so Discord presence works when disabled.
- Monochrome/Spectrima rate-limit handling: picker 429 respects Retry-After with bounded backoff, rate-limited candidates do not hammer the same endpoint or fail the whole track when alternatives exist, and a recoverable rate-limit message is shown when needed.
- stream fallback hardening: truncated preview streams are rejected before and during playback, wrong-duration candidates are filtered across providers, and explicitly selected candidates stay selected through recovery instead of switching to a ~40s SoundCloud version.
- community fixes from codebam (https://github.com/codebam): live performance-mode updates and correct Android SDK-to-version mapping; flaky queue/plugin-event test fixes; Jam exact public-route auth matching, Google API key redaction, `/local` symlink confinement and bridge pending-request cleanup; Android `MODIFY_AUDIO_SETTINGS`, device-model bridge, native metadata/focus/Auto fallback/artwork fixes, AutoBrowse page overflow and keypad mapping; release signing, stats, APK ELF/script helper fixes; shared reduced-work/performance setting refactor; and documentation link/security/release accuracy updates.
- Monochrome source lookup fix: search, stream resolution and reporting switch to Spectrima's current catalog and v2 API, root-relative media paths resolve correctly under `/api`, and Turnstile session verification is only requested after a 401 instead of failing source lookups up front.
- mobile streaming fixes: forced-provider candidates without a source now resolve through the provider that returned them, multi-provider fallback drops live/remix/cover candidates when a studio version exists, and an explicitly picked stream candidate is no longer rejected for title/duration differences (fixes selecting a different Monochrome version); plugin Http no longer throws on 204/205/304 responses.
- audio integrity fixes: webview bit-perfect bypass now routes the master gain around the limiter instead of leaving it compressing peaks, preamp/EQ/bass/loudness/speed are range-clamped in setters and at graph application (NaN-safe), and webview ReplayGain caps linear gain at 4x (+12 dB) to match native. audited all audio paths: no dither, random per-sample noise, PCM/AudioBuffer mutation or audio-context fingerprint jitter in Sonarium; stream proxy is byte-for-byte passthrough. docs/audio-support.md documents that browser-engine jitter (Helium, linux desktop only) is external and how to disable it; Android runs native Media3 or the system WebView, not Helium (Brave/Cromite are the Android choices).
- strict-offline hardening: provider lookup, retries, recovery, cached HTTP, downloads, yt-dlp probes, direct native/HLS audio and native handoff fail closed offline; loopback/download/cache symlink confinement, stream-proxy header timeout and expanded URL/token/header log redaction.
- accessibility and UI polish: accessible names/roles, 44px touch targets, contrast fixes, text wrapping/font scaling, focus-visible/reduced-motion handling, mobile-visible hover actions and localized labels across player/queue/dialogs/settings/plugins/themes/Jam/history.
- docs cleanup: removed stale 1.0.0/1.0.5-era design notes and duplicate PonyDroidOS/Xiaomi docs, moved historical release notes/checklists to `docs/releases/`, added docs index and Android 14-17/Auto docs; F-Droid metadata updated to re-released 1.0.9.
- plugin view isolation (phase 3): raw/MCP view plugins now run inside an opaque-origin sandboxed iframe (`sandbox="allow-scripts"`, no same-origin) with strict meta CSP, no eval, shadowed parent/bridge/storage/network globals, source/origin/nonce-validated postMessage API limited to Navigation and Playback, theme/playback sync, 8s timeout/retry and cleanup; worker component views remain blocked and legacy trusted page views remain for tests/internal callers.

## [1.0.9] - 2026-12-31

android audio and focus reliability, Discord RPC fixes, Monochrome fallback fixes, plugin isolation hardening and startup performance.

### audio and bluetooth

- SonariumMediaService focus state machine fixes: reclaim ducking on every start path, avoid duplicate focus requests, handle delayed focus polling and refused focus cleanly, ignore stale focus callbacks after release, and release focus on every pause/stop/teardown path.
- Bluetooth and route handling: shared route policy for A2DP, SCO, LE Audio, hearing aids, USB, HDMI and wired devices; noisy-route broadcasts keep playing on remote routes while pausing for local speakers and unplugged wired headphones; remote device tracking and richer output diagnostics.
- Media service lifecycle updates: media-button handling on all start paths, media session release order, accurate available commands and next/previous flags, foreground-service immediate notification, stall watchdog hardening, and native auto-advance metadata/artwork updates.
- native audio engine stability: persistent native queue sync across re-renders, lookahead updates no longer request play while paused for focus, duplicate state/track events are deduped, repeat-one and repeat-all restart reliably, seek and position handling is finite-checked, and DSP/ReplayGain/preamp values reject NaN or non-finite gain.
- USB exclusive output clears stale mixer attributes on device changes and DSD fallback, and reports no-DAC correctly instead of a generic unsupported-source error.
- call and focus handling: transient and can-duck focus loss now pauses instead of playing over videos or calls; resume polling waits out calls/SCO and backs off on refused requests; the foreground notification stays alive while paused for focus so long calls do not lose resume state.
- Bluetooth earbud interference fix: system audio effects are disabled on Bluetooth/LE/HDMI/remote routes, neutral DSP settings no longer create or rebind effects, and route changes release stale audio effects cleanly.

### playback and focus

- Monochrome no longer silently switches to YouTube on a Cloudflare challenge, a slow search, a lookup timeout or a cancelled playback check; native challenge search queries are separated from the stream executor so lookups are not queued behind the challenge, and challenge timeouts cover the load retry and interactive budget.
- Discord Rich Presence host is registered in the Tauri permission manifest and capability, so `api.DiscordPresence` actually works in builds. Native status/error parsing is fixed, application ids are validated as unsigned snowflakes, timestamps convert to milliseconds, SET_ACTIVITY treats a successful local Binder transaction as delivered instead of waiting for a nonexistent acknowledgement, updates are rate-limited, clear disconnects cleanly, and status fields pass through the SDK.
- missing-artwork placeholder tiles now use separate `--artwork-placeholder-bg` and `--artwork-placeholder-icon` theme tokens, so themes can style the tile background and the music-note icon independently across now playing, mini player, player bar, offline list and history rows.
- focus handling: modal sheets only trap the topmost dialog, nested sheets close one at a time, Android back blurs a focused text field before closing or navigating, search autofocus respects open dialogs and other text fields, and mobile queue rows are keyboard/D-pad reachable.
- Android Auto and car support: SonariumMediaService now exposes a MediaLibraryService session with browse/search/playback controls over the queue, automotive metadata and MediaBrowserService intent filters, so Android Auto and car head units show and control Sonarium's own high-quality playback and metadata.
- PonyDroidOS R / Kyocera GRATINA KYF42 support: hardware keypad navigation and key mapping, no-touchscreen manifest/automotive declarations, compact 320dp layout, outer-screen MediaSession metadata with album artist/duration/lyrics extras, and adaptive low-RAM behavior.
- low-end and older phones: automatic device-tier detection enables performance mode and reduced work, smaller artwork/widget bitmaps, lower cache budgets, 4 Hz lyrics position updates on reduced work, and safer API 27+ compatibility.

### plugins and security

- plugin worker isolation hardening: prototype-chain blocking for WebIDL worker globals, dynamic import and import.meta blocked via compiler transform and runtime backstop, bootstrap global removed before plugin code runs, and extra worker globals shadowed; load/hook/compile timeouts and disposal cleanup prevent hanging plugins and leaked views/settings.
- capability enforcement covers providers, streaming, metadata, lyrics, dashboard, discovery, events, navigation and views; providers are ownership-scoped, global settings deny secrets, integrations, privacy switches and plugin switches, and legacy empty permission lists no longer bypass explicit discord-presence.
- Rust hardening: zip extraction enforces entry-count and extracted-size limits, rejects traversal, absolute paths and symlink writes; recursive copy rejects symlink escapes and cycles; downloads enforce a 4 GiB cap on all response paths; URL path tokens, credentials, fragments and signed query keys are redacted from logs.

### performance and cleanup

- queue, settings and playback-position persistence only write changed keys, batch and debounce disk saves, flush on backgrounding, and load queue/position keys in parallel; startup defers Jam bridge setup and history retention pruning until after first paint; favorite/playlist/player-bar selectors avoid unrelated re-renders and shuffle skips avoid rebuilding order arrays.
- mobile network speed: bounded DNS cache, pooled HTTP clients with HTTP/2 windows/keepalive, TCP keepalive and HTTP/2 ping on Android, 1 MiB pipelined stream-proxy chunks, metadata/search/playlist coalescing and caches, and next-track prefetch after local/downloaded playback.
- memory reductions: smaller SQLite pool/page cache, bounded history reads, React Query and lyrics-translation cache trimming on low memory, fixed local-import blob URL leak, shared image-reveal observer, lower widget bitmap retention, and activity/service listener cleanup.
- removed remaining desktop-only paths: local plugin loader branch in settings, desktop keyboard-shortcuts settings UI, unused fs watch capability/feature and unused upload plugin wiring, unused desktop branding assets and desktop wording in Android metadata/docs.
- CI actions bumped to codecov-action v7.2.0 and fetch-metadata v3.1.0.

## [1.0.8] - 2026-12-26

mobile presence, lyrics translation, playback resilience, plugin safety and Android hardening.

### features

- lyrics translation button backed by a configurable LibreTranslate-compatible server, with endpoint and API key settings in Preferences, batching, a bounded translation cache, synced line timing preserved and other lyric annotations kept. Missing or invalid endpoints, auth, rate limits, unsupported languages, server errors and network failures show clear errors; strict offline mode blocks translation before any request is sent.
- Discord Rich Presence host capability (`api.DiscordPresence`) for Android and the public Sonarium Mobile RPC plugin (`sonarium-mobile-rpc`), including opt-in Fluxer and Stoat custom status and optional mobile companion integrations. The explicit `discord-presence` permission is required even for legacy plugins with empty permission lists.
- the Android Discord host binds to the official Discord app's exported local Binder RPC service (`com.discord.socialsdk.rpc.IDiscordRpcService`), owns the Discord application id and native session, probes and retries with backoff, and clears presence on stop, disable or unload. No Discord login, token, OAuth or bundled SDK is used.

### playback and library

- YouTube stream resolution is more resilient: probes request a playback-sized range past 1 MiB with the client User-Agent and reject redirects or capped URLs, InnerTube retries with a fresh visitor session when a stream URL is capped, and the loopback proxy fetches bounded 256 KiB chunks to work around strict googlevideo Range responses; native HTTP 403 errors trigger provider recovery instead of repeated source errors.
- active provider candidate lookups time out after 15 seconds and fall back to other installed streaming providers; stream recovery keeps the current item and pending re-invalidations instead of dropping them, and clears stale source state on failure.
- pausing while a stream resolves cancels the in-flight resolution and clears loading instead of leaving the transport spinner stuck; cleared sources and stop clear native PLAYING/mirror state, foreground notification and wake lock instead of leaving a phantom media session.
- an already-loaded current source is kept across queue re-renders, native window resyncs no longer reapply a saved start position, and explicit streaming provider choices persist across restarts and metadata-provider pairing.
- artist and album navigation falls back to search for local, offline, personalized and other non-metadata sources; artist pages show an unavailable state instead of duplicate errors, metadata provider responses are normalized, and missing artist or source fields no longer crash album, favorite, queue or library-health views.
- candidate matching prefers studio recordings over remix, live, cover and music video matches; the track table shows title before artist; the Monochrome challenge timeout drops to 20 seconds with faster per-attempt timers.
- mobile layout fixes: the lyrics toolbar wraps on narrow screens, settings navigation stays scrollable in landscape and split-screen, touch targets meet minimum sizes, and Android font scaling no longer jumps on first paint.

### plugins and storage

- plugin registry verification fails closed when the native verifier returns no verdict; Rust Ed25519 verification requires exact 32-byte keys and 64-byte signatures and uses strict verification that rejects weak keys and non-canonical signatures.
- marketplace installs validate the extracted manifest id and version against the registry entry; plugin managed paths, download cleanup and relative path resolution reject unsafe path segments, separators and paths outside app data or the plugins directory.
- plugin settings and custom widgets are unregistered and archived on disable, restored on enable, and removed with stored values on uninstall; malformed setting definitions are dropped, widget crashes render an unavailable fallback instead of taking down settings, and custom widget lookups ignore malformed plugin ids.
- backup restore quiesces queue and playback-position persistence before swapping files and resumes it only on failure; backup creation and restore enforce entry-count and size limits; cache and temp cleanup refuses symlinked cache paths and removes symlinks without following them.
- persisted downloads, favorites, queue, layout, shortcuts, mobile enhancements, personalized feed and provider selections are sanitized on load with safe fallbacks instead of crashing startup on corrupt or partial data; setting definitions are normalized on registration.
- native Media3 service validates native playback URLs before queueing them, parses native queues off the main looper, applies pending seeks after startup, rejects unsupported URLs with `unsupported_source`, reports HTTP response details on native errors, handles user-stop focus loss as a user pause, and guards cleanup after destroy.

### security

- stricter Android WebView settings and CSP, native playback URL allowlist, explicit device-transfer and cloud-backup exclusion rules, and scoped Discord presence ownership with explicit capability grants; native HTTP target checks also reject local-use NAT64 addresses.
- the stream proxy validates chunked Range responses (exact start offset and total length) and bounds each upstream read to 256 KiB while keeping per-launch route authentication.

### cleanup

- removed desktop-only code, settings and dependencies: MPD, desktop Discord IPC, Windows mixer, desktop media controls, Flatpak and AppImage/Wayland setup, title bar and frameless window controls, desktop profiles, desktop yt-dlp binary setup and verification, and desktop release tooling. Sonarium is Android-only; the mobile Discord Rich Presence host is a separate Android Binder bridge.

## [1.0.7] - 2026-12-23

performance and stability hotfix for Android.

### performance

- performance mode and Android battery saver/power-save now reduce real work: motion and image-reveal animations are disabled, heavy visual effects are flattened, dashboard shelves/items are capped, non-essential dashboard sections are skipped in reduced-work mode, and long mobile track rows skip offscreen rendering.
- normal usage is lighter too: query cache defaults are bounded, stream prefetch is capped and skipped on power-save, data-saver, or very slow connections.
- the native audio engine is built in when available (no playback toggle).
- Android media service trims non-essential artwork/cache memory under memory pressure.

### playback and reliability

- permanent Android audio-focus loss no longer auto-resumes or polls to steal focus back; noisy-route handling pauses when the active route cannot be confirmed as remote.
- history SQLite storage is hardened and can recover from a corrupted history database with a user notice.

### cleanup

- removed unused legacy dashboard widget code.

## [1.0.6] - 2026-12-21

performance, plugin isolation, storage controls and exclusive USB output, with hardening across playback, lyrics and release automation.

### playback

- Smart Shuffle joins random, balanced and explore modes: related recommendations fill the queue while keeping your own tracks first and moving recently played tracks back.
- playback restore covers the native queue and activity/process recreation more completely; saved position and session state restore paused without starting playback on their own.
- stream resolution carries the resolved audio source through candidates and retries; downloads check free space before saving, keep local files and playlists out of download deletion, and confirm removing a download or clearing the queue.
- exclusive USB output is opt-in on Android 14+: Media3's AudioTrack is pinned to a USB DAC and requests BIT_PERFECT mixer attributes at the decoded rate when supported, bypassing Sonarium DSP/ReplayGain/preamp/speed and falling back to Android's mixer with a diagnostic reason. DSD/DSF/DFF is not supported and no DAC hardware verification has been run.
- playback diagnostics report output path, exclusive format, sample-rate match and fallback reason, and audio output changes re-evaluate USB routes.
- Bluetooth route changes no longer republish USB status or reapply playback parameters, removing a pause/start delay when Bluetooth audio connects.
- Bluetooth/LDAC awareness: diagnostics use the routed AudioTrack (with Bluetooth A2DP/SCO/LE Audio and USB fallback) to report the active device, Bluetooth profile and device-supported sample rates such as 96 kHz; Android keeps ownership of LDAC/codec negotiation and the non-exclusive mixer path.

### plugins and security

- logic plugins now run in a dedicated Web Worker with typed JSON-only RPC; network, DOM, storage, wasm and Tauri/Android bridge globals are locked down, and CSP drops `unsafe-eval` (view plugins still render in the app page and are not isolated yet).
- plugin capabilities and the signed registry contract stay host-enforced; `["none"]` remains default-deny with legacy `[]` compatibility for existing plugins.
- logs, exported logs and diagnostics redact URLs, query strings, auth headers, bearer tokens and sensitive key/value pairs; local diagnostics show crash/ANR markers and recent native playback failures, stay on-device and can be shared redacted.
- strict offline is enforced in the JS HTTP host as well as native sync; backup import rejects case-variant skipped folders and dishonest entry sizes before touching live data, and the local stream server rejects non-regular files while keeping its per-launch token boundary.

### storage and performance

- settings adds a storage breakdown for cache, downloads, local files, history and plugins plus a safe Clear cache action that leaves user data untouched; in-memory caches trim on Android `onTrimMemory` and caches have a 64 MB budget.
- history retention can keep plays forever or prune after 30/90/180/365 days, applied at startup and when changed.
- Android baseline profiles are packaged and checked in CI and release verification; release builds use R8 minification and resource shrinking.
- APK size budgets and trimming checks run in CI and before release upload; `scripts/perf-benchmark.py` adds repeatable cold/warm start and PSS benchmarking.

### lyrics, artwork and ui

- lyrics providers update NetEase search/headers and OVH title cleanup, stop fetching Genius automatically, and keep request failures out of URLs.
- the shared lyrics engine adds a LibreTranslate-backed translation engine (batching, caching, timestamp-preserving plain and synced text) and the backend API can return cached translated lyrics with `target_language`; Hebrew and RTL are included in the supported locale map.
- Hebrew (`he_IL`) localization and right-to-left layout support join the supported locales, with translated mobile, dashboard, DSP, lyrics and settings strings and RTL-safe controls across the app.
- artwork variants downscale Apple, Deezer, SoundCloud and YouTube images to requested display sizes instead of always loading originals.
- the Sonarium brand theme is now the default theme, with legacy default-theme selections falling back to Sonarium; the Discovery variety slider was removed and recommendation providers receive a fixed variety.
- the Cloudflare playback check adds a per-attempt watchdog, retries stalled loads and shows Try again/Cancel instead of spinning forever; HTTP errors and renderer crashes also close it cleanly.
- dialogs get a focus trap and Escape/restore behavior; queues, downloads and playlists use consistent confirmation dialogs; sidebar collapse, playlist import from empty state, search clear, live lyric bar hide/open and copy actions improve mobile controls.
- lyrics UI labels and states are localized across the supported locales, including Hebrew.

### release

- release workflow publishes a tagged build, calls verification through `workflow_call`, and publishes to GitCafe only after verification succeeds; manual dispatch and missing-token guards fail loudly.
- release verification checks out the exact tag ref, re-checks checksum, signature, manifest, ABI set and APK budget, and publication retries missing GitCafe drafts instead of silently succeeding.
- verified tags also submit the signed APK to HoloMarket's moderation queue and refresh the Komi Store index; Komi Store discovers the GitHub releases automatically.
- 1.0.6 version and versionCode metadata, changelog, in-app changelog entries and fastlane changelog are prepared; tagging and publishing remain manual.

## [1.0.5] - 2026-12-16

native audio focus, faster monochrome starts, safer networking and playback fixes.

### playback

- native Media3 is the default engine; audio focus pauses/resumes, media keys and lock screen controls stay in sync.
- downloads win over prefetched streams; stream recovery keeps position and retries cleanly; shuffle and repeat-all edge cases fixed.
- playback position saves per queue item and restores paused after restart; a live native session is adopted after WebView/activity recreation.
- stream picker shows resolving/error states, retries, cross-source search and a Wrong version action for Monochrome and other provider plugins.
- native preamp, speed/pitch, EQ, bass, loudness, ReplayGain and limiter are applied; DSP bypass neutralises the native chain. output remains non-exclusive, no bit-perfect claim.

### monochrome

- faster stream start (no header probe, reject track pages by URL) and no signed URLs or queries in logs.
- isolated challenge WebView with theme, progress, retry and activity-recreation safety; version-requested matches are preferred.
- wrong-version reports work end to end (Rust/Kotlin/JS).

### android and privacy

- dontkillmyapp battery guide in Downloads; Hide Slop unified across search/dashboard with explanations and source metadata.
- strict-offline filters remote artwork across UI, player bar and media session; plugin permissions keep legacy `[]` compatibility, add `["none"]` default-deny and namespace isolation.
- backup restore validates archives and SQLite migrations before swapping live files, stops native playback before reloading, and cleans stale WAL/SHM files.
- local stream proxy requires a per-launch token on stream/local/media routes; loopback URLs rebind after restart.
- native HTTP clients reject private-network, DNS-rebinding, unsafe redirect and IPv4-mapped/tunnel targets; signed URLs are redacted and artwork URIs validated.

### release

- workflow actions are SHA-pinned; release verification checks checksum, version and provenance; CI adds Android debug build, Rust tests and changelog lint.
- Sonarium device torture scripts added: `scripts/sonarium-light.py` and `scripts/sonarium-heavy.py`.

## [1.0.4] - 2026-12-13

playback, monochrome and low-end android fixes, plus a new theme and an AI music filter.

### playback

- the next track is prefetched while the current one plays, and a cached head candidate is reused, so next and auto-advance no longer wait for a full provider round trip.
- native buffering is only treated as a stall after ten seconds without new data. a slow but healthy flac stream is no longer swapped for another provider, and seeking during buffering does not look like a stall.
- the native buffer is capped at 6 mb / 50 s and the stall watchdog is cleared on destroy.
- restored android tracks resolve only after the user presses play, so a cold start no longer opens the monochrome challenge.
- a verified local download wins over a fresh cached remote url, so downloaded tracks play from disk.
- pressing play on a loading or failed track no longer starts a second concurrent resolve.
- a dismissed monochrome playback check is not retried, and a 404 is final.
- 429, timeouts and 5xx back off for 8 seconds and stop after two attempts instead of four silent retries.
- the play clock resets when the source changes, so a transient pause no longer stops the new stream.
- short provider previews are rejected for full-length tracks, and a monochrome pick that is a different same-length sibling track is refused instead of playing the wrong recording.

### monochrome

- metadata and the flac header are fetched in parallel, with metadata starting before the session, pick and probe.
- the flac header read is capped at 64 bytes, so a cdn that ignores range cannot load a whole file into memory.
- strict offline now blocks search, session, pick, probe and report before they reach the kotlin http client.
- a clean install selects monochrome instead of a soundcloud preview, including when the metadata plugin advertises its own streamer.
- signed media urls are reduced to the host before they reach logcat or the logs.

### android and privacy

- the freedroidwarn google developer verification notice is shown once per app version.
- the battery exemption prompt re-reads its state when the drawer opens or the app returns, so it no longer stays on screen as a dead button.
- lan access defaults to off.
- low-ram devices auto-enable performance mode once, decode 384 px artwork and keep the native buffer smaller.
- the file provider only exposes the app's own pictures directory.
- the document language follows the selected locale, and the dashboard strings are translatable.

### quality of life

- a new sonarium theme built from the site palette, in light and dark.
- hide slop, on by default: hides ai-generated tracks, ai covers and suno/udio uploads from search and recommendations.

### thanks

- Jecka (https://github.com/jecka22lr) for reviewing the playback and monochrome paths and helping find and fix the bugs in this release.

## [1.0.3] - 2026-12-12

bug fixes for playback reliability, the monochrome check and android 8.1-17.

### playback

- the native player mirrors play/pause changes back to the ui, so returning to a long-running session shows the correct transport state instead of a stale play icon.
- background audio is no longer stopped when android reclaims the activity; only leaving the task stops the service.
- the now playing and mini player source label shows the provider that is actually streaming, with proper names for monochrome, soundcloud and youtube.
- when the active streaming source cannot serve a track (region block, licensing gap, removed upload), resolution automatically falls back to the other installed sources before showing an error.
- a stuck monochrome resolution can no longer leave a queue item loading forever; retries back off and release the item.
- native monochrome playback streams directly from the provider instead of the loopback proxy, removing the stutter and long start delay on high-bitrate flac.
- audio effects are created only when active, network playback holds a wake mode for screen-off sessions, and audio-session changes rebuild the dsp without glitching.
- next and previous keep the current track audible until the new source resolves instead of leaving a silent gap; a transient empty queue no longer stops the service.

### monochrome

- the cloudflare playback check follows the active app theme instead of a hardcoded grey card.
- the check reports "verifying you are human…", asks for interaction when needed, retries a failed widget and shows "starting playback…" when done instead of a blank panel.
- cancelling or dismissing the check releases the wait immediately; the whole check is capped at 45 seconds instead of 90.
- flac bit depth is read from both camelcase and snakecase payloads.
- matching uses duration and version penalties, so a remix, live cut or cover is not chosen over the real track.
- duplicate recordings are collapsed into one picker entry, and tighter timeouts plus a failure cache stop a slow search from stacking retries.
- bluetooth and cast route changes no longer pause playback through the noisy broadcast.

### android

- android 8.1 and 9 downloads/backup exports request the legacy write permission; android 13+ keeps using media audio access.
- the declared minimum sdk matches the built app (android 8.1, api 27).
- dark-only themes reject a light-mode override from the theme control.

### fixed

- updated the log export and settings tests for the sonarium branding.

## [1.0.2] - 2026-12-11

fixes, quality of life, and a stronger streaming and audio path.

### streaming

- native monochrome lossless streaming without the downloaded plugin: built-in provider, source picker, turnstile session and flac mapping, verified on the phone.
- a failed stream candidate now falls through the other installed streaming providers instead of ending playback.
- the stream picker lists the provider, lossless warning, codec and bitrate so a fallback is visible before switching.
- archive.org joins the signed registry, flac preferred, credited to Sonarium.

### audio

- end of queue pauses at zero and keeps the track loaded, so play restarts it instead of unloading or looping the last item.
- a single-item queue stops cleanly at the end instead of replaying forever.
- flac and opus streams keep their codec through the proxy and the now playing diagnostics.

### quality of life

- spotify and apple music themes, including a spotify light palette and apple word-by-word lyrics timed from line-synced lyrics.
- performance mode flattens shadows, gradients and motion, and now wins over theme gradients.
- theme mode only offers light on themes that ship a light palette. aurora, ember, lagoon and moss stay dark-only for now.
- settings is full-bleed behind the status and gesture bars.
- plugin store metadata is one readable line instead of tiny tags.
- larger now playing artwork and a splash mark that scales with the screen.

### fixed

- the prepaint background follows the active theme instead of leaving a pink strip behind the system bars.
- android 8.1 is the minimum; performance mode defaults on below android 10.

## [1.0.1] - 2026-12-10

hotfix for playback and registry hygiene.

### fixed

- youtube playback on android resolves through newpipe extractor and the visionos client, which is not throttled. the old innerTube path stopped after the first megabyte.
- monochrome metadata skips the legacy redirect and caches responses for five minutes.
- the last.fm plugin is removed from the registry.
- community plugin registry hashes are corrected and the registry is re-signed.
- upstream sync keeps dismissed issues closed and ignores tooling-only commits.

## [1.0.0] - 2026-12-09

first stable release. audio, security and data work on top of beta.10.

### added

- encrypted local backups: argon2id + aes-256-gcm, settings/playlists/queue/favorites/downloads metadata/history, exported to Downloads/Sonarium.
- privacy dashboard with a local, redacted request log and a clear action.
- strict offline mode blocks non-loopback requests at the plugin and app api boundaries.
- native media3 queue window with gapless advance behind `core.playback.nativeAudio`; the webview stays the default.
- spotify playlist import plugin for public playlists, metadata only.
- release checksums, `release-manifest.json` and sigstore build provenance.

### changed

- settings category shortcuts show icons above their labels.
- installed plugins compile in a small parallel pool at startup.
- the plugin registry audit runs in ci.

### fixed

- git.cafe registry fetches no longer carry a cache buster that returned 400.
- backup restore reloads the app so in-memory stores cannot overwrite the restored files.

## [1.0.0-beta.10] - 2026-12-07

design pass for the dense mobile screens, plus the first experimental native playback option and fixes from the beta.9 phone run.

### added

- an experimental media3 exoplayer engine can play audio natively behind `core.playback.nativeAudio` (off by default). it skips the webview dsp and plays one item at a time.
- the current track's lyrics are published in the Android media session for controllers that sync them. thanks @jecka22lr.
- every curated plugin has a real icon in the registry.
- fresh installs seed the full default plugin stack: monochrome, soundcloud and youtube streaming, spotify metadata with apple artwork, and the deezer dashboard.

### changed

- playlist pages lead with one primary action and give the cover and title room.
- playlist rows balance the title, artist, duration and edit controls.
- plugin cards stay compact; version, reload and remove move to the overflow menu.
- settings navigation uses one row of category pills before the content.
- the home screen leads with a four-row Jump Back In shelf and quieter section headers.
- now playing shows the provider name and a stream picker instead of the source chip.
- the downloads drawer keeps titles readable and clear-all within reach.
- release apks ship arm64-v8a and armeabi-v7a in one build.
- the stream picker shows codec, bitrate and quality, and FLAC/WAV/ALAC are marked Lossless.
- the built-in adblocker now uses a generated host list from the lists AdNauseam enables by default, with provider allowlists so playback and lyrics keep working.

### fixed

- downloads are checked against the local file at startup and at play time; a missing or partial file clears the offline badge and offers a re-download.
- the media service survives teardown without the artwork executor crash.
- the plugin store asks before installing a plugin.
- the stream proxy refuses private and loopback upstream targets, so a local app cannot use it to reach other local services.

## [1.0.0-beta.9] - 2026-12-06

baseline polish for playlists, history and recovery.

### added

- plugins can read listening history, top artists, albums and tracks, and ask for a plain-text summary.
- playlists can use the artwork from any track as their cover.
- downloaded songs keep their lyrics for offline playback.

### fixed

- album, artist and search views show one clear message and a retry button when a provider fails.
- the home screen shows your history and playlists first, then fills in recommendations.
- the downloads drawer keeps its last row above the Android gesture bar.

### changed

- smart playlists are gone; the playlist view only shows the lists you made or imported.

## [1.0.0-beta.8.2] - 2026-12-05

downloads hotfix: visible state, retry and cancellation.

### added

- downloads now expose queued, downloading, verifying and failed states with progress.
- a running batch can be cancelled from the downloads sheet.
- failed downloads persist across restarts with retry and dismiss.
- jam exposes downloads through `/api/v1/downloads`, including queue download, cancel, remove and retry.

## [1.0.0-beta.8.1] - 2026-12-05

hotfix for registry and release sources.

### changed

- plugins and themes now load from GitCafe first, with GitHub as the fallback.
- release builds are mirrored to GitCafe; publishing the GitHub release publishes the GitCafe release.

## [1.0.0-beta.8] - 2026-12-05

theme and plugin reliability plus a real local library.

### fixed

- marketplace themes now actually render on Android. the WebView drops
  stylesheets created at runtime, which silently ignored theme CSS, toast
  layout and plugin CSS.
- toasts appear at the top of the screen again instead of the bottom of the
  page.
- local files imported with "play local files" are copied into app storage and
  keep playing after a restart.
- removing a local track deletes the copied audio file.
- playback starts as soon as a source arrives instead of waiting for a second
  canplay event.
- album deep links wait for plugin hydration instead of showing "album
  unavailable" while plugins are still loading.
- one broken plugin can no longer block startup; plugin load is capped at 15
  seconds.

### added

- "scan device music" imports the device audio library through MediaStore.
- a loopback media endpoint serves library files with range requests and only
  allows audio files under shared storage.
- marketplace themes apply immediately after installation.
- every shipped theme defines light and dark tokens for the mobile shell.
- jam pairs each browser with a QR code and a 6-digit code, keeps per-device
  tokens hashed at rest, and revokes them from the same popover. the api is
  versioned under `/api/v1` with stable error codes.
- community plugins and themes route through the curated registries; the app
  never fetches community submissions directly.

### changed

- the plugin registry ships mobile-capable plugins only. desktop-only and
  broken entries are hidden.

## [1.0.0-beta.7] - 2026-12-04

hotfix for the beta.6 input, search and theme regressions.

### fixed

- the app could stop accepting touch input after the keyboard opened or after
  returning from the background. the webview no longer forces its window
  visible while the activity is stopped, and the activity now resizes for the
  keyboard.
- the first track now fills the media session, lock screen and notification
  immediately, and artwork refreshes the notification when it arrives.
- the foreground notification carries the media session token, and a
  null-intent service restart no longer leaves a permanent ghost notification.
- the partial wake lock is held only while audio is playing, not for the
  activity lifetime.
- artwork loading is serialized, cancellable and capped at 8 mb.
- haptics on the top bar, search results, track actions, queue rows and
  settings tabs.
- local files now show their codec/container and bitrate in playback
  diagnostics.
- playback no longer stays silent when a track changes after the new source
  has already buffered.
- "play local files" now starts the files you picked instead of leaving the
  previous track selected, and imported files keep their own playable source
  instead of being matched to a provider song with the same title.
- logs can be saved to `Documents/sonarium-logs` with an opt-in toggle, and
  "open log folder" now opens that folder (or the log file) on Android.
- album artwork is smaller on phones, leaving room for the track list.
- toasts now appear above the player on phones instead of under the bottom
  navigation.
- the album page explains when its source plugin was removed instead of
  showing two load errors.
- fresh installs seed Monochrome, the Spotify metadata plugin and the Deezer
  dashboard, and prefer them by default.
- Obtainium install and update instructions are in the README and installation
  docs.
- search from the dashboard opened a blank page. an empty search now shows a
  prompt and focuses the search field.
- clearing the search box now clears the url and the results instead of
  leaving stale results behind.
- the top bar theme control is now system, light, dark instead of a switch
  that always opts out of the system setting.
- the saved theme is applied before the first paint, and the status and
  navigation bar icons follow the app theme.
- the native splash has a light and a dark background instead of always dark.
- marketplace themes without a dark block no longer produce light text on a
  light background.
- jam's `/api/views/register` endpoint is removed. it compiled untrusted tsx
  from a loopback request.
- the unscoped `upload:default` capability is removed.
- `exportToPublicDownloads` is restricted to app data.
- release builds strip native symbols, and the devtools packages are no
  longer runtime dependencies.

## [1.0.0-beta.6] - 2026-12-04

the cleanup and audio pass.

### audio

- replaygain 2.0 tags are read for local mp3, flac, ogg, opus and mp4
  files, and for finished downloads, with peak clamping and a track or
  album mode
- dsp bypass / external eq mode skips sonarium dsp so a usb dac or a
  system equalizer such as wavelet handles the stream. webview audio is
  still decoded and mixed by android, so this is not a bit-perfect
  guarantee
- the dsp tab reports the active output device, sample rate and whether
  a usb dac is connected, plus source codec/container, bitrate,
  replaygain state and the rest of the playback diagnostics
- native http prefers X25519MLKEM768 post-quantum key exchange, with
  classic-group fallback, matching current Chromium

### playback and ui

- notification, lock screen, bluetooth and headset transport controls now
  drive the webview player; the media session mirrors the real playing
  state and unplugging headphones pauses playback
- a fresh install seeds a metadata and a streaming plugin, so search and
  playback work without opening the plugin store first
- play next now queues the track after the current item instead of
  starting it when the queue is empty
- the phone queue button opens the full queue tab instead of the
  cramped right sidebar
- physical keypad and hardware keyboard support: arrows move focus,
  enter activates, escape goes back and media keys control playback,
  thanks to @jecka22lr
- launch no longer flashes white and plays a short local sonar intro
  around the bat mark
- the mobile sidebar no longer collapses the main view when it opens
- plugin lists no longer grow the settings view; long names and
  descriptions wrap and scroll inside the panel
- the what's new tab now shows sonarium releases, with upstream
  history kept separate

### privacy and cleanup

- p2p sync and spotify account sync are removed, including their
  settings panels and the lan sync server
- sponsorblock is replaced by a built-in adblocker that blocks known ad
  and tracker hosts plus AI chat widgets from Stevo's AI Blocklist in
  the http layer and the local stream proxy
- stream verification and its third-party mapping service are removed
- the android self-updater and its apk installer bridge are removed;
  android builds update through the store or the release page
- wrapped listening stats and vibe cards are removed
- mpd and discord stay desktop-only
- sonarium jam remains opt-in, stays stopped until enabled, warns that
  it has no password, and accepts local dns names such as .lan and
  .local while still rejecting public domain host headers

### performance

- the mobile player no longer re-renders the whole shell on every
  playback tick, and artwork colour extraction only runs when the
  artwork theme is on
- streaming provider search results are cached and concurrent stream
  resolutions are coalesced
- android requests the display's highest refresh rate, and drops motion
  plus caps the rate in battery-saver mode

### build and docs

- the android build output is named
  Sonarium-<version>-<abi>-<distribution>-<build>.apk, and the native
  bridge, media service and widget classes are sonarium-branded
- added playback design, audio support, offline and plugin, fork
  boundary, privacy and network, playback test matrix and resource
  measurement docs

## [1.0.0-beta.5] - 2026-12-03

ui polish pass on top of beta.4.

- top bar actions are bare icons now (menu, back, theme, queue) instead
  of filled button backgrounds; the theme toggle matches the rest of the
  bar
- the seek slider draws a visible track, played fill and thumb; before
  this it rendered as an invisible line with a floating dot on android
  webview
- queue action buttons (shuffle, save, clear) share the same height and
  alignment
- the search view no longer repeats the "Search" heading and query
  subtitle above the results
- the theme toggle no longer stretches its hit area over the whole top
  bar
- the next/previous transport icons keep their bar visible instead of
  collapsing into play triangles

## [1.0.0-beta.4] - 2026-12-03

the robustness pass, tested on a real phone (oneplus nord n10 5g).

bug fixes:

- pressing play no longer crashes: notification artwork is decoded with
  bounds and sample size instead of loading full-size covers into memory
- playing offline music no longer crashes: the local stream server
  streams files in bounded chunks instead of loading whole downloads
  into ram, with correct http range handling
- store-installed plugins activate immediately instead of staying inert
  until the next app restart
- hls streams start at full quality instead of the lowest rendition
  before ramping up, which was audible on bluetooth
- the active lyric line and the player tab strip stay legible under
  light themes; both used hard-coded dark surfaces before

ui:

- decorative blur removed everywhere; wallpaper frost stays on desktop
  and is dropped on android for performance
- 44px touch targets on phones, buttons press in on touch, and the
  settings navigation wraps instead of clipping off screen
- the album view on phones is rebuilt: full-width artwork, a roomy
  action row, and a clean track list without the heart column
- lyrics get a real segmented control in the player and a new engine:
  sonarium plugin lyrics first, then lrclib, netease and kugou, with
  cooldowns, stale-race guards and attributed-lyrics conversion
- 10 second skip back and forward buttons around the seek bar
- the offline downloads drawer is reworked with proper states, artwork
  and per-item actions, and downloads now carry cover art
- log messages use the full width on phones instead of ~90px
- user-supplied plugin installs are refused on android; the plugin
  store is the only install path
- the notification icon is the sonarium mark, and the last leftover
  branding strings in the widget and media notification are gone
- the eq gets a preamp, an output limiter and a clip light, so eq users
  can push volume before clipping and see when they touch the ceiling

under the hood:

- peer sync boots disabled until the webview configures it
- the dead desktop self-updater is removed from the android build
- advanced (file import) themes are removed; basic and marketplace
  themes from sonarium-themes remain
- android build warnings cleaned up and fix-path-env wired

## [1.0.0-beta.3] - 2026-12-02

third beta build, with proper release signing.

- release apks are signed with a dedicated release keystore instead of
  the android debug key, and ci verifies the signature with apksigner
  before uploading
- android version code is now 1000003, above the 1000000 used by beta.1
  and beta.2
- release credentials come from environment variables; builds without
  them stay unsigned so local work is unaffected
- hls streams that fail to load or decode no longer freeze the player
  silently: unreachable streams go through stream recovery, decode
  failures get one in-place recovery attempt, and anything left surfaces
  as a playback error
- release builds no longer block the local stream proxy: cleartext http
  is allowed only for 127.0.0.1 and localhost, which proxied sources such
  as youtube need to start
- in-app updates on android work now: the release asset digest reaches
  the native installer (it never did before, so every attempt failed),
  and the downloaded apk must be signed by the same certificate as the
  installed app before it is offered to the installer. assets without
  a published digest fall back to opening the browser
- the plugin marketplace fetches the registry from raw github, so
  registry changes land within minutes instead of waiting out a
  half-day cdn cache
- unused access_wifi_state permission removed from the manifest

note: beta.1 was signed with the android debug key, so it cannot be
upgraded in place by this build. uninstall it first, then install
beta.3. beta.2 was unsigned. future releases signed with the same
release key can upgrade normally.

## [1.0.0-beta.2] - 2026-12-02

second fixed beta build: the post-beta.1 fixes, rebuilt into one binary.

this release introduces:

- desktop-only plugins are hidden on android; the registry now carries
  a platforms flag
- marketplace points at the sonarium-plugins registry
- theme registry points at sonariumapp/theme-registry
- android conventions pass: system theme mode, touch targets, back
  order, font scale clamp
- retry button on the artist bio header; artist test repointed to the
  sound store

bug fixes:

- sonarium labels restored in the android manifest and strings after a
  rebase dropped them
- launcher icons regenerated after a rebase dropped them
- local stream url matching is exact, not substring; closes the github
  codeql alert js/incomplete-url-substring-sanitization
- prettier import order in the playlists test (ci lint)

known issues:

- youtube resolution can fail and recover mid-track
- some desktop-era tests still need care; beta is about the device
  experience

thanks:

- thanks to the upstream contributors and to everyone who
  tested on device.

## [Unreleased]

(nothing yet)

## [1.0.0-beta.1] - 2026-12-02

first beta. the rebrand release.

### Added
- sonarium identity: new name, own logo, package com.sonarium.app
- playback moved to media3/exoplayer in a native
  mediasessionservice: lock screen, notification, bluetooth and
  headphone controls come from the system, audio focus is handled
  properly, playback survives the app going to background
- two distributions: foss (no self-update code at all) and github
  (verified updater planned)
- docs: wiki, security model, upstream sync policy
- beta release channel on github releases

### Changed
- peer sync is off by default and needs a 16+ char pairing token;
  it binds only while enabled, is rate limited and compares
  tokens in constant time
- sonarium jam (lan remote control) got rate limits and body size caps
- downloads and file writes are scoped to app data only
- csp tightened; ws and remote frames removed
- search to album flow no longer dead ends: falls back to
  streaming search, retry buttons everywhere
- queue errors show the real reason instead of a generic badge
- themes, plugins, jam, logs and store fully sonarium-branded
  in all locales

### Fixed
- local file playback, artwork and metadata extraction
- stream recovery for expired/403 urls, with retry and honest
  error states
- mobile ui scaling, artist header layout, download retries
- media3 1.8 api migration in the playback service

### Removed
- in-app apk installer removed entirely (foss direction)
- telemetry remnants, mpd and discord on android, onnx runtime
- fake bank modal, vinyl mode, desktop leftovers in the bundle

[Unreleased]: https://github.com/sonariumapp/sonarium/compare/v1.0.9...HEAD
[1.0.0-beta.10]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.10
[1.0.0-beta.9]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.9
[1.0.0-beta.8.2]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.8.2
[1.0.0-beta.8.1]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.8.1
[1.0.0-beta.8]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.8
[1.0.0-beta.7]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.7
[1.0.0-beta.6]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.6
[1.0.0-beta.5]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.5
[1.0.0-beta.4]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.4
[1.0.0-beta.3]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.3
[1.0.0-beta.2]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.2
[1.0.0-beta.1]: https://github.com/sonariumapp/sonarium/releases/tag/v1.0.0-beta.1
