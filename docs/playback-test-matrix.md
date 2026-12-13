# playback test matrix

coverage for playback reliability on android. this is a coverage map, not a pass
report: no full physical-device pass was run while writing it. one cold-start
measurement on a Samsung S26 is recorded below. automated tests run in
vitest + jsdom on the webview/js layer, not on a phone.

- date: 2026-12-13 (1.0.3 evidence added; original map 2026-12-04)
- base commit: 1.0.3 tag `ee5d9522`, original map `4b3d208a`
- package: `@nuclearplayer/player`

## legend

| mark  | meaning                                                                 |
| ----- | ----------------------------------------------------------------------- |
| `A`   | automated by a vitest test in this repo (js/webview layer only)          |
| `A/M` | js logic is automated, but the device/audio-route result still needs a manual pass |
| `M`   | manual on the target device/route; no automated coverage                 |
| `N`   | not covered; no repeatable automated or manual procedure yet             |
| `N/A` | scenario does not apply to that target/route                             |
| `A / N` | split cell: the first half of the scenario is automated, the second half is not covered |

`A` never means "verified on that device". `M` and `A/M` are work for the
maintainer to run by hand.

## 1.0.3 device evidence (2026-12-12/13)

target: OnePlus Nord N10 5G, Android 17 / API 37.

- install: debug and signed release apks install over each other and launch.
- native engine: direct monochrome flac, five-minute screen-off/background
  soak with no stalls; SoundCloud HLS play and next transitions; tap-to-play
  and next-to-play verified after the final startup fix.
- matching: ten favourite-list bands resolved to the correct title/artist,
  direct urls, flac.
- not covered: bluetooth headset/car, USB DAC, low-end android, android 8.1/9
  hardware (none attached), and a 30-minute uninterrupted release soak.
- monochrome's provider timed out/rate-limited after the long matching run;
  the final transition evidence used SoundCloud.

the 1.0.4 worktree adds a 10-second stall watchdog, parallel metadata/flac
header fetch, and a strict-offline guard for direct native urls. those need
the next phone pass.

## device matrix

| target                         | cold start | process death | screen off 30 min | bluetooth route change | headphone unplug | flaky network | 403 / expired URL | next track / gapless | repeat / shuffle | long queue | offline-only |
| ------------------------------ | ---------- | ------------- | ----------------- | ---------------------- | ---------------- | ------------- | ----------------- | -------------------- | ---------------- | ---------- | ------------ |
| OnePlus Nord N10 5G (current)  | `A/M`      | `A/M`         | `M`               | `M`                    | `M`              | `A/M`         | `A/M`             | `A` / `N`            | `A`              | `A/M`      | `A/M`        |
| low-end Android 10/11          | `M`        | `M`           | `M`               | `M`                    | `M`              | `A/M`         | `A/M`             | `A` / `N`            | `A`              | `M`        | `A/M`        |
| USB DAC                        | `M`        | `M`           | `M`               | `N/A`                  | `M` (detach)     | `A/M`         | `A/M`             | `A` / `N`            | `A`              | `A/M`      | `A/M`        |
| Bluetooth A2DP                 | `M`        | `M`           | `M`               | `M`                    | `M` (disconnect) | `A/M`         | `A/M`             | `A` / `N`            | `A`              | `A/M`      | `A/M`        |
| wired headset                  | `M`        | `M`           | `M`               | `N/A`                  | `M`              | `A/M`         | `A/M`             | `A` / `N`            | `A`              | `A/M`      | `A/M`        |

## measured device data

only the cell below was measured on a physical device. everything else in this
matrix is automated at the js layer or still manual.

| device | scenario | result | environment |
| --- | --- | --- | --- |
| Samsung S26 | fresh install, cold start | 446 ms | Android 17 / SDK 37, WebView 158.0.8127.92, 120 Hz panel with a 120 Hz layer request |

the media session now mirrors the webview snapshot instead of running its own
player. this data point covers launch and queue restore only: the service starts
when the snapshot says playing, so a cold start that restores paused is not a
transport test. screen off, bluetooth, headset, noisy route and process-death
cells remain manual.

## scenario evidence and intended outcomes

| scenario                | coverage | exact automated evidence | manual check and intended outcome |
| ----------------------- | -------- | ------------------------ | --------------------------------- |
| cold start              | `A/M`    | `packages/player/src/stores/queue/queueStore.test.ts` → `initializeQueueStore restores state from storage` and `restores items, currentIndex, and shuffle playOrder after a simulated process restart` | force-stop and relaunch while a queue exists. measured once on a Samsung S26: fresh install, 446 ms, Android 17 / SDK 37, WebView 158.0.8127.92, 120 Hz panel with a 120 Hz layer request (see measured device data). intended: queue, current item and shuffle order come back; playback stays stopped until the user presses play |
| process death           | `A/M`    | same `loadFromDisk` test above (fresh store state, then `loadFromDisk`) | enable "don't keep activities" or background the app and run `adb shell am kill com.sonarium.app`, then reopen. intended: queue is restored from `queue.json`, no autoplay, no stale "playing" state |
| screen off 30 min       | `M`      | none | play, lock the screen, leave it 30 minutes. intended: audio keeps going (or pauses only where the OS demands it), the media notification stays usable and no second audio stream starts. doze/audio-focus behavior is device-specific |
| bluetooth route change  | `M`      | none | connect/disconnect A2DP during playback and switch output mid-track. intended: audio moves to the new route without resetting the queue or double-playing; a short gap is acceptable. route rows marked `N/A` do not apply |
| headphone unplug        | `M`      | none | pull the wired headset (or detach USB / drop bluetooth) during playback. intended: playback pauses via the audio-becoming-noisy path, app does not crash, resume works. native audio-focus handling is not covered by vitest |
| flaky network           | `A/M`    | `packages/player/src/integration-tests/stream-resolution.test.tsx` → `falls back to next candidate when first one fails`, `stops soundStore cleanly when all candidates fail`; `packages/player/src/services/streamingHost.test.ts` → `retries on failure and returns failed candidate after max retries` | throttle/drop the network while a track is resolving. intended: candidate fallback or a clean error state; a later retry succeeds without restarting the app. real network transitions are manual |
| 403 / expired URL       | `A/M`    | `packages/player/src/integration-tests/stream-resolution.test.tsx` → `skips a stale cached candidate and plays the fresh candidate`, `performs a fresh search when the most recent candidate is past the expiry window`; `packages/player/src/services/streamingHost.test.ts` → `re-resolves expired stream`, `flags googlevideo URLs whose expire= query param is past or within 60s`; `packages/player/src/services/playback/playbackManager.test.ts` → `removes failed head candidate and stops dead src when fallback candidates exist` | play a track whose cached URL is past `expire=` or the expiry window. intended: the stale candidate is skipped, fresh candidates are fetched, playback recovers; if all fail the item shows an error instead of retrying the dead URL forever |
| next track / gapless    | `A` / `N` | next track: `packages/player/src/integration-tests/Sound.test.tsx` → `advances to next track when repeat is off`, `stays on last track when repeat is off and last track ends`, `wraps to first track when repeat is all and last track ends`; `packages/player/src/services/playback/playbackManager.test.ts` → `advances only once when finishTrack is fired twice back-to-back` | let a track end. intended: advance exactly once; at the end stay put unless repeat is `all`. gapless playback has no automated test and no established manual procedure in this matrix, so it is `N` |
| repeat / shuffle        | `A`      | `packages/player/src/stores/queue/queueStore.test.ts` → navigation `goToNext`/`goToPrevious` repeat cases; `packages/player/src/stores/queue/queueStore.shuffleMode.test.ts`; `packages/player/src/integration-tests/Sound.test.tsx` repeat-mode cases | toggle repeat off/one/all and shuffle in the UI. intended: store order and playback agree; shuffle keeps the current item at the front when enabled |
| long queue              | `A/M`    | `packages/player/src/stores/queue/queueStore.test.ts` → `keeps currentIndex and playOrder consistent across 1000 operations` | load a 1000+ track queue and add/remove/skip for a few minutes. intended: index and shuffle order stay valid, no blank current item, no memory crash. low-end performance cell stays `M` |
| offline-only            | `A/M`    | `packages/player/src/integration-tests/stream-resolution.test.tsx` → `does not re-resolve or double-start a downloaded track with streamId metadata`, `does not re-resolve an already-playing legacy offline track when streamCandidates are backfilled` | download tracks, enable airplane mode, restart and play. intended: local loopback file plays without a provider search; queue restore still works offline |

## commands

from the repo root:

```sh
pnpm --filter @nuclearplayer/player exec vitest --run \
  src/stores/queue/queueStore.test.ts \
  src/stores/queue/queueStore.shuffleMode.test.ts \
  src/integration-tests/stream-resolution.test.tsx \
  src/integration-tests/Sound.test.tsx \
  src/services/playback/playbackManager.test.ts \
  src/services/streamingHost.test.ts
```

full player suite:

```sh
pnpm --filter @nuclearplayer/player test
```

type-check:

```sh
pnpm --filter @nuclearplayer/player type-check
```

this environment did not have `pnpm` directly on `PATH`; the same commands were
run through corepack, and the local binaries give the same result:

```sh
corepack pnpm --filter @nuclearplayer/player exec vitest --run <files>
corepack pnpm --filter @nuclearplayer/player type-check

cd packages/player
./node_modules/.bin/vitest --run <files>
./node_modules/.bin/tsc --noEmit
```

## known gaps

- no native android instrumentation tests: process death, audio focus, route
  changes and doze are manual only
- no gapless test at all
- real flaky-network behavior is only approximated by provider mocks
- the 1000-operation test proves store invariants, not device memory or UI
  smoothness on a low-end phone
