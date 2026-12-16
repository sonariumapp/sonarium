# playback

how a track goes from a search result to sound on android.

## stream resolution

when a queue item needs to play:

1. if the track was downloaded already, it plays from the local stream
   server over loopback. no network involved
2. local file, blob and data urls play directly
3. otherwise the active streaming provider plugin is asked for
   candidates for the track
4. candidates are tried in order. one that fails to resolve is dropped
   and the next is tried. if the active source has nothing playable
   (region block, licensing gap, removed upload), the other installed
   streaming sources are asked before the item errors out
5. only one resolution runs at a time. picking a new track aborts the
   old resolution and cleans up the abandoned item's state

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
one in-place recovery attempt before the item is re-resolved.

## loopback proxy

downloaded tracks and provider streams for the webview engine are served
from a local http proxy on 127.0.0.1. its `/stream/`, `/local/` and `/media/`
routes require the per-launch token query parameter returned by the
`stream_server_token` command. release builds block cleartext http for every
host except 127.0.0.1 and localhost, exactly for this. nothing else is allowed
cleartext.

from 1.0.3 the native engine streams monochrome directly from the provider
(https, no CORS) instead of through the proxy; that removed the extra hop
behind the flac stutter and the long start delay. strict offline mode
disables the direct native provider path so streams go back through the
proxy's checks; hls urls still play directly in the webview and are not
covered by the proxy gate yet.

## where audio actually runs

on android the native media3/exoplayer path is the default:
`core.playback.nativeAudio` is on by default. the service owns audible
playback through exoplayer: a native queue window (current plus up to two
resolved upcoming tracks) for gapless advance, native audio focus and
transport. the webview keeps the queue and the ui. preamp, speed/pitch, eq,
bass, loudness, replaygain and limiter are applied natively; dsp bypass
neutralises the native chain. output is non-exclusive android audio and the
webview dsp stays bypassed on this path.

with `core.playback.nativeAudio` off (or on non-android builds) audio
plays in the webview. the ui renders one hidden html5 audio element and
streams into it: hls sources through hls.js and media source extensions,
proxied streams through the app's own fmp4 media source pipeline, local
files directly. the android media service owns the media session:
notification, lock screen, widget, transport actions and the
audio-becoming-noisy pause, mirrored from the webview state, and the
webview dsp is active.

1.0.5 native engine behaviour:

- 15 second minimum / 50 second maximum buffer, 1.5 second start threshold,
  4 second rebuffer threshold, 6 mb target buffer, network wake mode for
  screen-off playback
- a stalled buffer (10 seconds without new buffered data) reports `stalled`
  and the item is re-resolved with a fresh url
- audio focus pauses for other apps, including ads and videos, and resumes
  after they finish; media keys and lock screen state stay in sync
- bluetooth/cast route changes no longer pause through the
  `ACTION_AUDIO_BECOMING_NOISY` broadcast; a move back to a local speaker or
  a usb disconnect pauses cleanly and releases focus
- eq/bass/loudness effects are created only when active and rebuilt after an
  audio-session change
- next/previous keep the current track audible until the next source resolves

upcoming tracks are prefetched (two by 1.0.5) so next, auto-advance and the
native lookahead window can start without waiting for a provider round trip.
downloads resolve from disk first and prefetch skips them.

## lossless

the built-in monochrome provider streams lossless flac, reported up to
24-bit / 96 khz. the stream picker shows the bit depth and sample rate
reported by the monochrome picker response when available (there is no
separate flac header probe in 1.0.5). matching weighs duration and version
tags so a remix/live cut is not chosen over the real track, duplicate
recordings are collapsed, and track pages returned instead of audio are
rejected by url. a failed lossless candidate falls through the other
installed streaming providers.

## yt-dlp

on desktop, provider plugins can resolve through the yt-dlp host the app
exposes. the binary is not shipped inside the app; on first need it is
downloaded from the yt-dlp nightly releases into the app's private data
dir and verified against yt-dlp's published checksums and signing key
before use.

android does not download or update yt-dlp: the built-in youtube resolver
uses native innertube/newpipe inside the app and `ytdlp_ensure_installed`
returns early. this is why the app still needs internet for streaming and
first-run plugin seeding, and works fine over a vpn or proxy.
