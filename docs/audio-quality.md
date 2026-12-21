# audio quality

## 1.0.5 update (native DSP)

On Android, Media3/ExoPlayer is now the default audible engine. The native
service applies the 5-band EQ (mapped onto the device Equalizer bands), bass
boost, loudness, preamp, playback speed/pitch, ReplayGain and limiter without
routing the stream through the WebView. The DSP bypass setting now neutralises
the native effects too, not just the Web Audio graph.

USB DACs are detected and their route/sample rate is reported. An opt-in
exclusive USB path can pin Media3's native AudioTrack to a USB DAC and request
Android 14 `AudioMixerAttributes` `BIT_PERFECT` at the decoded sample rate when
the DAC advertises a matching format; otherwise it falls back to Android's
non-exclusive system mixer. DSD/DoP is not implemented and no DAC hardware
verification has been run. See `bit-perfect-usb.md` for the exact boundary.

The older sections below describe the WebView-era details and remain useful for
the fallback path; where they say WebView is the default, the 1.0.5 native
engine is now the default.

what sonarium can actually deliver today, where the ceiling is, and the
experiments that decide the 1.0.0 audio work. this is a working note, not a
claim of measurements that have not been made.

## current path

two engines, one media session:

```
webview:  source -> <audio>/mse -> chromium decoder -> android mixer -> output
native:   source -> media3 exoplayer -> android mixer -> output
```

- the webview owns audible playback by default; the media3 service owns the
  system session, notification, lock screen and widget either way.
- the native media3/exoplayer engine behind `playback.nativeAudio` can own the
  audible stream instead. it gives gapless advance, native audio focus and
  transport without the webview dsp.
- android mixes webview and native output at the system rate (usually 48 kHz).
  a 44.1 kHz source is resampled before it reaches the DAC.
- eq, replaygain, limiter and bass run in web audio (32-bit float), so the dsp
  is real, but it happens before android's mixer and only on the default path.
- bluetooth adds its own codec (SBC/AAC/aptX/LDAC negotiated by Android);
  usb dacs are detected and reported with an opt-in Android 14+ exclusive path.
- sonarium reports the active Bluetooth route, profile and device-supported
  sample rates (up to 96 kHz for LDAC-capable headsets), but Android keeps the
  codec/mixer path: Bluetooth is never bit-perfect and LDAC mode is not forced.
- result: the default path is not bit-perfect (Android mixer) and has no hi-res
  guarantee; the opt-in Android 14+ exclusive USB path asks the system for
  bit-perfect mixer attributes when the DAC supports the decoded format, and
  falls back to the mixer otherwise. DSD/DSF/DFF is not supported.

## sources and their ceiling

measured from the provider code in this tree and the curated plugins.

| source | codec / bitrate | lossless | notes |
| --- | --- | --- | --- |
| monochrome | flac 16/24-bit, up to 96 khz | yes | native provider; depth and rate read from the flac streaminfo header |
| local files | flac, wav, alac, mp3, aac, ogg | yes for flac/wav/alac | best path today; replaygain tags read at import |
| subsonic / navidrome | whatever the server serves, often flac | yes | depends on the server; plugin exists |
| archive.org | flac or the uploaded format | yes when flac | community plugin; flac preferred |
| youtube | opus ~160 kbps, aac fallback | no | android newpipe path prefers opus |
| soundcloud | aac 128/256 kbps | no | source quality varies per upload |
| bandcamp | mp3 128 / v0 | no | streaming is lossy; purchases can include flac |
| deezer (curated plugin) | metadata only | n/a | no stream provider in the curated plugin |
| khinsider | mp3/flac downloads | sometimes | download path, not a live stream |

the honest summary: the only lossless playback today is local files, a
subsonic/navidrome server, or a downloaded lossless file. every streaming
plugin is lossy, the default webview path caps the output rate, and the native
path has no sample-rate negotiation yet.

## experiments to run on the phone

same track, four ways, with wired headphones:

1. local flac from the device
2. the same track from youtube
3. the same track from soundcloud
4. the same track through the subsonic plugin, if a server is available

record for each: source codec and bitrate (stream picker now shows it), output
sample rate and channel count (`adb shell dumpsys media.audio_flinger` while
playing), bluetooth codec if wireless, and a listening note (cymbals, busy
passages, clipping). repeat one track on bluetooth to separate source quality
from codec loss. the beta.10 phone run is still in progress; these numbers are
pending.

## candidate improvements

ordered by impact and risk.

1. **media3 as the audio owner.** an experimental ExoPlayer path now exists
   behind `core.playback.nativeAudio` (off by default). it removes the webview
   decode step and now mirrors the 5-band eq, bass boost and loudness onto the
   native audio session. limiter, replaygain and crossfade are still webview
   only. making it the
   default is the 1.0.0 workstream.
2. **sample-rate handling.** negotiate the device rate where android allows it;
   document where it does not. no exclusive mode on stock android.
3. **format choice on youtube.** opus ~160 kbps usually beats aac 128 kbps.
   the current ranking prefers `mp4a` before bitrate. test opus/webm on the
   webview and on bluetooth before changing it; keep the dolby/surround filter.
4. **lossless streaming source.** a first-party subsonic/navidrome path is the
   realistic lossless option for people with a library. qobuz/tidal need
   accounts and are out of scope.
5. **quality labels.** the stream picker now shows codec, bitrate and quality
   when the provider supplies them. unresolved candidates show provider and
   duration only.
6. **dsp order.** if media3 owns playback, eq/limiter move to a native chain or
   stay in a web audio graph fed by a native tap; decide before 1.0.0.

## rules

- do not claim hi-res, bit-perfect or "studio quality".
- do not add a source that requires an account without a clear, optional setup.
- measure before and after; keep the numbers with the workstream.
