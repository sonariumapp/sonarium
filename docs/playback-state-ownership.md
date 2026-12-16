# playback state ownership

Sonarium has several moving parts that can describe playback. This file is the
contract for which one is authoritative and which ones are derived.

| state | authority | notes |
| --- | --- | --- |
| actual playback | native Media3/ExoPlayer on Android; HTML audio on the fallback path | only this layer confirms that audio is actually running |
| audio focus | Android `AudioManager` through `SonariumMediaService` | transient gain/loss and permanent loss drive pause/resume policy |
| queue and order | `useQueueStore` | items, current index, shuffle order and play-next tail |
| current selection | `useQueueStore`, reconciled with native `track-changed` events | native auto-advance is mapped back by media id/relative index |
| stream resolution | `streamResolution` and candidate state in the queue item | UI shows resolving/error; it does not invent a playable URL |
| transport UI | derived from `useSoundStore` plus native state events | the icon must not report “playing” after a native pause |

## rules

1. **Native confirms transport.** `NativeSound` emits `playing` only from a
   native state event or `playbackIsPlaying()`. A click may request play and
   show a spinner/loading state, but it must not override a native pause. If
   the native service cannot start (for example a denied background
   foreground-service start) it emits a paused `background-start` state; an
   unconfirmed play request reverts the derived UI to paused after four
   seconds without sending a pause command back to native. On the Kotlin side
   `SonariumMediaService.isPlayingNow()` reads ExoPlayer's transport state
   only; the JS-pushed MediaSession mirror is never treated as confirmation.
   Native `apply()` likewise ignores a JS `isPlaying` claim in native mode and
   keeps transport state/position owned by ExoPlayer, including on queue-only
   service starts that arrive before metadata.
2. **Focus is not a user pause.** A pause with `reason=focus` is ignored by the
   WebView so the delayed focus request can resume playback. Native keeps the
   desired-play state while focus is held elsewhere.
3. **The queue owns selection.** The native queue is a window derived from the
   JS queue. A native `track-changed` event is reconciled into the queue; JS
   does not rebuild a new window from the previous source URL.
4. **Resolution is atomic.** Rapid skips update selection immediately, but the
   provider resolution is coalesced. The previous source remains audible until
   the selected item has a playable source; failure stops cleanly and leaves an
   honest error state.
5. **Buffering is not pause.** ExoPlayer `playWhenReady=true` with a buffering
   state stays “playing” in the session/UI. Only an actual pause or focus loss
   changes the transport state.
6. **Teardown clears intent.** `stop`, queue clear, service destruction and
   task removal clear desired-play/focus state so a later system callback
   cannot resurrect a stopped session.
7. **Persisted progress is item-scoped and restores paused.** Position and
   duration are written for the mounted source's queue item id, flushed on
   pause/seek/background, and restored only when that same item is current
   after a restart. Pressing play resumes at the saved seek; a restored seek
   never transfers to a later skip, and a successful backup restore disables
   the pagehide checkpoint before reloading over restored files.
8. **A live native session wins over disk.** If the native service is still
   alive when the WebView/activity is recreated, the JS boot path reads the
   native snapshot (item id, resolved URL, transport state and live position)
   and adopts that session for the matching queue item instead of rebuilding a
   stale paused source from disk. The snapshot is read only from volatile
   state maintained on the main thread; ExoPlayer is never queried from the
   JavaScript bridge thread.

## transition sketch

```
user tap / media key
        |
        v
queue selection + soundStore intent
        |
        v
streamResolution -> audio source -> native ExoPlayer
        |                                  |
        |                                  v
        |                         native state event
        |                                  |
        +---------- reconcile <------------+
                         |
                         v
                 transport UI (derived)
```

## code anchors

- native service: `SonariumMediaService.kt` (`startPlaybackWithFocus`,
  `pausePlaybackByUser`, `handleAudioFocusChange`, `onIsPlayingChanged`)
- WebView bridge: `NativeSound.tsx`, `nativeQueue.ts`, `androidMediaBridge.ts`
- resolution/queue: `useStreamResolution.ts`, `streamResolution.ts`,
  `stores/queue/**`
- focus and state tests: `NativeSound.test.tsx`,
  `integration-tests/stream-resolution.test.tsx`,
  `integration-tests/listening-history.test.tsx`

The rule of thumb: if a state is visible in the transport UI, it must be
reconciled from native or explicitly marked as a pending request. Do not add a
second source of truth for “is playing”.
