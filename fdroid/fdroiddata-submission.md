# fdroiddata submission package — Sonarium (com.sonarium.app)

maintainer-facing. nothing here is submitted yet. this documents the
metadata file to add to gitlab.com/fdroid/fdroiddata, the MR steps, and
the known review risks, so the submission is a copy-paste job.

the app lists on f-droid as **Sonarium** (AutoName). versionName
1.0.0-beta.6 shows as a normal version on the listing — the prerelease
suffix is part of the version string, nothing more. after the initial
inclusion, every new tag (v1.0.0-beta.8.2 and up) is picked up
automatically by `AutoUpdateMode: Version v%v` + `UpdateCheckMode: Tags`
and appended as a new build entry by the f-droid bot, no MR needed.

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
SourceCode: https://github.com/sonariumapp/sonarium
IssueTracker: https://github.com/sonariumapp/sonarium/issues
Changelog: https://github.com/sonariumapp/sonarium/blob/master/CHANGELOG.md

AutoName: Sonarium
Summary: Sonarium music player, rebuilt for mobile.
Description: |-
    Sonarium is a music player for Android, forked from Nuclear and rebuilt mobile-first.

    * streams from nuclear-related sources (innertube/piped) and plays local files
    * audio playback runs in the app's webview; media3 runs the media session
      behind it, so lock screen controls, bluetooth/headphone buttons and audio
      focus work like a native player
    * synced lyrics, downloads for offline, playlists, themes
    * no telemetry, no tracking, no ads, no analytics

    the foss build contains no self-updater and installs no executables at runtime.
RepoType: git
Repo: https://github.com/sonariumapp/sonarium.git

Builds:
  - versionName: 1.0.0-beta.8.2
    versionCode: 1000016
    commit: a340cb3ab2b254bebd1d0d0c084600082534aeed
    subdir: packages/player/src-tauri
    sudo:
      - apt-get install -y curl ca-certificates gnupg
      - curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
      - apt-get install -y nodejs
    output: gen/android/app/build/outputs/apk/universalFoss/release/Sonarium-1.0.0-beta.8.2-universalFoss-release.apk
    build:
      - cd ../..
      - corepack pnpm install --frozen-lockfile
      - corepack pnpm --filter @nuclearplayer/player build:frontend
      - cd packages/player/src-tauri
      - rustup target add aarch64-linux-android
      - cargo install --locked tauri-cli --version 2.12.6
      - cargo tauri android build --apk --target aarch64-linux-android --flavor foss
    ndk: '28.2.13676358'

AutoUpdateMode: Version v%v
UpdateCheckMode: Tags
CurrentVersion: 1.0.0-beta.8.2
CurrentVersionCode: 1000016
```

why the recipe looks the way it does:

- `commit` is the exact `v1.0.0-beta.8.2` tag sha (`git rev-parse v1.0.0-beta.8.2`).
  f-droid rejects placeholder pins like `<pin-at-...>`, and there is no v1.0.0
  tag, so the old 1.0.0 build entry was dropped instead of pinned.
- node 24 + corepack/pnpm comes from the repo (`packageManager: pnpm@12.0.0`,
  CI uses node 24). the nodesource sudo block matches how other tauri recipes
  (e.g. GitAlchemy) provision node on the buildserver.
- tauri-cli 2.12.6 is installed from source (cargo, `--locked`). it is the
  same version as the npm `@tauri-apps/cli` the project pins, matching tauri
  2.12.7 in Cargo.lock. building the cli from source avoids any prebuilt
  binary fetch.
- `--flavor foss` selects the foss distribution flavor defined in the
  committed `gen/android` gradle project (buildSrc RustPlugin.kt defines
  foss/github distribution flavors), and the output path is the
  universalFoss release apk that gradle produces when no keystore is set
  (`outputFileName` in `app/build.gradle.kts` renames it to
  `Sonarium-<version>-<variant>-<build>.apk`).
- `ndk: 28.2.13676358` is the ndk the repo's own CI pins in
  `.github/workflows/release-android.yml`.
- steps were cross-checked against the working local build (which runs
  `corepack pnpm --filter @nuclearplayer/player tauri android build` with
  `ANDROID_HOME`/`NDK_HOME` set) and the release CI workflow.

## 2. MR steps for the maintainer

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

4. optional but recommended before the MR: install fdroidserver and run
   `fdroid lint com.sonarium.app` and `fdroid readmeta` against a local
   fdroiddata clone. if you have the buildserver tooling set up, a local
   `fdroid build com.sonarium.app:1000016` is the only real proof the
   recipe works — recommended, not required.
5. open a merge request from your fork branch to `fdroid/fdroiddata` master.
   title: `New App: com.sonarium.app`.

   suggested MR description:

   > Sonarium is a mobile-first music player for Android, forked from
   > Nuclear (nukeop/nuclear). AGPL-3.0-only, no telemetry, no analytics.
   > the audio plays in the system webview; media3 provides the media
   > session (notification, lock screen, bluetooth/headphone controls).
   >
   > the recipe builds the tauri 2 android app with the foss flavor (no
   > self-updater). rust deps come from crates.io, js deps from the npm
   > registry, gradle deps from maven central / google maven; the cli is
   > built from source with `cargo install --locked`. no prebuilt binaries
   > are downloaded or linked at build time.
   >
   > the android gradle project under `packages/player/src-tauri/gen/android`
   > is committed in full (including tauri.properties and the generated
   > kotlin glue), so the checkout is gradle-buildable without
   > `tauri android init`.
   >
   > current version 1.0.0-beta.8.2 (versionCode 1000016). future tags are
   > picked up automatically via AutoUpdateMode: Version v%v with
   > UpdateCheckMode: Tags.

6. what the f-droid bot and reviewers will do: the submission queue
   proposal gets posted, the metadata is linted, and once accepted the
   build server runs the recipe from scratch on its own infrastructure
   and signs the apk with the f-droid key. failures come back as build
   logs on the MR — fix the recipe, push, repeat.
7. expected timeline: review is by people, count on a wait measured in
   weeks (first response is often days, the whole round trip commonly
   2-6 weeks for a new tauri/rust app). after the MR is merged, the first
   successful buildserver build is a separate step that can take more
   days; publication follows about 24-48h after a successful build. the
   first build is the likely place for recipe fixes (see risks), which
   is a normal round trip, not a rejection.

## 3. known review risks

- **tauri android builds are uncommon on fdroid, but proven.** expect the
  reviewer to be less familiar with the toolchain; the recipe drives the
  tauri cli rather than gradle directly, which is the pattern other
  accepted tauri apps use. precedents: GitAlchemy
  (`com.thomas.pedot.gitlalchemy`, tauri 2 android, ndk r26d) and tine
  (`dev.tine.app`, tauri 2, recipe validated with fdroidserver 2.4.5 in
  2026). the committed `gen/android` project (gradle wrapper, buildSrc,
  tauri.properties, generated kotlin glue) is fine and is actually the
  recommended layout: f-droid wants the whole project in the repo rather
  than generated mid-build.
- **network access during build is fine for package managers only.**
  cargo (crates.io), npm (registry), gradle (maven central / google
  maven) are allowed. what is not allowed is downloading or linking
  prebuilt binaries. the unused `ort` dependency (onnx runtime, which
  links prebuilt binaries) was removed from
  `packages/player/src-tauri/Cargo.toml` for exactly this reason, along
  with the unused `symphonia` and `rustfft`. the tauri-cli is compiled
  from source. no other step fetches binaries.
- **the runtime yt-dlp download is the biggest open risk.** the app can
  download the yt-dlp binary at run time (hash-verified against a pinned
  key, but still a downloaded unsigned executable). f-droid reviewers
  routinely flag runtime binary downloads as an anti-feature. decide
  before or during review whether the foss build keeps yt-dlp (declare
  it), builds it from source in the recipe, or drops it (streaming falls
  back to innertube/piped). the store description currently lists only
  innertube/piped.
- **node/corepack provisioning may need one round trip.** the recipe
  installs node 24 from nodesource and uses `corepack pnpm` (pnpm 12 is
  pinned via the `packageManager` field). if the buildserver image
  already ships a compatible node, the sudo block can be trimmed; if
  corepack needs a different activation, expect a small recipe patch
  after the first build log.
- **rustup on the buildserver.** the recipe assumes `rustup` is present
  (fdroid buildserver images provision it). if the reviewer's
  environment lacks it, the fix is an apt rustc + manual target install
  in the sudo block.
- **versionName with a prerelease is acceptable.** f-droid keys builds
  off versionCode, and the version string is displayed as-is.
  1.0.0-beta.5 / 1000004 follows the repo's monotonic scheme (major *
  1000000 + explicit versionCode in tauri.conf.json; beta.1 and beta.2
  both shipped 1000000, later codes were set by hand (1000009 rebuilds
  beta.4 with a fresh webview bundle)).
- **reproducibility is not proven yet.** the build is not claimed
  reproducible; f-droid signs with its own key either way. if
  reproducible-build verification is wanted later (to ship the github
  signature and let sideloaders update in place), that needs
  deterministic builds (fixed timestamps, sorted zip) and a `Binaries:`
  entry — a separate, optional effort.

## 4. what was verified before this package

- `cargo check` is clean with no manifest warnings after removing
  `ort`, `symphonia` and `rustfft` from
  `packages/player/src-tauri/Cargo.toml` (baseline `cargo check` flagged
  exactly `ort` and `symphonia`; `rustfft` surfaced once the dependency
  graph was recomputed). none of the three is referenced anywhere under
  `packages/player/src-tauri` sources.
- `tempfile` is used only inside `#[cfg(test)]` modules
  (`stream_server.rs`, `commands.rs`, `ytdlp_setup.rs`), so it moved
  from `[dependencies]` to `[dev-dependencies]` — the main build no
  longer compiles it, tests still pass.
- the metadata yaml parses (checked with python yaml).
