# release 1.0.5 checklist

**status: preparation only — the Android 1.0.5 release has not been built from
a tag or published on either forge.**

`master` remains 1.0.4 (`54e039470`) and the published 1.0.4 assets must stay
untouched. `dev` head during this audit is `5e500093d`; release-engineering
and doc follow-ups still need to be committed before tagging.

Planned version: `1.0.5`, Android `versionCode 1000050` (previous shipped
`1.0.4` was `1000040` in `packages/player/src-tauri/tauri.conf.json`).

**tag collision:** a local tag `v1.0.5` already exists at `ae16ae2d4`, an old
pre-split commit (`productName: Nuclear`, `com.nuclearplayer`). Local stale
tags `v1.0.6` through `v1.0.9` exist as well. Neither `origin` (GitCafe) nor
`github` has a `v1.0.5` tag. Remove or rename the stale local tag before
tagging and never push it; verify with `git ls-remote --tags origin` and
`git ls-remote --tags github` before release.

## version and changelog

- [x] `packages/player/src-tauri/tauri.conf.json` `version` is `1.0.5` and
      `bundle.android.versionCode` is `1000050`.
- [x] `packages/player/package.json` `version` is `1.0.5`.
- [x] tracked `packages/player/src-tauri/gen/android/app/tauri.properties` has
      `versionName=1.0.5` and `versionCode=1000050`.
- [x] `CHANGELOG.md` and `packages/player/sonarium-changelog.json` both cover
      1.0.5 and pass `pnpm lint:changelog` (`18 releases, 223 entries,
      latest 1.0.5` at audit time).
- [ ] `docs/wiki/` and `README.md` screenshots/text match the final tree.
      (`docs/wiki` and `README.md` are owned by separate doc edits; recheck on
      the final release commit.)
- [x] Release workflow rejects tag/version mismatch, checks package version,
      tauri.properties versionName/versionCode, APK package name, versionName,
      versionCode and both ABIs before upload.
- [x] App build floor is `minSdk 27` (Android 8.1), `targetSdk 36`,
      `compileSdk 36` in `app/build.gradle.kts`. Note `bundle.android` in
      `tauri.conf.json` does not set `minSdkVersion`, so the generated config
      default remains 24 while the Gradle build enforces 27.

## pre-tag gates

- [ ] Final release commit on `dev` is reviewed, clean and pushed. Current
      working tree has the release-engineering/doc edits plus other pending
      doc/changelog edits; do not tag until all are committed and
      `git status --short` is empty.
- [ ] Decide where the release tag points. Do **not** tag `master` while it
      still carries 1.0.4 config. Either merge the reviewed `dev` commit into
      `master` first or tag the reviewed `dev` commit directly; the release
      workflow checks `v${tauri.conf.json.version}` against the tag.
- [ ] Remove/rename stale local `v1.0.5` tag at `ae16ae2d4`; confirm no
      `refs/tags/v1.0.5` exists on `origin` or `github` before creating the
      release tag.
- [ ] `git rev-parse v1.0.5^{}` and `git merge-base --is-ancestor v1.0.5 dev`
      (or `master`) confirm the tag commit before and after tagging.
- [ ] Verify signing secrets exist (names only): `ANDROID_KEYSTORE_BASE64`,
      `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`,
      `ANDROID_KEY_ALIAS` (or confirm the `sonarium` fallback matches the
      keystore), `GITCAFE_TOKEN`. `SITE_DISPATCH_TOKEN` is optional.
- [ ] Dry-run `release-android.yml` with `workflow_dispatch` on `dev` (or the
      final commit) and confirm signing, APK version/ABI checks, checksum,
      manifest, attestation and artifact upload pass before creating the tag.
      A dispatch has `tag: null` in the manifest and does not publish.
- [ ] No published 1.0.4 asset is replaced (published releases are immutable;
      this is the first release after the no-replacement rule was recorded).
- [ ] Release notes mention the honest limits below, and the draft in
      `docs/release-1.0.5-notes.md` matches the `CHANGELOG.md` 1.0.5 section
      that the workflow extracts.
- [ ] Do not use `pnpm release:prepare` (it tags `player@<version>`, does not
      trigger the release workflow, and does not bump `bundle.android.versionCode`)
      or `generate-release` (its defaults still point at the old
      `nuclear-music-player.keystore` / `nuclear` alias) for the Android release.
- [ ] Never re-run the tag workflow after publishing; it would attempt to
      touch existing release assets. GitCafe release stays a draft until the
      GitHub release is published; `publish-gitcafe.yml` then publishes it.

## quality gates

Checked on `dev` at `5e500093d` plus the release-engineering/doc edits on
2026-12-16 (rerun on the final tag commit):

- [x] JS suite: `pnpm test` passed (134 player test files, 1272 tests passed,
      1 todo), `pnpm type-check` passed, `pnpm lint` passed,
      `pnpm lint:changelog` passed.
- [x] Kotlin unit tests passed locally:
      `packages/player/src-tauri/gen/android/gradlew :app:testUniversalGithubDebugUnitTest --rerun-tasks --offline`
      (`BUILD SUCCESSFUL`, including `MonochromeChallengeTest`). CI Android
      debug job now runs the same test task.
- [x] YAML parse passed for every workflow and `.github/actions/setup-js/action.yml`;
      `/tmp/opencode/actionlint` passed for `.github/workflows/*.yml`; workflow
      action pins are full commit SHAs resolving to the commented versions;
      `dtolnay/rust-toolchain` pin matches the current `stable` branch commit.
- [ ] Rust: `cargo test --manifest-path packages/player/src-tauri/Cargo.toml --lib`
      was not run in this local audit (Nix host lacks pango/cairo pkg-config
      dev libraries). CI `rust` job installs them; confirm the CI run on the
      final commit.
- [ ] Android debug build on the final commit / CI Android debug build job
      passes (including the new Kotlin test step). Existing 1.0.5 debug APKs
      were used for device testing.
- [ ] Release build (when explicitly approved) is signed with the Sonarium
      release key, checksum/manifest match, and provenance attestation
      verifies with `gh attestation verify --signer-workflow
      .github/workflows/release-android.yml`. `verify-release.yml` now also
      checks manifest signer digest, versionCode, size, commit, manifest APK
      filename and actual APK native ABIs.
- [ ] `docs/reproducible-builds.md` matches the tagged tree (minSdk 27, Tauri
      CLI 2.13.0 updated in this audit).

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
- F-Droid metadata still lists only 1.0.0 (placeholder audit commit); no 1.0.5
  F-Droid entry or build exists. F-Droid is a separate signing lineage and is
  not part of the GitHub/GitCafe tag workflow.
- 1.0.5 has not been tagged or released; no signed 1.0.5 release build or
  tag-workflow run has been verified yet.
