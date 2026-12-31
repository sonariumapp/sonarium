# reproducible builds

this page records what a sonarium android release contains, which toolchain
produced it, and how to rebuild the apk from a release tag and check it.

byte-identical output is not promised. the goal is a verifiable chain: same
commit, same dependency locks, same toolchain versions, same flags, and a
checksum you can compare with the published one.

## what a release ships

| asset | contents |
| --- | --- |
| `sonarium-<version>.apk` | universal signed apk, `arm64-v8a` + `armeabi-v7a` |
| `sonarium-<version>.apk.sha256` | `sha256sum`-compatible line for the apk |
| `release-manifest.json` | version, versionCode, tag, commit, size, sha256, abis, signer certificate digest, workflow run url |
| build provenance attestation | github artifact attestation for the apk, verifiable with `gh attestation verify` |

from 1.0.0, the github release gets the apk, checksum, manifest and build
provenance attestation. beta.10 predates them and has only the apk. the
gitcafe mirror gets the apk only; see [limits](#limits).

## toolchain

versions used by `.github/workflows/release-android.yml`:

| component | version | source |
| --- | --- | --- |
| jdk | temurin 21 | `actions/setup-java@v6` |
| android sdk | runner image, `compileSdk 36`, `targetSdk 36`, `minSdk 27` | `packages/player/src-tauri/gen/android/app/build.gradle.kts` |
| android ndk | `28.2.13676358` | `sdkmanager "ndk;28.2.13676358"` |
| build-tools | newest installed on the runner, picked with `sort -V` | `apksigner` / `aapt2` lookup in the workflow |
| gradle | `8.14.3` | `gen/android/gradle/wrapper/gradle-wrapper.properties` |
| android gradle plugin | `8.11.0` | `gen/android/build.gradle.kts` |
| kotlin gradle plugin | `1.9.25` | `gen/android/build.gradle.kts` |
| node | `24` | `.github/actions/setup-js/action.yml` |
| pnpm | `12.0.0` | `packageManager` in `package.json` |
| rust | `stable` at build time; the run log records the exact `rustc -V` | `dtolnay/rust-toolchain@stable` |
| tauri cli | `2.13.1` | `pnpm-lock.yaml` |
| tauri crate | `2.12.7` | `packages/player/src-tauri/Cargo.lock` |
| tauri-build crate | `2.7.6` | `packages/player/src-tauri/Cargo.lock` |

`stable` rust and the runner-provided sdk/build-tools move over time. to rebuild
an older tag faithfully, check out the tag and use the versions its release
manifest and workflow run recorded; the rust version is also in the run log
(`rustc -V`).

## build flags

the release build is a standard tauri android release build for two abis:

```sh
pnpm --filter @nuclearplayer/player tauri android build --apk --target aarch64 armv7
```

signing is passed through the environment, not through gradle files:

```sh
export SONARIUM_KEYSTORE_PATH=/path/to/sonarium-release.keystore
export SONARIUM_KEYSTORE_PASSWORD=...
export SONARIUM_KEY_ALIAS=sonarium
export SONARIUM_KEY_PASSWORD=...
```

the workflow decodes the keystore from `ANDROID_KEYSTORE_BASE64`, refuses
unsigned tag builds, and keeps `createUpdaterArtifacts` off
(`packages/player/src-tauri/tauri.conf.json`).

## rebuild from a tag

```sh
git clone https://github.com/sonariumapp/sonarium
cd sonarium
git checkout v<version>
git rev-parse HEAD   # must equal commit in release-manifest.json
```

install the toolchain listed above, then:

```sh
corepack enable
pnpm install --frozen-lockfile

export ANDROID_HOME=/path/to/android-sdk
export ANDROID_SDK_ROOT=$ANDROID_HOME
export NDK_HOME=$ANDROID_HOME/ndk/28.2.13676358
sdkmanager "ndk;28.2.13676358"
rustup target add aarch64-linux-android armv7-linux-androideabi

export SONARIUM_KEYSTORE_PATH=/path/to/your.keystore
export SONARIUM_KEYSTORE_PASSWORD=...
export SONARIUM_KEY_ALIAS=...
export SONARIUM_KEY_PASSWORD=...

pnpm --filter @nuclearplayer/player tauri android build --apk --target aarch64 armv7
```

the apk lands in
`packages/player/src-tauri/gen/android/app/build/outputs/apk/` as
`Sonarium-<version>-universalGithub-release.apk`.

use your own signing key and compare the app content, not the signature: a
rebuild with a different key has a different apk digest by definition. to
compare digests, sign with the same key, which only the maintainer can do.

## why apks differ byte for byte

even with the same commit and toolchain, a rebuilt apk is usually not
byte-identical:

- zip entries carry file timestamps; `aapt2` and the packager do not normalise
  them, and `SOURCE_DATE_EPOCH` is not honoured end to end.
- apk signing blocks (v2/v3) are not guaranteed deterministic, and a different
  key changes the digest outright.
- `zipalign` adds padding that depends on entry layout and alignment rules.
- rust `stable` is a rolling version; a new compiler changes codegen.
- the runner picks the newest installed build-tools and a current sdk image.
- gradle build cache, incremental compilation and r8/d8 versions affect dex and
  resource output.
- absolute build paths can leak into native debug info and some generated
  resources.
- png crunching and resource table ordering can change with tool versions.

what should match: the source commit, `Cargo.lock`, `pnpm-lock.yaml`, the
versionName, the versionCode, the abi set, and the signing certificate.

## verifying a release

download the apk, checksum and manifest from the release page.

checksum:

```sh
sha256sum -c sonarium-<version>.apk.sha256
```

manifest:

```sh
jq '{version, versionCode, tag, commit, sizeBytes, sha256, abis, signerCertificateSha256, workflowRunUrl}' \
  release-manifest.json
stat -c%s sonarium-<version>.apk        # must equal sizeBytes
sha256sum sonarium-<version>.apk        # must equal sha256
```

signer and version:

```sh
apksigner verify --print-certs sonarium-<version>.apk
# Signer #1 certificate SHA-256 digest must equal signerCertificateSha256

aapt2 dump badging sonarium-<version>.apk | head -n 1
# versionCode and versionName must equal the manifest

unzip -l sonarium-<version>.apk | awk '{print $4}' | grep '^lib/' | cut -d/ -f2 | sort -u
# arm64-v8a and armeabi-v7a
```

provenance:

```sh
gh attestation verify sonarium-<version>.apk --repo sonariumapp/sonarium
```

compare the certificate digest with `signerCertificateSha256` in
`release-manifest.json`; from 1.0.0 that value is part of the signed release
metadata. beta.10 has no manifest. a match means the apk came from this
repository's workflow and the recorded commit, not just from someone with a
copy of the file. `release-android.yml` and `verify-release.yml` also fail
when `apksigner`'s signer certificate SHA-256 is not the pinned Sonarium
release key
`c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6`,
not only when it is the debug key.

## limits

- gitcafe gets the apk only. `scripts/upload-gitcafe-release.mjs` reserves a
  single asset from `APK_PATH` and stores the sha256 in the asset metadata;
  there is no extra-asset path, so the checksum file and manifest are not
  mirrored there yet. use the github release for those.
- build provenance attestations need a github repository and plan that support
  them. if `actions/attest-build-provenance` is unavailable, the workflow step
  fails; gate or drop it in that case rather than shipping unverifiable
  provenance.
- the checksum authenticates the file you downloaded, not the build. provenance
  and the signer digest are what tie it to the repository and the maintainer's
  key.

## f-droid

F-Droid builds are a separate signing and install lineage from the GitHub and
GitCafe release APKs above. the recipe lives in
`fdroid/metadata/com.sonarium.app.yml` and the submission notes in
`fdroid/fdroiddata-submission.md`. nothing has been submitted to F-Droid and
no F-Droid build has been run.

- the recipe pins the current 1.0.9 entry to the peeled `v1.0.9` tag commit
  (`45bdd1a683e0776ebe813567fcc4a493dd6d9cc7`, versionName `1.0.9`,
  versionCode `1000090`; annotated tag object
  `8476a2db1ab23725545be97ae0658b30406d6d83`) and keeps the 1.0.8 entry
  (peeled `v1.0.8` commit `5283ac6ebea6b1f90b68c40435b65b7fe35b6fde`, tag
  object `088dca496a19b9be10ca94e0acf847e1b2385030`, versionCode `1000080`)
  plus the 1.0.6 entry (peeled `v1.0.6` commit
  `8cf77e4b6e1f6e31b3a70e296adda1cb542ea09c`, tag object
  `de1ebd42dea57c6b8eb885b8339a882e2fdad965`, versionCode `1000060`) and
  the 1.0.5 entry (peeled `v1.0.5` commit
  `5130e5fff841e41cc1106f0a000d0a25f00bd3f7`, versionCode `1000050`). 1.0.7
  (`1000070`) shipped between 1.0.6 and 1.0.8 but has no separate recipe
  entry. all entries build the `foss` flavor:
  `cargo tauri android build --apk --target aarch64 armv7 --flavor foss`.
- 1.0.9 was re-released on 2026-12-31 with the Discord RPC frame-delivery fix
  and placeholder theme-token fixes; the earlier 1.0.9 asset
  (93,343,590 bytes, sha256
  `b8cb523a8156b31d9c4ffc0d66b016c3073b5b2649698ba3b6918ac5616461a4`) was
  replaced by explicit maintainer instruction. the published GitHub/GitCafe
  asset `sonarium-1.0.9.apk` is 93,345,126 bytes, sha256
  `0e162b97d6446bd35679547b2bbfd75211f26232a26d4395a22dbdc1501106f5`, and
  rebuilds from tag commit `45bdd1a68`.
- the `foss` flavor has no self-updater and no `REQUEST_INSTALL_PACKAGES`
  permission. it is built without upstream signing env vars, so the output is
  unsigned and F-Droid signs it with the F-Droid key.
- the GitHub/GitCafe release APK is built by
  `.github/workflows/release-android.yml` with the `github` flavor and the
  Sonarium release key, certificate SHA-256
  `c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6`.
  the two APKs have different signatures and cannot update each other in
  place; switching channels requires uninstalling and reinstalling. do not
  publish F-Droid builds from the GitHub/GitCafe release key flow.
- the reproducible-build requirements are the same chain described above:
  same tag commit, lockfiles, toolchain versions and build flags. the recipe
  pins node 24, pnpm 12.0.0, tauri-cli 2.13.1 (matching the 1.0.9 lockfile and
  used for 1.0.8 too; 2.13.0 for the older entries), NDK 28.2.13676358,
  Gradle 8.14.3, AGP 8.11.0 and Kotlin 1.9.25; rustup `stable`, the
  runner-provided SDK build-tools and the F-Droid buildserver image are not
  pinned. tauri crate `2.12.7` and tauri-build `2.7.6` match `Cargo.lock` at
  `v1.0.9`.
- byte-identical output is not achieved or promised yet. `SOURCE_DATE_EPOCH`
  normalization, deterministic zip ordering/timestamps and a pinned rustc are
  prerequisites for reproducible F-Droid verification. `Binaries:` is not
  set; add it only after a reproducible `foss` build exists and has been
  compared against the F-Droid build.
- the recipe carries entries through 1.0.9 (`CurrentVersion: 1.0.9`,
  `CurrentVersionCode: 1000090`, output
  `universalFoss/release/Sonarium-1.0.9-universalFoss-release.apk`); 1.0.7
  has no separate entry and the 1.0.10 work in progress on dev is not tagged
  and is not in the recipe. nothing is submitted to F-Droid; no F-Droid build,
  `fdroid lint` or `fdroid readmeta` has been run.
