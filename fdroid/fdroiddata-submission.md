# fdroiddata submission package - Sonarium (com.sonarium.app)

maintainer-facing. nothing here is submitted yet. this documents the
metadata file to add to gitlab.com/fdroid/fdroiddata, the MR steps, and
the known review risks, so the submission is a copy-paste job.

updated 2026-12-31 on `dev`. **1.0.9 is the current tagged release**
(`versionName 1.0.9`, `versionCode 1000090`, annotated tag `v1.0.9` cut
2026-12-31, tag object `8476a2db1ab23725545be97ae0658b30406d6d83`, peeled
commit `45bdd1a683e0776ebe813567fcc4a493dd6d9cc7`). the tag exists on GitHub
and GitCafe. 1.0.9 was re-released the same day with the Discord RPC
frame-delivery fix and placeholder theme tokens; the earlier 1.0.9 asset
(93,343,590 bytes, sha256
`b8cb523a8156b31d9c4ffc0d66b016c3073b5b2649698ba3b6918ac5616461a4`) was
replaced by explicit maintainer instruction. the current published
GitHub/GitCafe asset `sonarium-1.0.9.apk` is 93,345,126 bytes, sha256
`0e162b97d6446bd35679547b2bbfd75211f26232a26d4395a22dbdc1501106f5`. 1.0.8
(`1000080`, released 2026-12-26), 1.0.7 (`1000070`) and 1.0.6 (`1000060`,
released 2026-12-21) shipped before it; the recipe keeps the 1.0.8, 1.0.6 and
1.0.5 build entries as history, with no separate 1.0.7 entry. 1.0.10 is work
in progress on `dev` and is not tagged; it has no recipe entry. nothing here
is submitted to F-Droid, and F-Droid has not built or shipped Sonarium.

the app will list on f-droid as **Sonarium** (AutoName). a prerelease
suffix in a versionName is shown as part of the version string, nothing
more; 1.0.9 is a stable version. after the initial inclusion, every new tag
(v1.0.10 and up) is picked up by `AutoUpdateMode: Version` +
`UpdateCheckMode: Tags`, and appended as a new build entry by the f-droid
bot, no MR needed.

## 1. metadata file to add

add this exact content as `metadata/com.sonarium.app.yml` in a fork of
gitlab.com/fdroid/fdroiddata (same content as `fdroid/metadata/com.sonarium.app.yml`
in the sonarium repo):

```yaml
Categories:
  - Internet
  - Multimedia
License: AGPL-3.0-only
WebSite: https://sonariumapp.github.io
SourceCode: https://git.cafe/sonariumapp/sonarium
IssueTracker: https://git.cafe/sonariumapp/sonarium/issues
Changelog: https://git.cafe/sonariumapp/sonarium/blob/HEAD/CHANGELOG.md

AutoName: Sonarium
Summary: Sonarium music player, rebuilt for mobile.
Description: |-
    Sonarium is a music player for Android, forked from Nuclear and rebuilt mobile-first.

    * streams from nuclear-related sources (innertube/piped) and plays local files
    * audio playback runs on the native Media3/ExoPlayer engine; the media
      session service provides the notification, lock screen controls,
      bluetooth/headphone buttons and audio focus. the WebView player remains
      the fallback
    * synced lyrics, downloads for offline, playlists, themes
    * no telemetry, no tracking, no ads, no analytics

    the foss build contains no self-updater and installs no executables at runtime.
RepoType: git
Repo: https://git.cafe/sonariumapp/sonarium.git

# Recipe status as of 2026-12-31 (dev tree). Nothing is submitted to fdroiddata,
# and F-Droid has not built or shipped Sonarium.
#
# - Current tagged release: 1.0.9 (v1.0.9 cut 2026-12-31 on GitHub and
#   GitCafe; versionCode 1000090). v1.0.9 is an annotated tag; the commit
#   below is the peeled tag commit (`git rev-parse v1.0.9^{}`), not the tag
#   object. Tag object: 8476a2db1ab23725545be97ae0658b30406d6d83; peeled
#   commit: 45bdd1a683e0776ebe813567fcc4a493dd6d9cc7. The tag exists on both
#   the GitCafe origin and the GitHub mirror. 1.0.9 was re-released the same
#   day with the Discord RPC frame-delivery fix and placeholder theme tokens.
#   The earlier 1.0.9 asset (93,343,590 bytes, sha256
#   b8cb523a8156b31d9c4ffc0d66b016c3073b5b2649698ba3b6918ac5616461a4) was
#   replaced by explicit maintainer instruction; the published GitHub/GitCafe
#   APK is now sonarium-1.0.9.apk (93,345,126 bytes, sha256
#   0e162b97d6446bd35679547b2bbfd75211f26232a26d4395a22dbdc1501106f5).
# - Recipe history: 1.0.8 (v1.0.8 peeled commit
#   5283ac6ebea6b1f90b68c40435b65b7fe35b6fde, tag object
#   088dca496a19b9be10ca94e0acf847e1b2385030, released 2026-12-26,
#   versionCode 1000080, APK 95,958,338 bytes, sha256
#   2b1d67127f2b49b8094f8a091340a0f2b21fdc04e393ec7add009d69c9a4daee),
#   1.0.6 (v1.0.6 peeled commit
#   8cf77e4b6e1f6e31b3a70e296adda1cb542ea09c, tag object
#   de1ebd42dea57c6b8eb885b8339a882e2fdad965, released 2026-12-21) and 1.0.5
#   (peeled commit 5130e5fff841e41cc1106f0a000d0a25f00bd3f7, tag object
#   e90e8becf7df7fa24fc99258ceb8d9541a3920d4, released 2026-12-16) are
#   kept below as build history. 1.0.7 (versionCode 1000070) shipped between
#   1.0.6 and 1.0.8; this draft does not carry a separate 1.0.7 entry.
# - 1.0.10 is work in progress on dev (versionName 1.0.10, versionCode
#   1000100 in tauri.conf.json/tauri.properties) and is not tagged; it has no
#   build entry in this recipe.
# - Do not reuse the stale local tags v1.0.6-v1.0.9 from the old fork history;
#   they were already deleted and the current v1.0.6-v1.0.9 tags are distinct
#   release tags on both remotes. Do not recreate or push the old ones.
# - Signing lineage: the GitHub/GitCafe release APK is built by
#   .github/workflows/release-android.yml with the Sonarium release key
#   (certificate SHA-256
#   c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6)
#   and the github flavor. This recipe builds the foss flavor from source
#   without signing env vars; F-Droid signs the unsigned output with the
#   F-Droid key. The two APKs are a separate install lineage and cannot
#   update each other in place. Do not feed F-Droid builds through the
#   GitHub/GitCafe release key flow.
# - Reproducibility: byte-identical output is not promised or verified; see
#   docs/reproducible-builds.md. The recipe pins the tag commit, lockfiles,
#   node 24, pnpm 12.0.0, tauri-cli 2.13.1 for 1.0.9 and 1.0.8 (2.13.0 for
#   the older entries) and NDK 28.2.13676358. rustup stable and some runner
#   tools are not pinned.
Builds:
  - versionName: 1.0.9
    versionCode: 1000090
    commit: 45bdd1a683e0776ebe813567fcc4a493dd6d9cc7
    subdir: packages/player/src-tauri
    sudo:
      - apt-get update
      - apt-get install -y curl ca-certificates gnupg
      - curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
      - apt-get install -y nodejs
    output: gen/android/app/build/outputs/apk/universalFoss/release/Sonarium-1.0.9-universalFoss-release.apk
    build:
      - export PATH="$HOME/.cargo/bin:$PATH"
      - export ANDROID_HOME=$$SDK$$
      - export ANDROID_SDK_ROOT=$$SDK$$
      - export ANDROID_NDK_HOME=$$NDK$$
      - export NDK_HOME=$$NDK$$
      - cd ../../..
      - corepack pnpm install --frozen-lockfile
      - corepack pnpm --filter @nuclearplayer/player build:frontend
      - cd packages/player/src-tauri
      - rustup target add aarch64-linux-android armv7-linux-androideabi
      - cargo install --locked tauri-cli --version 2.13.1
      - cargo tauri android build --apk --target aarch64 armv7 --flavor foss
    ndk: '28.2.13676358'
  - versionName: 1.0.8
    versionCode: 1000080
    commit: 5283ac6ebea6b1f90b68c40435b65b7fe35b6fde
    subdir: packages/player/src-tauri
    sudo:
      - apt-get update
      - apt-get install -y curl ca-certificates gnupg
      - curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
      - apt-get install -y nodejs
    output: gen/android/app/build/outputs/apk/universalFoss/release/Sonarium-1.0.8-universalFoss-release.apk
    build:
      - export PATH="$HOME/.cargo/bin:$PATH"
      - export ANDROID_HOME=$$SDK$$
      - export ANDROID_SDK_ROOT=$$SDK$$
      - export ANDROID_NDK_HOME=$$NDK$$
      - export NDK_HOME=$$NDK$$
      - cd ../../..
      - corepack pnpm install --frozen-lockfile
      - corepack pnpm --filter @nuclearplayer/player build:frontend
      - cd packages/player/src-tauri
      - rustup target add aarch64-linux-android armv7-linux-androideabi
      - cargo install --locked tauri-cli --version 2.13.1
      - cargo tauri android build --apk --target aarch64 armv7 --flavor foss
    ndk: '28.2.13676358'
  - versionName: 1.0.6
    versionCode: 1000060
    commit: 8cf77e4b6e1f6e31b3a70e296adda1cb542ea09c
    subdir: packages/player/src-tauri
    sudo:
      - apt-get update
      - apt-get install -y curl ca-certificates gnupg
      - curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
      - apt-get install -y nodejs
    output: gen/android/app/build/outputs/apk/universalFoss/release/Sonarium-1.0.6-universalFoss-release.apk
    build:
      - export PATH="$HOME/.cargo/bin:$PATH"
      - export ANDROID_HOME=$$SDK$$
      - export ANDROID_SDK_ROOT=$$SDK$$
      - export ANDROID_NDK_HOME=$$NDK$$
      - export NDK_HOME=$$NDK$$
      - cd ../../..
      - corepack pnpm install --frozen-lockfile
      - corepack pnpm --filter @nuclearplayer/player build:frontend
      - cd packages/player/src-tauri
      - rustup target add aarch64-linux-android armv7-linux-androideabi
      - cargo install --locked tauri-cli --version 2.13.0
      - cargo tauri android build --apk --target aarch64 armv7 --flavor foss
    ndk: '28.2.13676358'
  - versionName: 1.0.5
    versionCode: 1000050
    commit: 5130e5fff841e41cc1106f0a000d0a25f00bd3f7
    subdir: packages/player/src-tauri
    sudo:
      - apt-get update
      - apt-get install -y curl ca-certificates gnupg
      - curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
      - apt-get install -y nodejs
    output: gen/android/app/build/outputs/apk/universalFoss/release/Sonarium-1.0.5-universalFoss-release.apk
    build:
      - export PATH="$HOME/.cargo/bin:$PATH"
      - export ANDROID_HOME=$$SDK$$
      - export ANDROID_SDK_ROOT=$$SDK$$
      - export ANDROID_NDK_HOME=$$NDK$$
      - export NDK_HOME=$$NDK$$
      - cd ../../..
      - corepack pnpm install --frozen-lockfile
      - corepack pnpm --filter @nuclearplayer/player build:frontend
      - cd packages/player/src-tauri
      - rustup target add aarch64-linux-android armv7-linux-androideabi
      - cargo install --locked tauri-cli --version 2.13.0
      - cargo tauri android build --apk --target aarch64 armv7 --flavor foss
    ndk: '28.2.13676358'

AutoUpdateMode: Version
UpdateCheckMode: Tags
UpdateCheckData: packages/player/src-tauri/gen/android/app/tauri.properties|tauri.android.versionCode=(\d+)|.|tauri.android.versionName=([0-9.]+)
CurrentVersion: 1.0.9
CurrentVersionCode: 1000090
```

why the recipe looks the way it does:

- the recipe carries build entries for the current release, 1.0.9, and the
  retained 1.0.8, 1.0.6 and 1.0.5 history. 1.0.7 (`1000070`) shipped between
  1.0.6 and 1.0.8; this draft does not carry a separate 1.0.7 entry. 1.0.10
  is work in progress on `dev` and is not tagged; it has no build entry here.
  the old placeholder 1.0.0 entry and the beta.9 / beta.10 history were
  dropped: they were never submitted or built, the 1.0.0 commit was a
  placeholder audit commit, and the beta.10 entry pinned an annotated tag
  object instead of a commit. a new fdroiddata submission starts at the
  current release.
- `commit` for 1.0.9 is the peeled commit of the annotated `v1.0.9` tag,
  verified with `git rev-parse v1.0.9^{}`:
  `45bdd1a683e0776ebe813567fcc4a493dd6d9cc7`. the annotated tag object is
  `8476a2db1ab23725545be97ae0658b30406d6d83`; the GitCafe origin tag and
  the GitHub tag both resolve to the same commit. fdroiddata rejects
  placeholder pins and prefers the full commit hash over a tag name. 1.0.9
  was re-released the same day with the Discord RPC frame-delivery fix and
  placeholder theme tokens; the earlier 1.0.9 asset (93,343,590 bytes, sha256
  `b8cb523a8156b31d9c4ffc0d66b016c3073b5b2649698ba3b6918ac5616461a4`) was
  replaced by explicit maintainer instruction. the current published
  GitHub/GitCafe asset `sonarium-1.0.9.apk` is 93,345,126 bytes, sha256
  `0e162b97d6446bd35679547b2bbfd75211f26232a26d4395a22dbdc1501106f5`.
- `commit` for 1.0.8 is the peeled commit of the annotated `v1.0.8` tag,
  verified with `git rev-parse v1.0.8^{}`:
  `5283ac6ebea6b1f90b68c40435b65b7fe35b6fde`. the annotated tag object is
  `088dca496a19b9be10ca94e0acf847e1b2385030`; the GitCafe origin tag and
  the GitHub tag both resolve to the same commit.
- `commit` for 1.0.6 is the peeled commit of the annotated `v1.0.6` tag,
  verified with `git rev-parse v1.0.6^{}`:
  `8cf77e4b6e1f6e31b3a70e296adda1cb542ea09c`. the annotated tag object is
  `de1ebd42dea57c6b8eb885b8339a882e2fdad965`; the GitCafe origin tag and
  the GitHub tag both resolve to the same commit. the tag is on both
  remotes. the 1.0.5 entry keeps the peeled `v1.0.5` commit
  `5130e5fff841e41cc1106f0a000d0a25f00bd3f7` (tag object
  `e90e8becf7df7fa24fc99258ceb8d9541a3920d4`).
- `versionCode: 1000090` is read from
  `packages/player/src-tauri/tauri.conf.json` (`bundle.android.versionCode`)
  and `gen/android/app/tauri.properties` at the v1.0.9 tag. the scheme is
  `major * 1000000 + explicit versionCode`, monotonic from the early
  betas (`1000017` beta.9, `1000018` beta.10, `1000019` 1.0.0,
  `1000050` 1.0.5, `1000060` 1.0.6, `1000070` 1.0.7, `1000080` 1.0.8,
  `1000090` 1.0.9; the 1.0.10 work in progress uses `1000100`).
  the next release must pick a code above `1000090`.
- `AutoUpdateMode: Version` + `UpdateCheckMode: Tags` follows the
  fdroiddata rule for tag-driven updates (no pattern is used with `Tags`).
  `UpdateCheckData` reads the tracked `tauri.properties` because
  `build.gradle.kts` derives `versionCode` from that file rather than a
  literal, so the default scanner would not find the version. the
  existing tags are `v1.0.0` through `v1.0.9` on both remotes; `v1.0.10`
  is not tagged. stale local tags from the old fork history (Nov 24-26) were
  deleted; do not recreate the old ones, and do not push them.
- `subdir: packages/player/src-tauri` is the Gradle/Tauri project root,
  and fdroiddata runs build commands there. the first step is therefore
  `cd ../../..` to reach the pnpm workspace root, then
  `cd packages/player/src-tauri` back for the Tauri Android build. the
  old recipe used `cd ../..` from the subdir, which only reached
  `packages/` and would break the later `cd packages/player/src-tauri`.
  `output` is relative to `subdir`.
- node 24 (`.node-version`) + `corepack pnpm` (pnpm `12.0.0` via the
  `packageManager` field) matches CI and the local build. the nodesource
  sudo block matches how other tauri recipes provision node on the
  buildserver.
- tauri-cli `2.13.1` is installed from source with
  `cargo install --locked` for the 1.0.9 and 1.0.8 entries, matching the npm
  `@tauri-apps/cli` version in `pnpm-lock.yaml` at v1.0.9 (and v1.0.8; the
  older 1.0.6 and 1.0.5 entries pin `2.13.0`; tauri crate `2.12.7` and
  tauri-build `2.7.6` in `Cargo.lock`). building the cli from source avoids a
  prebuilt binary fetch.
- `--flavor foss` selects the foss distribution flavor defined in the
  committed `gen/android` gradle project (`buildSrc/RustPlugin.kt`
  defines `foss` / `github` distribution flavors). the foss bridge has no
  APK self-update code and the shared manifest declares no
  `REQUEST_INSTALL_PACKAGES` permission. no signing env vars are set, so
  the Gradle release build is unsigned and F-Droid signs it with the
  F-Droid key. `outputFileName` in `app/build.gradle.kts` renames the
  output to `Sonarium-1.0.9-universalFoss-release.apk` (and
  `Sonarium-1.0.8-universalFoss-release.apk` /
  `Sonarium-1.0.6-universalFoss-release.apk` /
  `Sonarium-1.0.5-universalFoss-release.apk` for the older entries).
- the build is the universal APK with both `arm64-v8a` and `armeabi-v7a`
  (`--target aarch64 armv7`), `minSdk 27`, `targetSdk 36`, `compileSdk 36`.
- `ndk: 28.2.13676358` is the NDK pinned in
  `.github/workflows/release-android.yml`.
- `ANDROID_HOME`/`ANDROID_NDK_HOME`/`NDK_HOME` are exported from the
  fdroiddata `$$SDK$$`/`$$NDK$$` paths, and `$HOME/.cargo/bin` is added to
  `PATH` for the freshly installed cli.
- the recipe builds `foss`, while the GitHub/GitCafe release workflow
  builds the default `github` flavor signed with the Sonarium release key.
  do not mix the two outputs.

## 2. signing lineage and reproducible builds

two separate signing lineages exist and must stay separate:

- **GitHub/GitCafe release APKs**: built by
  `.github/workflows/release-android.yml` from the tagged commit, default
  `github` flavor, signed with the Sonarium release key. the release
  checklist records the signer certificate SHA-256 as
  `c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6`.
  the GitHub release also carries the checksum, manifest and provenance
  attestation; GitCafe mirrors the APK only. the current 1.0.9 asset
  `sonarium-1.0.9.apk` (93,345,126 bytes, sha256
  `0e162b97d6446bd35679547b2bbfd75211f26232a26d4395a22dbdc1501106f5`) was
  built from `45bdd1a68` by the re-release tag workflow run; the earlier
  1.0.9 asset was replaced by explicit maintainer instruction. do not publish
  F-Droid builds from this key flow.
- **F-Droid**: builds the `foss` flavor from source on F-Droid
  infrastructure, starting at the pinned tag commit, with no upstream
  signing secrets, then signs the APK with the F-Droid key. it is a
  separate package signature and install lineage, not an in-place update
  over the GitHub/GitCafe APK. users switching channels must uninstall and
  reinstall; see [docs/reproducible-builds.md](../docs/reproducible-builds.md).

reproducible build requirements and current status:

- reproducible builds are **not** claimed or verified for Sonarium yet.
  `docs/reproducible-builds.md` records the toolchain and the reasons a
  rebuild is not byte-identical (zip timestamps, signing blocks,
  `zipalign` padding, rolling rust `stable`, build-tools/cache and
  absolute paths). the verifiable chain is commit + lockfiles + toolchain
  + versionName + versionCode + ABI set + signer.
- for F-Droid, the verifiable inputs are the peeled tag commit
  (`45bdd1a68` for 1.0.9), full `pnpm-lock.yaml`/`Cargo.lock`/Gradle wrapper,
  pinned node/pnpm/tauri-cli (`2.13.1` for 1.0.9 and 1.0.8), NDK
  `28.2.13676358`, compile/target/min SDK, and the `universalFoss` output
  with `arm64-v8a` + `armeabi-v7a`. rustup `stable` is not pinned in the
  recipe because the release workflow also tracks `stable`; a future
  reproducibility effort should pin rustc and normalize zip timestamps /
  `SOURCE_DATE_EPOCH`.
- F-Droid signs the output with its own key, so the upstream release-key
  certificate digest cannot be reused for F-Droid. `Binaries:` /
  reproducible-build verification is a separate optional effort once
  byte-identical or content-reproducible `foss` builds exist. do not add
  `Binaries:` now.
- no `fdroid lint`, `fdroid readmeta` or `fdroid build` has been run for
  this recipe yet. only the YAML and the pinned SHA/versionCode values
  were checked locally.

## 3. MR steps for the maintainer

needs a gitlab.com account. nothing else.

1. fork gitlab.com/fdroid/fdroiddata (fork button, top right).
2. clone your fork and create a branch named after the app id:

   ```sh
   git clone git@gitlab.com:<your-user>/fdroiddata.git
   cd fdroiddata
   git switch -c com.sonarium.app
   ```

3. copy the yaml from section 1 to `metadata/com.sonarium.app.yml`, commit:

   ```sh
   git add metadata/com.sonarium.app.yml
   git commit -m "New App: com.sonarium.app"
   git push -u origin com.sonarium.app
   ```

4. before the MR: install fdroidserver and run
   `fdroid lint com.sonarium.app` and `fdroid readmeta` against a local
   fdroiddata clone. if you have the buildserver tooling set up, a local
   `fdroid build com.sonarium.app:1000090` is the only real proof the
   recipe works; it is recommended, not yet run.
5. open a merge request from your fork branch to `fdroid/fdroiddata` master.
   title: `New App: com.sonarium.app`.

   suggested MR description:

   > Sonarium is a mobile-first music player for Android, forked from
   > Nuclear (nukeop/nuclear). AGPL-3.0-only, no telemetry, no analytics.
   > audio plays through the native Media3/ExoPlayer engine; the WebView remains the fallback
   > (notification, lock screen, bluetooth/headphone controls).
   >
   > the recipe builds the tauri 2 android app with the foss flavor (no
   > self-updater, no REQUEST_INSTALL_PACKAGES). rust deps come from
   > crates.io, js deps from the npm registry, gradle deps from maven
   > central / google maven / jitpack; the tauri cli is built from source
   > with `cargo install --locked`. no prebuilt binaries are downloaded or
   > linked at build time. the android runtime does not download a yt-dlp
   > binary; it uses the Kotlin NewPipeExtractor bridge.
   >
   > the android gradle project under `packages/player/src-tauri/gen/android`
   > is committed in full (including tauri.properties and the generated
   > kotlin glue), so the checkout is gradle-buildable without
   > `tauri android init`.
   >
   > current version 1.0.9 (versionCode 1000090, annotated tag v1.0.9,
   > tag object 8476a2db1ab23725545be97ae0658b30406d6d83, peeled commit
   > 45bdd1a683e0776ebe813567fcc4a493dd6d9cc7; re-released with Discord RPC
   > and placeholder fixes, current asset sha256
   > 0e162b97d6446bd35679547b2bbfd75211f26232a26d4395a22dbdc1501106f5);
   > the recipe also keeps the 1.0.8 entry (versionCode 1000080, commit
   > 5283ac6ebea6b1f90b68c40435b65b7fe35b6fde), the 1.0.6 entry (versionCode
   > 1000060, commit 8cf77e4b6e1f6e31b3a70e296adda1cb542ea09c) and the 1.0.5
   > entry (versionCode 1000050, commit
   > 5130e5fff841e41cc1106f0a000d0a25f00bd3f7). 1.0.7 has no separate entry;
   > 1.0.10 is work in progress and not tagged. future tags are picked up
   > automatically via AutoUpdateMode: Version with UpdateCheckMode: Tags and
   > UpdateCheckData reading gen/android/app/tauri.properties.

6. what the f-droid bot and reviewers will do: the submission queue
   proposal gets posted, the metadata is linted, and once accepted the
   build server runs the recipe from scratch on its own infrastructure
   and signs the apk with the f-droid key. failures come back as build
   logs on the MR, fix the recipe, push, repeat.
7. expected timeline: review is by people, count on a wait measured in
   weeks (first response is often days, the whole round trip commonly
   2-6 weeks for a new tauri/rust app). after the MR is merged, the first
   successful buildserver build is a separate step that can take more
   days; publication follows about 24-48h after a successful build. the
   first build is the likely place for recipe fixes (see risks), which
   is a normal round trip, not a rejection.

before opening the MR, finish the remaining fastlane metadata: real phone
screenshots are still missing (only the icon exists in
`fastlane/metadata/android/en-US/images/`). the old repo URL in
`full_description.txt` is fixed to `https://git.cafe/sonariumapp/sonarium`
(with the GitHub mirror), and changelogs are present for every released
versionCode from `CHANGELOG.md` through 1.0.9 (`1000090`). keep the metadata
in sync before submitting; the 1.0.9 recipe entry was added after the tag was
cut.

## 4. known review risks

- **tauri android builds are uncommon on fdroid, but proven.** expect the
  reviewer to be less familiar with the toolchain; the recipe drives the
  tauri cli rather than gradle directly, which is the pattern accepted
  tauri apps use. precedents: GitAlchemy
  (`com.thomas.pedot.gitlalchemy`, tauri 2 android, ndk r26d) and tine
  (`dev.tine.app`, tauri 2, recipe validated with fdroidserver 2.4.5 in
  2026). the committed `gen/android` project (gradle wrapper, buildSrc,
  tauri.properties, generated kotlin glue) is the recommended layout:
  f-droid wants the whole project in the repo rather than generated
  mid-build.
- **android yt-dlp runtime download is not a risk in 1.0.5, 1.0.6, 1.0.8 or 1.0.9.** the old
  audit flagged a runtime yt-dlp binary, but at v1.0.5, v1.0.6 and v1.0.8
  `ytdlp_ensure_installed` returns `Ok(true)` on Android/iOS and the
  download helpers are compiled only for desktop targets; at v1.0.9
  `packages/player/src-tauri/src/ytdlp.rs` only implements InnerTube/Piped
  search, stream and playlist HTTP and has no runtime binary install path.
  Android extraction uses the Kotlin NewPipeExtractor bridge. if a future
  change reintroduces a runtime binary download, declare it or remove it
  before submission.
- **jitpack dependencies need a reviewer check.** the android build pulls
  `com.github.TeamNewPipe:NewPipeExtractor:v0.27.1` and
  `com.github.woheller69:FreeDroidWarn:V1.14` from `jitpack.io`, which
  builds Java/Android sources from GitHub on demand. they are not
  prebuilt binaries in the repo, but jitpack availability and source
  provenance may trigger a recipe review round trip. if jitpack is not
  accepted on the buildserver, add the dependencies as `srclibs` or a
  maven mirror/source build.
- **first build may need cli build dependencies.** `cargo install
  --locked tauri-cli` compiles the CLI from source during the build
  phase. the local/CI release workflow installs `libwebkit2gtk-4.1-dev`,
  `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev` and
  `patchelf` before using the CLI. if the F-Droid buildserver image lacks
  them and the cli build fails, add them to `sudo`; this has not been
  tested on the buildserver yet.
- **node/corepack provisioning may need one round trip.** the recipe
  installs node 24 from nodesource and uses `corepack pnpm` (pnpm 12 is
  pinned via the `packageManager` field). if the buildserver image
  already ships a compatible node, the sudo block can be trimmed; if
  corepack needs a different activation, expect a small recipe patch after
  the first build log.
- **rustup on the buildserver.** the recipe assumes `rustup` is present
  (fdroid buildserver images provision it). if the reviewer environment
  lacks it, the fix is an apt rustc + manual target install in the sudo
  block, or installing rustup explicitly.
- **network access during build is fine for package managers only.**
  cargo (crates.io), npm (registry), gradle (maven central / google
  maven / jitpack) are allowed. what is not allowed is downloading or
  linking prebuilt binaries. no other step fetches binaries.
- **versionName with a prerelease is acceptable.** f-droid keys builds
  off versionCode, and the version string is displayed as-is. 1.0.9 is a
  stable version; the beta version codes (`1000017`, `1000018`) remain
  lower than `1000050`, `1000060`, `1000070`, `1000080` and `1000090`. the
  monotonic `major * 1000000 + explicit code` scheme is now documented above.
- **1.0.9 is tagged; nothing is submitted.** `v1.0.9` is an annotated tag
  on peeled commit `45bdd1a683e0776ebe813567fcc4a493dd6d9cc7` (tag object
  `8476a2db1ab23725545be97ae0658b30406d6d83`) on GitHub and GitCafe, and
  the recipe carries the 1.0.9 Builds entry, CurrentVersion and
  versionCode. 1.0.9 was re-released on 2026-12-31 with the Discord RPC
  frame-delivery fix and placeholder theme tokens; the earlier asset was
  replaced by explicit maintainer instruction. the current published
  `sonarium-1.0.9.apk` is 93,345,126 bytes, sha256
  `0e162b97d6446bd35679547b2bbfd75211f26232a26d4395a22dbdc1501106f5`.
  1.0.10 is work in progress on `dev` and is not tagged.
- **foss flavor behavior is enforced in source, not just metadata.** the
  foss bridge is compiled from `gen/android/app/src/foss` and the shared
  manifest has no `REQUEST_INSTALL_PACKAGES`. keep it that way; F-Droid
  reviewers check the built APK.

## 5. what was verified for this update

- `git cat-file -t v1.0.9` is `tag`; `git rev-parse v1.0.9` is
  `8476a2db1ab23725545be97ae0658b30406d6d83` and `git rev-parse v1.0.9^{}` is
  `45bdd1a683e0776ebe813567fcc4a493dd6d9cc7`. `git ls-remote --tags` shows the
  same tag object and peeled commit on GitCafe `origin` and the GitHub remote.
  the 1.0.9 re-release checklist and `scripts/apk-budget.json` record the
  current published `sonarium-1.0.9.apk` (93,345,126 bytes, sha256
  `0e162b97d6446bd35679547b2bbfd75211f26232a26d4395a22dbdc1501106f5`) and
  the re-release run `53010015351`; the earlier 1.0.9 asset
  (93,343,590 bytes, sha256
  `b8cb523a8156b31d9c4ffc0d66b016c3073b5b2649698ba3b6918ac5616461a4`) was
  replaced by explicit maintainer instruction. the GitHub/GitCafe release
  APK signer certificate SHA-256 is
  `c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6`.
- `git cat-file -t v1.0.8` is `tag`; `git rev-parse v1.0.8` is
  `088dca496a19b9be10ca94e0acf847e1b2385030` and `git rev-parse v1.0.8^{}` is
  `5283ac6ebea6b1f90b68c40435b65b7fe35b6fde`. the 1.0.8 release checklist
  records the GitHub release published 2026-12-26T13:12:34Z with
  `sonarium-1.0.8.apk` (95,958,338 bytes, sha256
  `2b1d67127f2b49b8094f8a091340a0f2b21fdc04e393ec7add009d69c9a4daee`).
- `git cat-file -t v1.0.6` is `tag`; peeled `v1.0.6^{}` is
  `8cf77e4b6e1f6e31b3a70e296adda1cb542ea09c` (tag object
  `de1ebd42dea57c6b8eb885b8339a882e2fdad965`); `git cat-file -t v1.0.5` is
  `tag`; peeled `v1.0.5^{}` is `5130e5fff841e41cc1106f0a000d0a25f00bd3f7`
  (tag object `e90e8becf7df7fa24fc99258ceb8d9541a3920d4`).
- the v1.0.9 tag tree has `version: 1.0.9` and
  `bundle.android.versionCode: 1000090` in `tauri.conf.json`, matching
  `tauri.properties` and `packages/player/package.json` (`version: 1.0.9`);
  `pnpm-lock.yaml` pins `@tauri-apps/cli` `2.13.1`, `Cargo.lock` has tauri
  `2.12.7` and tauri-build `2.7.6`, `.node-version` is `24`, `packageManager`
  is `pnpm@12.0.0`, Gradle wrapper is `8.14.3`, and the release workflow pins
  NDK `28.2.13676358`.
- v1.0.9's Android manifests have no `REQUEST_INSTALL_PACKAGES` permission,
  and the foss bridge has no self-update path; Android extraction uses the
  Kotlin NewPipeExtractor bridge and `ytdlp.rs` installs no runtime
  executable.
- the YAML metadata file parses with `js-yaml`, and the `UpdateCheckData`
  regexes extract `1000090` and `1.0.9` from the tracked `tauri.properties`
  at `v1.0.9` (the current dev tree is the untagged 1.0.10 work in progress,
  `1000100` / `1.0.10`); the embedded YAML in this document matches
  `fdroid/metadata/com.sonarium.app.yml` byte for byte (2026-12-31).
- the fastlane `full_description.txt` source URL points at the current GitCafe
  repository (GitHub mirror), and changelogs are present from `CHANGELOG.md`
  for released versionCodes through 1.0.9 (`1000090`); real phone screenshots
  are still missing.
- no F-Droid build, no `fdroid lint`, no `fdroid readmeta`, no device or
  buildserver run was performed. nothing is submitted to F-Droid or published
  by F-Droid.
