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
   and the next is tried. all fail means the item errors out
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

downloaded tracks and some provider streams are served from a local
http proxy on 127.0.0.1. release builds block cleartext http for every
host except 127.0.0.1 and localhost, exactly for this. nothing else is
allowed cleartext.

## where audio actually runs

audio plays in the webview by default. the ui renders one hidden html5
audio element and streams into it: hls sources through hls.js and media
source extensions, proxied streams through the app's own fmp4 media
source pipeline, local files directly. the android media service owns
the media session: notification, lock screen, widget, transport actions
and the audio-becoming-noisy pause, mirrored from the webview state.

with the `core.playback.nativeAudio` setting on, the service owns audible
playback through media3 exoplayer: a native queue window for gapless
advance, native audio focus and transport. the webview keeps the queue
and the ui, and the webview dsp is bypassed.

## lossless

the built-in monochrome provider streams flac, including 24-bit / 96 khz
masters. before playback, sonarium reads the flac streaminfo header and
shows the real bit depth and sample rate in the stream picker. a failed
lossless candidate falls through the other installed streaming providers.

## yt-dlp

provider plugins can resolve through the yt-dlp host the app exposes.
the binary is not shipped inside the apk. on first need it is
downloaded from the yt-dlp nightly releases into the app's private
data dir and verified against yt-dlp's published checksums and signing
key before use. it re-checks on later launches and updates when
needed.

this is why the app needs internet even for things you might expect to
be local, and why it works fine over a vpn or proxy.
