# media3 as the audio owner

the 1.0.0 audio gate. today the webview owns audible playback and an
native ExoPlayer path runs behind `core.playback.nativeAudio` (opt-in,
on by choice). this note is the migration plan and its acceptance gates.

## phases

### 0. single item (done, experimental)

- ExoPlayer in `SonariumMediaService`, one resolved url per track
- play/pause/seek/volume/stop routed from the webview
- ready/position/ended/error events back to the webview
- the media session mirrors the native player; notification, lock screen and
  bluetooth controls keep working
- 5-band eq, bass boost and loudness attach to the ExoPlayer audio session

### 1. native queue and gapless

- the webview resolves the current track plus a lookahead window and sends
  `playbackSetQueue(items, startIndex)`
- ExoPlayer owns the queue, automatic advance and gapless for consecutive
  formats it can join
- native emits `track-changed` so the js queue index follows without resolving
  the same url twice
- next/previous keep going through the js queue when shuffle or repeat differs
  from the native list

gates: gapless fixture on mp3 and flac, no double resolve, no index drift after
next/prev/shuffle/repeat, process death restores paused.

### 2. native dsp parity

- limiter and replaygain move to the native chain
- crossfade is either native or removed, decided with measurements
- eq settings stay identical between engines

gates: bypass, preset, band edits, limiter on/off, no clipping, no crackle,
before/after memory and cpu numbers.

### 3. default engine

- remove the webview audio element from the audible path
- keep the setting only as an escape hatch for one release
- delete the web audio dsp graph after the native chain is verified

gates: full playback matrix, 30-minute screen-off soak, bluetooth, usb dac,
headset buttons, audio focus loss/gain.

### 4. output quality

- report the actual output sample rate and channel count in diagnostics
- request/negotiate rates where android allows it; document the limits
- usb dac detection and fallback on disconnect

## rules

- one owner at a time. never both engines audible.
- no engine flip on a release candidate without the full gate.
- keep the js queue as the source of truth until phase 2 proves native advance
  is stable.
