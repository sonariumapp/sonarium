# release 1.0.8 checklist

**status: released on GitHub and GitCafe as `v1.0.8` on 2026-12-26
(13:12:34 UTC GitHub; GitCafe publication job succeeded).** Annotated tag
`v1.0.8` object `088dca496a19b9be10ca94e0acf847e1b2385030`, peeled commit
`5283ac6ebea6b1f90b68c40435b65b7fe35b6fde`. Previous 1.0.7 release assets were
not modified.

## version and changelog

- [x] `packages/player/src-tauri/tauri.conf.json` `version` is `1.0.8` and
      `bundle.android.versionCode` is `1000080`.
- [x] `packages/player/package.json` `version` is `1.0.8`.
- [x] `packages/player/src-tauri/gen/android/app/tauri.properties` has
      `versionName=1.0.8` and `versionCode=1000080`.
- [x] `CHANGELOG.md` and `packages/player/sonarium-changelog.json` cover 1.0.8;
      `node scripts/check-changelog.mjs` passed (`21 releases, 243 sonarium
      entries, latest 1.0.8`).
- [x] `docs/release-1.0.8-notes.md` added.
- [x] `fastlane/metadata/android/en-US/changelogs/1000080.txt` added (also
      filled in `1000070.txt` for the previous release).
- [ ] F-Droid 1.0.8 recipe entry not updated in this release pass; F-Droid is a
      separate signing lineage and remains out of scope per maintainer note.
- [x] website refreshed to 1.0.8 in `sonarium-site` commit `a75ffd3`:
      `releases.json`, `download/index.html` and `changelog/index.html` now
      point at `sonarium-1.0.8.apk` and mark 1.0.8 as latest.
- [x] appended the published 1.0.8 APK size and sha256 to
      `scripts/apk-budget.json`.

## verification gates

- [x] On-device route audit on debug build: 11/11 passed.
- [x] On-device provider/plugin audit on debug build: 12/12 passed across
      Spotify, SoundCloud, Apple Music Artwork, Internet Archive, Monochrome,
      YouTube, Deezer dashboard and plugin UI.
- [x] Local signed release candidate built with the release key:
      `packages/player/src-tauri/gen/android/app/build/outputs/apk/universalGithub/release/Sonarium-1.0.8-universalGithub-release.apk`
      - size: 96,046,424 bytes (91.60 MiB)
      - sha256: `6fa30f2d07164bbc78ff6defa70ec95cad402537a02b64f327f08d04e9682689`
      - signer SHA-256:
        `c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6`
      - package `com.sonarium.app`, versionName `1.0.8`, versionCode `1000080`
      - ABIs `arm64-v8a`, `armeabi-v7a`
      - `node scripts/check-apk.mjs`: 11/11 checks passed, +0.22 MiB vs 1.0.6
- [x] final pre-tag test fix `5283ac6eb` pushed; `LogViewer` and `FilterChips`
      snapshot tests passed; tag workflow succeeded.
- [x] tag workflow `release-android.yml` run `51951182955` passed
      build-android, verify-release, publish-gitcafe, publish-holomarket,
      refresh-komi-store and website refresh.
- [x] published assets verified: `sonarium-1.0.8.apk` 95,958,338 bytes
      (91.51 MiB), SHA-256
      `2b1d67127f2b49b8094f8a091340a0f2b21fdc04e393ec7add009d69c9a4daee`,
      `release-manifest.json` matches tag/commit/version/ABIs/signer, checksum
      `sha256sum -c` passed, `apksigner` certificate
      `c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6`,
      `aapt2` versionName `1.0.8` / versionCode `1000080`,
      `check-apk.mjs` 11/11 passed (+0.14 MiB vs 1.0.6),
      `gh attestation verify` exit 0.

## release completed 2026-12-26

- [x] final release commit `5283ac6eb` reviewed, clean and pushed on `dev`.
- [x] annotated tag `v1.0.8` created and pushed to GitHub and GitCafe without
      reusing older tags.
- [x] GitHub release `v1.0.8` published with `sonarium-1.0.8.apk`,
      `sonarium-1.0.8.apk.sha256` and `release-manifest.json`; GitCafe release
      published; HoloMarket submission and Komi Store refresh jobs succeeded.
- [x] published assets verified with `gh attestation verify`, `apksigner`,
      `aapt2`, `sha256sum -c`, `check-apk.mjs` and manifest comparison.
- [x] `scripts/apk-budget.json` updated with published size and sha256.
- [x] website `sonarium-site` refreshed via the release workflow (`a75ffd3`);
      download page and releases.json now point at 1.0.8.
- F-Droid recipe update remains deferred; F-Droid uses a separate signing
  lineage and was not part of this release flow.

## deferred to 1.0.9

- full plugin worker sandbox against prototype-chain and dynamic-import
  escapes
- broader host capability enforcement and legacy empty-permission behavior
- strict-offline coverage for raw WebView requests and direct HLS URLs
- remaining `commands.rs` hardening (zip entry limits, symlink-safe recursive
  copy, download size cap)
- translation backfills for 89 missing keys across older locales
