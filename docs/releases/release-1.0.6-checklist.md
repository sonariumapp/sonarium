# release 1.0.6 checklist (tagged on dev 2026-12-21)

**status: 1.0.6 is released** (annotated tag `v1.0.6`, cut 2026-12-21 on
GitHub and GitCafe; peeled commit
`8cf77e4b6e1f6e31b3a70e296adda1cb542ea09c`, tag object
`de1ebd42dea57c6b8eb885b8339a882e2fdad965`). GitHub release `v1.0.6` was
published 2026-12-21T12:08:21Z with `sonarium-1.0.6.apk` (95,814,066 bytes,
sha256 `4ef96ef5e64983768d2bf8b81a77d3eb4d4cb6805a93caa4a90fa1d1f5923aba`).
Workflow run 50794719986 completed with `build-android`, `verify-release`,
`publish-gitcafe` and `refresh-komi-store` successful; `publish-holomarket`
failed with HTTP 500 (`Publish failed`) after publication. 1.0.5 remains the
previous release (GitHub and GitCafe, 2026-12-16). use the 1.0.5 checklist as
the historical release record.

## release prep completed 2026-12-21

- [x] `packages/player/src-tauri/tauri.conf.json` `version` is `1.0.6` and
      `bundle.android.versionCode` is `1000060`.
- [x] `packages/player/package.json` `version` is `1.0.6`.
- [x] `packages/player/src-tauri/gen/android/app/tauri.properties` has
      `versionName=1.0.6` and `versionCode=1000060`.
- [x] `CHANGELOG.md` and `packages/player/sonarium-changelog.json` cover 1.0.6;
      `node scripts/check-changelog.mjs` passed (`19 releases, 219 sonarium
      entries, latest 1.0.6`).
- [x] `fastlane/metadata/android/en-US/changelogs/1000060.txt` added.
- [x] `docs/release-1.0.6-notes.md` draft notes added; wiki Home/Roadmap,
      README plugin status, reproducible-builds and fdroiddata notes updated
      for the 1.0.6 tree.

## tests and tag completed 2026-12-21

- [x] JS workspace tests: 254 files / 1850 tests passed, 1 todo, 0 failed;
      type-check 13/13; lint 10/10; frontend build passed.
- [x] Rust `cargo test --lib`: 223 passed.
- [x] Kotlin `:app:testUniversalGithubDebugUnitTest
      :app:testUniversalFossDebugUnitTest`: BUILD SUCCESSFUL (after fixing the
      SonariumMediaService remote-audio helper compilation); test XML reports
      4 classes / 19 tests per flavor, 0 failures, 0 errors, 0 skipped.
- [x] Android debug universal build via
      `tauri android build --apk --debug --target aarch64 armv7` produced
      `gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`.
- [x] annotated `v1.0.6` created and pushed on `dev` commit `8cf77e4b6` after
      deleting the stale local tags (tag object
      `de1ebd42dea57c6b8eb885b8339a882e2fdad965`, peeled commit
      `8cf77e4b6e1f6e31b3a70e296adda1cb542ea09c`).
- [ ] not yet verified: actionlint/shellcheck, device torture and performance
      gates, tag workflow run and release publication.

## release automation changes on `dev`

- `.github/workflows/release-android.yml` calls `verify-release.yml` through
  `workflow_call` after the GitHub release is published, then calls
  `publish-gitcafe.yml` only if verification succeeded and `GITCAFE_TOKEN` was
  configured for the build. these jobs run only for `refs/tags/v*`; manual
  dispatch of `release-android.yml` still builds without uploading or
  publishing.
- this replaces relying on `release: published` events, which GitHub does not
  emit for releases published with `GITHUB_TOKEN`.
- `verify-release.yml` checks out the release tag ref (`inputs.tag`) and uses
  that tag for asset download, provenance source-ref, version and manifest
  checks. manual dispatch takes the same required tag input.
- `publish-gitcafe.yml` requires `GITCAFE_TOKEN` (fails loudly when missing)
  and takes the tag input. `scripts/publish-gitcafe-release.mjs` retries a
  missing GitCafe release 6 times at 10 second intervals, then exits non-zero
  with a clear error instead of silently succeeding. an already-published
  release remains an idempotent success.
- `publish-holomarket` runs after `verify-release` succeeds and downloads the
  verified release APK + checksum from GitHub, then calls
  `scripts/publish-holomarket-release.mjs`. It POSTs the signed APK to
  `https://public.neotica.id/publish` with repository/tag/title/description/
  developer and the `CHANGELOG.md` section, with no secrets. HTTP 202 creates
  an owner moderation draft; HTTP 200 is a no-op (`version_not_newer` or
  `already_pending`); 429/5xx are retried up to 3 attempts and then logged as
  a non-fatal warning so an external HoloMarket outage does not fail an
  already-published release; other statuses fail loudly. it is not tagged or
  linked from the site until a HoloMarket owner approves it.
- `refresh-komi-store` runs after `verify-release` succeeds for `v*` tags in
  the official repository. It POSTs
  `https://api.github-store.org/v1/repo/sonariumapp/sonarium/refresh` with
  `Accept: application/json` and `User-Agent: sonarium-release`, with no
  checkout and no secrets. HTTP 200 is success; HTTP 429 is a non-fatal
  warning because Komi Store's index will pick up the release later; any
  other status fails the job.
- published assets are not replaced: the GitCafe draft upload still uses
  `GITCAFE_REPLACE_RELEASE=0`, verification only reads release assets, and
  tokens are checked for non-empty presence without printing them.

## F-Droid and fastlane

- the recipe now carries a 1.0.6 build entry pinned to peeled `v1.0.6` commit
  `8cf77e4b6e1f6e31b3a70e296adda1cb542ea09c`, versionName `1.0.6`, versionCode
  `1000060`, `foss` flavor, and keeps the 1.0.5 entry pinned to peeled
  `v1.0.5` commit `5130e5fff841e41cc1106f0a000d0a25f00bd3f7`, versionName
  `1.0.5`, versionCode `1000050`. `CurrentVersion` is `1.0.6` /
  `1000060`. the fastlane changelog `1000060.txt` is present.
- nothing has been submitted to F-Droid. no F-Droid build, `fdroid lint` or
  `fdroid readmeta` has been run (fdroidserver is not installed locally).
- `fdroid/fdroiddata-submission.md` embeds the same YAML as
  `fdroid/metadata/com.sonarium.app.yml`. the stale F-Droid 1.0.0-only claim
  in `docs/release-1.0.5-checklist.md` and the full-reproducibility wording in
  `docs/wiki/Installation.md` are updated; `docs/reproducible-builds.md`
  records the 1.0.6 tag pin and the separate-lineage notes.
- `fastlane/metadata/android/en-US/full_description.txt` source URL points at
  the current GitCafe repository (GitHub mirror). changelogs are present for
  every released versionCode through 1.0.6 (`1000060`) from `CHANGELOG.md`.
  real phone screenshots are still missing before any F-Droid submission MR.

## checks performed 2026-12-18

- local workflow/doc validation script over the repo working tree: 76 PASS,
  ALL CHECKS PASSED. covered YAML parse for 8 workflows plus
  `.github/actions/setup-js/action.yml`; reusable workflow wiring, tag checkout
  and role/repo guards; F-Droid recipe values, `v1.0.5^{}` commit match,
  `UpdateCheckData` regex extraction of `1000050`/`1.0.5`, embedded YAML byte
  match; 18 fastlane changelog files; stale-doc checks.
- `js-yaml` 4.3.2 parsed every workflow YAML, the setup-js action and
  `fdroid/metadata/com.sonarium.app.yml`.
- `bash -n` on 40 extracted workflow run blocks: 0 failures. the GitCafe token
  guard snippet was exercised with token present/missing and tag/non-tag runs.
- `node --check scripts/publish-gitcafe-release.mjs`: ok. mocked fetch checks:
  missing token exits 1, 404 retries 6 times then exits 1, draft publish POST
  succeeds, already-published release exits 0.
- not run at that time: actionlint, shellcheck, `fdroid lint`/`readmeta`/`build`,
  F-Droid submission. the first tag workflow run on 2026-12-21 evaluated the
  reusable workflow calls: build, verify, GitCafe publication and Komi Store
  refresh succeeded; HoloMarket submission returned HTTP 500.

## remaining release gates

- [x] bump version/versionCode in `tauri.conf.json`, `package.json`,
      `tauri.properties`, `CHANGELOG.md`, `sonarium-changelog.json` and add the
      fastlane changelog for `1000060`.
- [x] run `pnpm lint:changelog` (`19 releases, 219 entries`) and the final-tree
      checks: JS workspace tests (254 files / 1850 tests, 1 todo, 0 failed),
      type-check 13/13, lint 10/10, frontend build, Rust `cargo test --lib`
      (223 passed), Kotlin debug unit tests for github and foss
      (BUILD SUCCESSFUL), Android debug universal build.
- [ ] run device torture/performance gates and record evidence.
- [x] create and push the annotated `v1.0.6` tag from the reviewed `dev`
      commit; stale local tags were deleted and not reused.
- [x] add the F-Droid 1.0.6 build entry after the peeled tag commit exists.
- [x] publish `v1.0.6` on GitHub and GitCafe and verify the tag commit, signed
      APK, checksum, manifest, ABI set, APK budget and provenance without
      replacing published assets. GitHub assets: `sonarium-1.0.6.apk`,
      `sonarium-1.0.6.apk.sha256`, `release-manifest.json`.
- [x] append the exact 1.0.6 APK size and sha256 to `scripts/apk-budget.json`
      after publish.
- [ ] HoloMarket moderation submission (`publish-holomarket` failed HTTP 500
      after publication; retry the submission later).
- [ ] F-Droid submission, `fdroid lint`/`readmeta`/build and install test.
