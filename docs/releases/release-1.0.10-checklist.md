# release 1.0.10 checklist

**status: work in progress, not tagged and not released.** Current published
release is 1.0.9 (released and re-released 2026-12-31; published assets are
immutable). This checklist records what is done in the tree and what is still
pending before a `v1.0.10` tag.

## version and changelog

- [x] `packages/player/src-tauri/tauri.conf.json` `version` is `1.0.10` and
      `bundle.android.versionCode` is `1000100`.
- [x] `packages/player/package.json` `version` is `1.0.10`.
- [x] `packages/player/src-tauri/gen/android/app/tauri.properties` has
      `versionName=1.0.10` and `versionCode=1000100`.
- [x] `CHANGELOG.md` and `packages/player/sonarium-changelog.json` contain
      1.0.10 entries.
- [x] `docs/releases/release-1.0.10-notes.md` and this checklist added.
- [x] `fastlane/metadata/android/en-US/changelogs/1000100.txt` added (WIP copy).
- [ ] F-Droid 1.0.10 recipe entry not updated (metadata updated to 1.0.9;
      separate signing lineage; no F-Droid build published).
- [ ] website `sonarium-site` not refreshed for 1.0.10.

## verification gates (pending)

Some local gates have passed on the working tree; release gates remain pending.

- [x] `node scripts/check-changelog.mjs` passes on the current dev tree.
- [ ] local full lint/type-check/tests pass on the final release tree (focused checks and lint passed on current tree).
- [ ] Rust tests pass on the final release tree.
- [x] Kotlin JVM unit tests pass on the current tree (`:app:testUniversalGithubDebugUnitTest`).
- [x] Android debug build compiled on the current tree (not installed on a device yet).
- [ ] device route audit, provider/plugin audit, light suite and heavy suite
      recorded on the release tree (use `scripts/sonarium-light.py` and
      `scripts/sonarium-heavy.py`; see [device-testing.md](../device-testing.md)).
- [ ] release-build performance/PSS measured on Nord and S26 (debug numbers
      only so far).

## feature verification (pending)

- [ ] MIUI 14 / Android 13 hardware pass on Redmi Note 10S (`MIUI Global
      14.0.11`, Android 13) following the steps in [miui14.md](../miui14.md):
      notification permission row and settings flow, local audio scan
      permission flow, autostart/battery settings shortcuts and fallback,
      background/screen-off playback, strict offline Xiaomi guide. No hardware
      run has been recorded; implementation note only reports code review,
      vitest helpers and JVM unit tests.
- [ ] non-Xiaomi Android 13+ notification and local-audio permission checks.
- [ ] library preservation on device:
  - [ ] legacy favorites, playlist and queue formats migrate without loss
  - [ ] missing/empty/corrupt live favorites or library data auto-restores from
        the newest valid local snapshot; good live data and first installs are
        left alone
  - [ ] `Restore last snapshot` works and refreshes the snapshot afterward
  - [ ] portable export/import round-trips data, drops secret-shaped setting
        keys, and leaves audio files and plugin code out
  - [ ] encrypted SNRB1 backup create/restore still works with its passphrase
  - [ ] wrong passphrase / corrupt / oversized / traversal archives are
        rejected before live files change

## hardware-only items still open

- [ ] Bluetooth/call matrix: A2DP/LDAC/AVRCP/LE/hearing aid/car head unit,
      incoming/outgoing calls, focus duck/pause/resume, noisy route,
      disconnect/reconnect, earbud interference confirmation
- [ ] Android Auto / car head unit hardware pass
- [ ] PonyDroidOS R / Kyocera KYF42 hardware pass (keypad, outer screen,
      Discord/Discord-free, audio focus, low-RAM behavior; no device in lab)
- [ ] S26 (`RFGL718660Y`) device pass
- [ ] Android 8.1/9 hardware/emulator pass and broader Android 15-17 UI/a11y
- [ ] USB DAC exclusive/bit-perfect/DSD hardware pass
- [ ] low-end/older phone hardware checks (armv7, 1-2 GB devices, Android
      8.1/9 WebView 61/66)

## open non-hardware items

- [ ] phase-3 plugin view isolation follow-up: raw/MCP views render in a
      sandboxed opaque-origin iframe (CSP + Navigation/Playback postMessage
      API); worker-hosted component `Views.register` is still blocked and both
      view iframe and logic worker share the WebView process (containment, not
      process isolation). no device WebView run recorded yet.
- [x] full state restore across process death (current item/queue/order/
      position/repeat/shuffle/paused + legacy migration)
- [x] strict-offline provider/recovery/direct native+HLS/download/proxy coverage
      (raw page-realm fetch remains documented limitation)

## release steps (pending)

- [ ] final release commit reviewed and pushed on `dev`.
- [ ] annotated tag `v1.0.10` created and pushed to GitHub and GitCafe.
- [ ] tag workflow `release-android.yml` succeeds for build-android,
      verify-release, publish GitCafe/GitHub, HoloMarket, Komi Store refresh
      and website refresh.
- [ ] published `sonarium-1.0.10.apk` verified: checksum, `release-manifest.json`
      (tag/commit/version/ABIs/signer), `check-apk.mjs`, signer certificate,
      provenance attestation, universal `arm64-v8a` + `armeabi-v7a`.
- [ ] `scripts/apk-budget.json` appended with published 1.0.10 size and sha256.
- [ ] website refreshed to 1.0.10.
- [ ] publish notes and asset hashes recorded in this checklist and release
      notes.

Published 1.0.9 remains the current release until these steps complete. Do not
replace or modify a published 1.0.9 asset; that requires an explicit maintainer
instruction and a new published sha-256.
