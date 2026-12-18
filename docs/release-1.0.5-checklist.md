# release 1.0.5 checklist

**status: released on GitHub as `v1.0.5` on 2026-12-16 (18:45:47 UTC).**
Release commit/tag target: `5130e5fff` (`v1.0.5`); `master` is fast-forwarded
to the 1.0.5 tree. The published 1.0.4 assets remain untouched.

Released version: `1.0.5`, Android `versionCode 1000050` (previous shipped
`1.0.4` was `1000040` in `packages/player/src-tauri/tauri.conf.json`).

**tag collision resolved:** the stale local tag `v1.0.5` at `ae16ae2d4` was
deleted, and `v1.0.5` was recreated on the release commit and pushed only to
`github`. Local stale tags `v1.0.6` through `v1.0.9` still exist locally and
must not be pushed. The release build succeeded on workflow attempt 2 (run
`49870685176`); attempt 1 hit a transient Maven Central 429.

## version and changelog

- [x] `packages/player/src-tauri/tauri.conf.json` `version` is `1.0.5` and
      `bundle.android.versionCode` is `1000050`.
- [x] `packages/player/package.json` `version` is `1.0.5`.
- [x] tracked `packages/player/src-tauri/gen/android/app/tauri.properties` has
      `versionName=1.0.5` and `versionCode=1000050`.
- [x] `CHANGELOG.md` and `packages/player/sonarium-changelog.json` both cover
      1.0.5 and pass `pnpm lint:changelog` (`18 releases, 223 entries,
      latest 1.0.5` at audit time).
- [x] `docs/wiki/` and `README.md` screenshots/text match the final tree.
- [x] Release workflow rejects tag/version mismatch, checks package version,
      tauri.properties versionName/versionCode, APK package name, versionName,
      versionCode and both ABIs before upload.
- [x] App build floor is `minSdk 27` (Android 8.1), `targetSdk 36`,
      `compileSdk 36` in `app/build.gradle.kts`. Note `bundle.android` in
      `tauri.conf.json` does not set `minSdkVersion`, so the generated config
      default remains 24 while the Gradle build enforces 27.

## pre-tag gates

- [x] Final release commit on `dev` was reviewed, clean and pushed before
      tagging; the tag points at `5130e5fff` and the later docs-only commits
      are on top of it.
- [x] Release tag points at the reviewed `dev` release commit (`5130e5fff`)
      and passed the workflow tag/version check; `master` was fast-forwarded
      to the 1.0.5 tree after publication.
- [x] Stale local `v1.0.5` tag at `ae16ae2d4` removed; `refs/tags/v1.0.5`
      was absent on github before pushing the new tag.
- [x] `git rev-parse v1.0.5^{}` and `git merge-base --is-ancestor v1.0.5 dev`
      confirm the tag commit before and after tagging.
- [x] Signing secrets verified (names): `ANDROID_KEYSTORE_BASE64`,
      `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`,
      `ANDROID_KEY_ALIAS`, `GITCAFE_TOKEN`. `SITE_DISPATCH_TOKEN` optional.
- [x] `release-android.yml` ran from the tag: signing, APK version/ABI
      checks, checksum, manifest, attestation, GitHub draft/publish and GitCafe
      draft upload passed on attempt 2. (Dispatch dry-run was skipped; the tag
      run itself succeeded before publication.)
- [x] No published 1.0.4 asset was replaced.
- [x] Release body is the condensed `CHANGELOG.md` 1.0.5 section; draft notes
      are in `docs/release-1.0.5-notes.md`.
- [x] Did not use `pnpm release:prepare` or `generate-release`.
- [x] Release published once; GitCafe draft release created by the tag build
      (`release_01ma02sdv1e04t111vgekpt6zr`) and published via manual
      `publish-gitcafe.yml` dispatch (run `49877427829`, tag `v1.0.5`).

## quality gates

Checked on the release tree on 2026-12-16:

- [x] JS suite: `pnpm turbo test --force` passed; `pnpm type-check`, `pnpm lint`
      and `pnpm lint:changelog` passed on the final tree. CI lint/test jobs
      passed on the release commit `5130e5fff`.
- [x] Kotlin unit tests passed locally:
      `packages/player/src-tauri/gen/android/gradlew :app:testUniversalGithubDebugUnitTest --rerun-tasks --offline`
      (`BUILD SUCCESSFUL`, including `MonochromeChallengeTest`). CI Android
      debug job now runs the same test task.
- [x] YAML parse passed for every workflow and `.github/actions/setup-js/action.yml`;
      `/tmp/opencode/actionlint` passed for `.github/workflows/*.yml`; workflow
      action pins are full commit SHAs resolving to the commented versions;
      `dtolnay/rust-toolchain` pin matches the current `stable` branch commit.
- [x] Rust: CI `rust` job passed on `5130e5fff` (local Nix host lacks
      pango/cairo pkg-config dev libraries, so CI was the Rust gate).
- [x] Android debug build CI job passed on `5130e5fff` (including the new
      Kotlin unit-test step). Existing 1.0.5 debug APKs were used for device
      testing; the playback/service fixes were unit-tested after device runs.
- [x] Release build succeeded: signed with the Sonarium release key
      (certificate SHA-256 `c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6`),
      both ABIs present, checksum matches `sonarium-1.0.5.apk.sha256`, manifest
      matches tag/commit/versionCode/size/sha256, and `gh attestation verify`
      passed (exit 0).
- [x] `docs/reproducible-builds.md` matches the tagged tree (minSdk 27, Tauri
      CLI 2.13.0).

## device torture gates

Run the Sonarium scripts (`docs/device-testing.md`) on every available test
phone with media volume kept low (0–1/15):

```sh
/tmp/opencode/venv-android/bin/python3 scripts/sonarium-light.py
/tmp/opencode/venv-android/bin/python3 scripts/sonarium-heavy.py
```

Evidence reports from 2026-12-16:
`/tmp/opencode/sonarium-scripts/3b9e5721.json` (Nord) and
`/tmp/opencode/sonarium-scripts/RFGL718660Y.json` (S26).

- [x] OnePlus Nord N10 5G (Android 17): light **35/35**, heavy **72/0**
      (1 skipped: secure PIN keyguard screen-off) at 1.0.5 debug; backup
      restore via Preferences UI, wrong-passphrase rejection, force-stop
      position resume, notification and token auth probe passed.
- [x] Samsung S26 (Android 17): latest debug APK installed; light **35/35**,
      heavy **72/0** (1 skipped: screen-off opt-in), volume 0/15; backup
      restore, wrong-passphrase rejection, force-stop resume, notifications and
      token auth probe passed.
- [x] Tokenized stream proxy checks pass on Nord: missing/wrong token `403`,
      valid token route `404`/`400`; streaming playback through the proxy and
      local-file playback from `downloads/sonarium-torture.wav` verified
      (native Media3 PLAYING, audio started, position advancing). Both heavy
      reports also pass the repeated token auth probe.
- [x] Backup restore through real Preferences UI stops old native playback,
      reloads cleanly, and pause/resume still work (both heavy reports pass
      `backup restore stops old native playback`, `app reloads cleanly after
      restore`, `pause works after restore`, `resume works after restore`).
- [x] Force-stop/restart restores position for the same item only (both heavy
      reports show `before_pos_ms`/`resumed_pos_ms` and matching titles:
      Nord `Mata Api`, S26 `Meshuggah`; title comparison is in the report
      detail, the assertion itself is position-based).
- [x] Notification MediaStyle and media-key/background/app-switch checks pass
      on both debug builds (heavy reports: `notification uses MediaStyle`,
      media-key pause/resume same-track, HOME and Settings app-switch position
      advance).
- [ ] Bluetooth/call matrix recorded separately (LDAC/AVRCP already verified
      on S26 earlier; Nord earbud pairing and call matrix remain pending).
- [ ] Android 8.1/9 (`minSdk 27`) emulator/device pass or release copy keeps
      the compatibility claim explicitly static-only/pending.
- [ ] Android 15–17 UI checks beyond the tested Android 17 phones: insets,
      predictive back, foldable/large screen, notification permission denied,
      OEM battery savers. Nord/S26 light+heavy cover the core playback/UI
      paths, not this full matrix.

## screenshots

- [x] Captured fresh 1.0.5 premium set on Nord using Tool - Fear Inoculum
      (now playing, lyrics, queue, stream picker/wrong-version, album, DSP/EQ,
      Hide Slop settings, backup panel); resized copies in
      `assets/screenshots/` and README updated; originals in
      `_internal/screenshots-review/v1.0.5-premium/`.
      `album.png`, `backup.png`, `dsp.png`, `lyrics.png`, `now-playing.png`,
      `queue.png`, `settings.png`, `stream-picker.png` are refreshed;
      `downloads.png`, `home.png`, `playlist.png`, `lossless.png`, `plugins.png`
      are earlier captures. Decide whether to refresh them before release.

## known limits to keep out of release claims

- Android output remains non-exclusive/Android-mixer; no bit-perfect claim.
- UAPP-style exclusive USB audio is a separate future transport.
- Plugin phase 1 still evaluates in-realm and therefore CSP keeps
  `unsafe-eval`/`wasm-unsafe-eval` until the phase 2 worker host lands.
- MicroG signature spoofing is an external platform dependency; not shipped
  by Sonarium.
- No in-app updater or app-store distribution.
- GitCafe mirrors only the APK; checksum and manifest are GitHub-only until the
  upload script accepts extra assets.
- F-Droid: a 1.0.5 recipe exists in
  `fdroid/metadata/com.sonarium.app.yml` (pinned to the peeled `v1.0.5` tag
  commit, `versionCode 1000050`, `foss` flavor), but nothing has been submitted
  or built, and 1.0.6 remains untagged with no recipe entry. F-Droid is a
  separate signing lineage and is not part of the GitHub/GitCafe tag workflow.
- GitHub release `v1.0.5` is published (APK, `.apk.sha256`, manifest and
  provenance). GitCafe release `v1.0.5` is published with the APK asset.
