# release 1.0.9 checklist

**status: released on GitHub and GitCafe as `v1.0.9` on 2026-12-31; re-released the same day with the Discord RPC frame fix and placeholder tokens per maintainer instruction (17:06:42 UTC GitHub).** Annotated tag `v1.0.9` object `8476a2db1ab23725545be97ae0658b30406d6d83` on tag commit `45bdd1a683e0776ebe813567fcc4a493dd6d9cc7`. Earlier commits: merge `495a43b8c`, `bfdb09a80`, `43846c15`; post-release docs `46abcd7f`. Previous version release assets were not modified.

## version and changelog

- [x] `packages/player/src-tauri/tauri.conf.json` `version` is `1.0.9` and
      `bundle.android.versionCode` is `1000090`.
- [x] `packages/player/package.json` `version` is `1.0.9`.
- [x] `packages/player/src-tauri/gen/android/app/tauri.properties` has
      `versionName=1.0.9` and `versionCode=1000090`.
- [x] `CHANGELOG.md` and `packages/player/sonarium-changelog.json` cover 1.0.9;
      `node scripts/check-changelog.mjs` passed.
- [x] `docs/release-1.0.9-notes.md` added.
- [x] `fastlane/metadata/android/en-US/changelogs/1000090.txt` added.
- [ ] F-Droid 1.0.9 recipe entry not updated in this release pass (separate
      signing lineage; 1.0.8 metadata updated earlier).

## verification gates

- [x] On-device route audit on debug build: 11/11 passed.
- [x] On-device provider/plugin audit on debug build: 12/12 passed.
- [x] On-device light suite: 35 passed, 0 failed.
- [x] On-device heavy suite: 73 passed, 0 failed, 1 skipped (screen-off PIN
      safety).
- [x] Android debug build compiled and installed on Nord `3b9e5721`.
- [x] Kotlin unit test task `:app:testUniversalGithubDebugUnitTest` passed.
- [x] `node scripts/check-changelog.mjs` passed.
- [x] tag workflow `release-android.yml` run `53003328703`: build-android,
      verify-release, publish-gitcafe, refresh-komi-store succeeded; publish-holomarket
      still in progress at last check.
- [x] published assets verified: `sonarium-1.0.9.apk` 93,343,590 bytes (89.02 MiB),
      SHA-256 `b8cb523a8156b31d9c4ffc0d66b016c3073b5b2649698ba3b6918ac5616461a4`,
      `sha256sum -c` OK, `check-apk.mjs --no-budget` 9/9 passed, manifest matches
      tag/commit/version/ABIs/signer, `release-manifest.json` workflow run URL matches.
- [x] `scripts/apk-budget.json` appended 1.0.9 size/hash.
- [x] website refreshed manually via `node scripts/update-content.mjs` in
      `sonarium-site` (`ae30497`): releases.json, changelog and download point at
      1.0.9; plus Ladybird/Helium compatibility fixes (`3228cc6`) and site guidelines
      (`7e7ee9f`).

## release completed

- [x] final release commit `5e253fa0b` pushed on `dev`, merged to `master`
      (with GitHub dependabot commits merged via `495a43b8c`).
- [x] annotated tag `v1.0.9` created and pushed to GitHub and GitCafe.
- [x] GitHub release `v1.0.9` published with APK, checksum and manifest;
      GitCafe release and Komi refresh succeeded; HoloMarket job still running at last check.
- [x] published assets verified and `scripts/apk-budget.json` appended.
- [x] website `sonarium-site` refreshed to 1.0.9.
- [x] post-release checklist and budget bookkeeping committed to `dev` and `master`.

## re-release 1.0.9

- [x] Discord RPC host no longer waits for a nonexistent SET_ACTIVITY acknowledgement.
- [x] S26 with official Discord 359.24: get_status available/installed and set_activity ok/connected.
- [x] placeholder background/icon separated into theme tokens.
- [x] re-release tag workflow run `53010015351` succeeded for all jobs
      (build-android, verify-release, publish-gitcafe, publish-holomarket,
      refresh-komi-store, website refresh).
- [x] new published `sonarium-1.0.9.apk`: 93,345,126 bytes (89.02 MiB), SHA-256
      `0e162b97d6446bd35679547b2bbfd75211f26232a26d4395a22dbdc1501106f5`,
      manifest commit `45bdd1a68`, `sha256sum -c` OK, `check-apk.mjs --no-budget` 9/9 passed.
- [x] `scripts/apk-budget.json` updated with new 1.0.9 asset; website refreshed.
