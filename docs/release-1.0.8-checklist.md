# release 1.0.8 checklist

**status: release prep in progress. Not tagged, not published. 1.0.7 remains
the latest published release.**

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
- [ ] `fdroid/metadata/com.sonarium.app.yml` 1.0.8 build entry (add after the
      peeled `v1.0.8` commit exists; F-Droid stays a separate signing lineage).
- [ ] website `releases.json` and `download/index.html` update after the signed
      release asset exists; they intentionally remain on published 1.0.7.
- [ ] append the published 1.0.8 APK size and sha256 to
      `scripts/apk-budget.json` after publication.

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
- [ ] final commit CI green on `dev` before tagging (latest pushed app commit
      `c005831a5`: CodeQL success; CI was still running at prep time).
- [ ] tag workflow `release-android.yml` on `v1.0.8` passes signing,
      checksum/manifest, provenance and verification jobs.

## release steps remaining after approval

1. Review and push the final release-prep commit on `dev`; confirm CI green.
2. Create annotated tag `v1.0.8` on the reviewed `dev` commit (never reuse or
   replace an older tag). Do not modify `v1.0.7` or its assets.
3. Push the tag to GitHub (and GitCafe as configured) to run the release
   workflow; confirm GitHub release published, verify-release passed, GitCafe
   published, and external store hooks reported their expected results.
4. Verify published assets with `gh attestation verify`, `apksigner`, `aapt2`,
   `sha256sum -c`, and `check-apk`; add the published size/sha to
   `scripts/apk-budget.json`.
5. Update `fdroid/metadata/com.sonarium.app.yml` with the peeled tag commit
   if F-Droid is in scope (separate signing lineage).
6. Refresh the website (`sonarium-site` workflow or `node
   scripts/update-content.mjs`) so `releases.json`, `download/index.html` and
   the changelog show the published 1.0.8 APK as latest/unreleased tag cleared.
7. Record final evidence in `_internal/` and notify maintainer.

## deferred to 1.0.9

- full plugin worker sandbox against prototype-chain and dynamic-import
  escapes
- broader host capability enforcement and legacy empty-permission behavior
- strict-offline coverage for raw WebView requests and direct HLS URLs
- remaining `commands.rs` hardening (zip entry limits, symlink-safe recursive
  copy, download size cap)
- translation backfills for 89 missing keys across older locales
