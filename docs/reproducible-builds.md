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

from 1.0.0, the github draft release gets all three files. beta.10 predates
them and has only the apk. the gitcafe mirror currently gets the apk only;
see [limits](#limits).

## toolchain

versions used by `.github/workflows/release-android.yml`:

| component | version | source |
| --- | --- | --- |
| jdk | temurin 21 | `actions/setup-java@v6` |
| android sdk | runner image, `compileSdk 36`, `targetSdk 36`, `minSdk 24` | `packages/player/src-tauri/gen/android/app/build.gradle.kts` |
| android ndk | `28.2.13676358` | `sdkmanager "ndk;28.2.13676358"` |
| build-tools | newest installed on the runner, picked with `sort -V` | `apksigner` / `aapt2` lookup in the workflow |
| gradle | `8.14.3` | `gen/android/gradle/wrapper/gradle-wrapper.properties` |
| android gradle plugin | `8.11.0` | `gen/android/build.gradle.kts` |
| kotlin gradle plugin | `1.9.25` | `gen/android/build.gradle.kts` |
| node | `24` | `.github/actions/setup-js/action.yml` |
| pnpm | `12.0.0` | `packageManager` in `package.json` |
| rust | `stable` at build time; the run log records the exact `rustc -V` | `dtolnay/rust-toolchain@stable` |
| tauri cli | `2.12.6` | `pnpm-lock.yaml` |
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
copy of the file.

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
