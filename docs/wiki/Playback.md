# playback

how a track goes from a search result to sound on android.

## stream resolution

when a queue item needs to play:

1. if the track was downloaded already, it plays from the local stream
   server over loopback or the local file. no network involved
2. local file, blob and data urls play directly
3. otherwise the active streaming provider plugin is asked for
   candidates for the track
4. candidates are tried in order. one that fails to resolve is dropped
   and the next is tried. if the active source has nothing playable
   (region block, licensing gap, removed upload), the other installed
   streaming sources are asked before the item errors out
5. only one resolution runs at a time. picking a new track or pausing
   cancels the in-flight resolution and cleans up the abandoned item's state

active provider candidate lookups time out after 15 seconds and fall back to
other installed streaming providers. a stream recovery keeps the current item
and pending re-invalidations instead of dropping them, and clears stale source
state on failure.

## expiry

stream urls from youtube and friends are temporary. two checks decide
if a candidate is stale:

- if the url has an `expire` parameter, it is expired once now passes
  that timestamp minus a 60 second margin
- otherwise, resolution time plus the stream expiry setting, default
  30 minutes

expired candidates are re-resolved instead of replayed.

## recovery

if playback dies with something like a 403, a media element error or a
fatal hls error, the queue item is re-resolved with fresh candidates.
the stale candidate list is thrown away entirely so recovery does not
keep hitting the same dead url. hls streams that fail to decode get
one in-place recovery attempt before the item is re-resolved. native HTTP
403 errors trigger provider recovery instead of repeated source errors, and
cleared sources or stop clear native PLAYING/mirror state, foreground
notification and wake lock.

## loopback proxy

downloaded tracks and provider streams for the webview engine are served
from a local http proxy on 127.0.0.1. its `/stream/`, `/local/` and `/media/`
routes require the per-launch token query parameter returned by the
`stream_server_token` command. release builds block cleartext http for every
host except 127.0.0.1 and localhost, exactly for this. nothing else is allowed
cleartext. the proxy validates chunked Range responses and bounds upstream
reads while keeping the per-launch token boundary.

from 1.0.3 the native engine streams monochrome directly from the provider
(https, no CORS) instead of through the proxy; that removed the extra hop
behind the flac stutter and the long start delay. strict offline mode
disables the direct native provider path so streams go back through the
proxy's checks; raw webview fetch paths and direct/hls urls still play
directly in the webview and are not covered by the proxy gate yet.

## where audio actually runs

on android the native media3/exoplayer path is the default and built in:
`core.playback.nativeAudio` defaults on, is hidden, and has no user-facing
playback toggle. the service owns audible playback through exoplayer: a
native queue window (current plus up to two resolved upcoming tracks) for
gapless advance, native audio focus and transport. the webview keeps the
queue and the ui. preamp, speed/pitch, eq, bass, loudness, replaygain and
limiter are applied natively; dsp bypass neutralises the native chain. output
is non-exclusive android audio mixed by default, with opt-in exclusive USB
output on Android 14+ documented in [bit-perfect-usb.md](../bit-perfect-usb.md),
and the webview dsp stays bypassed on the native path.

if native playback is unavailable or the hidden setting is off, audio plays
in the webview. the ui renders one hidden html5 audio element and streams into
it: hls sources through hls.js and media source extensions, proxied streams
through the app's own fmp4 media source pipeline, local files directly. the
android media service owns the media session: notification, lock screen,
widget, transport actions and the audio-becoming-noisy pause, mirrored from
the webview state, and the webview dsp is active.

native engine behavior:

- 15 second minimum / 50 second maximum buffer, 1.5 second start threshold,
  4 second rebuffer threshold and network wake mode for screen-off playback
- a stalled buffer reports `stalled` and the item is re-resolved with a fresh
  url; a buffer that keeps moving is not treated as stalled
- audio focus pauses for calls, videos and other apps, including transient and
  can-duck loss. call/SCO-aware resume polling waits out calls, backs off on
  refused requests, ignores stale focus callbacks and does not steal focus
  back after permanent loss. the foreground notification stays alive while
  paused for focus so long calls keep resume state
- Bluetooth and route handling uses a shared route policy for A2DP, SCO, LE
  Audio, hearing aids, HDMI, USB and wired devices. noisy-route broadcasts
  keep playing on remote routes while pausing for local speakers and
  unplugged wired headphones
- system audio effects are disabled on remote routes (Bluetooth/LE/HDMI) to
  avoid earbud interference; neutral DSP never creates or rebinds effects,
  and route changes release stale effects
- media keys, lock screen and notification controls stay in sync on all start
  paths; next/previous keep the current track audible until the next source
  resolves; duplicate state/track events are deduped and repeat-one/repeat-all
  restart reliably
- upcoming tracks are prefetched (current plus two resolved lookahead items)
  so next, auto-advance and the native window can start without waiting for a
  provider round trip. downloads resolve from disk first and prefetch skips
  them; prefetch is skipped on power-save, data-saver or very slow connections
- native auto-advance updates metadata and artwork, pending seeks apply after
  startup, and unsupported native URLs are rejected instead of queued
- Bluetooth/LDAC diagnostics report the routed AudioTrack device, Bluetooth
  profile and device-supported sample rates such as 96 kHz, while Android
  keeps ownership of LDAC/codec negotiation and the non-exclusive mixer path

android auto and car:

`SonariumMediaService` exposes a `MediaLibraryService` session with a
`Sonarium` root and a `Queue` folder. Android Auto and car head units can
browse and search the current queue snapshot by title, artist or album and
control transport. selecting an item dispatches back to the WebView queue so
Sonarium resolves the highest-quality stream and keeps queue ownership;
resolved native URLs are used only as a fallback. metadata, artwork fallback
and queue state come from the same session. hardware head-unit verification is
still pending.

notification permission on Android 13+ (1.0.10 WIP) is requested from the UI
when missing instead of at activity start. a denied notification permission
does not stop playback, but it can hide notification controls; the Downloads
drawer shows the permission state and opens app notification settings.

low-end and older phones:

automatic device-tier detection treats low-RAM devices, 32-bit/armv7 devices,
old Android/WebView versions and devices with four or fewer cores and 4 GB or
less RAM as low-end. the tier caps artwork targets (300 px covers, 128 px
thumbnails), widget artwork (192 px), the low-RAM cache budget (32 MiB) and
plugin concurrency (1), and auto-enables performance mode once so reduced
work, fewer animations/blur and smaller dashboard work apply. the user can
turn performance mode off afterwards. low-end PonyDroidOS / KYF42 devices also
get the compact 320dp layout and keypad profile.

## lossless

the built-in monochrome provider streams lossless flac, reported up to
24-bit / 96 khz. the stream picker shows the bit depth and sample rate
reported by the monochrome picker response when available (there is no
separate flac header probe). matching weighs duration and version
tags so a remix/live cut is not chosen over the real track, duplicate
recordings are collapsed, and track pages returned instead of audio are
rejected by url. a failed lossless candidate falls through the other
installed streaming providers, except a cancelled or timed-out Cloudflare
playback check or a failed Monochrome lookup, which stay on monochrome instead
of switching to youtube. Monochrome does not silently switch to YouTube on a
Cloudflare challenge, slow search, lookup timeout or cancelled playback check,
and the challenge origin matches the Turnstile parent allowlist while staying
isolated from the app origin.

## youtube resolution

sonarium does not download, install or update a yt-dlp binary. The Kotlin
NewPipe plugin is the primary YouTube path, with an in-process innertube and
piped fallback inside the Rust host when the plugin cannot handle a video (live
streams, age restrictions, extractor regressions). This is why the app still
needs internet for streaming and first-run plugin seeding, and works fine over
a vpn or proxy.
