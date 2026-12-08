# release 1.0.0 checklist

this is the pre-release checklist for the 1.0.0 android build. it records what
was checked on 2026-12-08, the gates that must pass before a `v1.0.0` tag, and
the checks to run on the published assets.

1.0.0 has not shipped. as of this audit there is no `v1.0.0` tag and no 1.0.0
apk. the newest published release is `v1.0.0-beta.10` (2026-12-07). expected
values written as 1.0.0 below are targets, not results.

audited tree: `dev` at `c4ec2edd` (the head moved from `9ac3f335` during the
audit with a readme-only commit). `master` is the default branch and is still
beta.10 at `7d64e4f5`.

re-audited 2026-12-09: `dev` at `897d1136`. the dependency/license evidence and
the plugin-seeding fix are in [release-audit-1.0.0.md](release-audit-1.0.0.md).

## beta.10 is not a full artifact set

the release workflow gained checksums, `release-manifest.json` and build
provenance in `7e113251` (2026-12-08), one day after the beta.10 tag
(`1e8bd045`, 2026-12-07). the tag build could not produce them.

what `v1.0.0-beta.10` actually has:

| asset | present |
| --- | --- |
| `sonarium-1.0.0-beta.10.apk` | yes |
| `sonarium-1.0.0-beta.10.apk.sha256` | no |
| `release-manifest.json` | no |
| build provenance attestation | no |

```sh
gh release view v1.0.0-beta.10 --repo sonariumapp/sonarium --json assets
# one asset, 97184814 bytes, digest sha256:6be1c58...
gh release download v1.0.0-beta.10 --repo sonariumapp/sonarium --pattern '*.sha256'
# no assets match the file pattern
gh attestation verify sonarium-1.0.0-beta.10.apk --repo sonariumapp/sonarium
# HTTP 404
```

the gitcafe mirror has the same single apk, with the same sha256 stored in the
asset metadata. no checksum file or manifest is mirrored there.

so 1.0.0 is the first tag that will exercise the checksum, manifest and
attestation path. beta.10 is not proof that path works.

## verified today from the beta.10 apk

downloaded to `/tmp/opencode/release-audit`:

```sh
gh release download v1.0.0-beta.10 --repo sonariumapp/sonarium \
  --pattern 'sonarium-1.0.0-beta.10.apk'
sha256sum sonarium-1.0.0-beta.10.apk
```

results:

| check | result |
| --- | --- |
| sha256 | `6be1c58206f06e11662eb61dcdb3cf72517a960ac58ac40480e648a58bbec8f6` |
| size | `97184814` bytes |
| matches the github asset digest | yes |
| matches the gitcafe asset sha256 | yes |
| matches a published `.apk.sha256` | not possible, the file does not exist |
| versionName | `1.0.0-beta.10` |
| versionCode | `1000018` |
| matches `tauri.conf.json` at the tag commit | yes |
| signature | verifies, apk signature scheme v2, one signer |
| signer | `CN=Sonarium Release, OU=Android, O=Sonarium, L=Unknown, ST=Unknown, C=US` |
| signer sha-256 | `c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6` |
| native libs | `lib/arm64-v8a/libapp_lib.so`, `lib/armeabi-v7a/libapp_lib.so` |
| 16 kb compatible | `zipalign -c -P 16` passes, arm64 `LOAD` align `0x4000` |
| debuggable | no |
| usesCleartextTraffic | false |
| allowBackup | false |
| extractNativeLibs | false |

the same certificate signed beta.9, and the published versionCode moved
`1000017` (beta.9) to `1000018` (beta.10). 1.0.0 is set to `1000019`, so the
package level chain is intact. a device upgrade was not run.

## pre-tag gates

### 1. branch and commit

`master` is the default branch and still says `1.0.0-beta.10`. the 1.0.0 work
is on `dev`. decide one of these and write it down:

- merge `dev` into `master`, then tag `master`
- tag a reviewed `dev` commit directly

do not tag `master` as it stands. the workflow reads the version from the
tagged commit, so a tag on `master` would publish a release named
`Sonarium 1.0.0-beta.10` under the tag `v1.0.0`.

after tagging:

```sh
git rev-parse v1.0.0^{}
git merge-base --is-ancestor v1.0.0 dev   # or master
```

### 2. version, versionCode and changelog

```sh
jq -r .version packages/player/src-tauri/tauri.conf.json
# 1.0.0
jq -r .bundle.android.versionCode packages/player/src-tauri/tauri.conf.json
# 1000019
jq -r .version packages/player/package.json
# 1.0.0
grep -q '^## \[1.0.0\] ' CHANGELOG.md && echo changelog ok
```

`1000019` is above the last shipped code (`1000018`). the gradle build fails
if the code is `1000000` or lower, not if it is only equal to the last one, so
check the number by hand as well.

the release notes step reads the `## [1.0.0]` section from `CHANGELOG.md` and
exits non-zero if it is missing. do not delete or rename that heading.

### 3. dependency and cli drift

`dev` is behind `master` on release-relevant js packages. beta.10, the only
shipped dual-abi build, used the newer set:

| package | dev | beta.10 (master) |
| --- | --- | --- |
| `@tauri-apps/cli` | `^2.12.6` | `^2.13.0` |
| `@tauri-apps/api` | `^2.12.5` | `^2.13.0` |
| `@tauri-apps/plugin-dialog` | `~2.8.4` | `~2.9.0` |
| `@tauri-apps/plugin-fs` | `~2.7.1` | `~2.8.0` |

either align `dev` to the versions beta.10 shipped, or accept 2.12.6 and let
the dry run in gate 5 prove `--target aarch64 armv7` still builds two abis.
`Cargo.lock` is in sync with `Cargo.toml` (`cargo metadata --locked` passes).

re-audited 2026-12-09 at `897d1136`: `corepack pnpm audit --prod` reports
`No known vulnerabilities found`. the javascript production tree is 244
packages, all permissive or font/data licenses, with `MPL-2.0` on
`lightningcss`. the rust graph is 796 reachable crates, all permissive plus
`MPL-2.0` on seven cssparser/selectors crates. `cargo audit` was not run, so
the rust advisory database is still open. exact commands and counts are in
[release-audit-1.0.0.md](release-audit-1.0.0.md).

### 4. generated webview assets are tracked

`packages/player/src-tauri/gen/android/app/.gitignore` line 6 is missing a
newline and reads:

```text
/tauri.properties/src/main/assets/assets/
```

so `/src/main/assets/assets/` is not ignored. 55 beta.10 chunk files (18 MB)
are tracked, and 6 of their names differ from the current
`packages/player/dist` output. a 1.0.0 build will rewrite that directory and
leave the tree dirty, or ship stale chunks if the copy does not clean first.

before tagging, either split the ignore rule into two lines and untrack the
chunks:

```sh
git rm -r --cached packages/player/src-tauri/gen/android/app/src/main/assets/assets
```

or rebuild deliberately and commit the new set. after the build, confirm the
apk carries only current chunks:

```sh
unzip -l sonarium-1.0.0.apk | awk '{print $4}' | grep '^assets/assets/' | sort
ls packages/player/dist/assets | sed 's#^#assets/assets/#' | sort
```

### 5. dry run the workflow

run the workflow from `dev` before creating the tag. the release upload steps
are guarded by `startsWith(github.ref, 'refs/tags/')`, so a dispatch builds
and uploads the signed apk, checksum and manifest without creating a release:

```sh
gh workflow run release-android.yml --repo sonariumapp/sonarium --ref dev
gh run list --repo sonariumapp/sonarium --workflow release-android.yml --limit 1
gh run watch <run-id> --repo sonariumapp/sonarium
gh run download <run-id> --repo sonariumapp/sonarium -n sonarium-1.0.0-apk
```

on a dispatch the manifest has `"tag": null`. that is expected. the point of
the run is to prove signing, the two abi check, `aapt2`, `apksigner`, the
checksum file, the manifest and the attestation step all pass on this commit.
this step has not been run yet.

### 6. signing secrets

the four repository secrets exist (names checked, values not read):

```text
ANDROID_KEYSTORE_BASE64
ANDROID_KEYSTORE_PASSWORD
ANDROID_KEY_ALIAS
ANDROID_KEY_PASSWORD
```

`GITCAFE_TOKEN` also exists. the workflow maps the android secrets to the
`SONARIUM_*` variables that `app/build.gradle.kts` reads. if
`ANDROID_KEY_ALIAS` were removed the workflow would fall back to the alias
`sonarium`, which is not verified against the keystore here.

### 7. docs that were wrong at audit time (fixed on dev)

these were corrected in the audit follow-up; keep them accurate at tag time:

- `README.md` said each github release ships a `.sha256`, a manifest and an
  attestation. beta.10 did not. now worded as "from 1.0.0".
- `docs/reproducible-builds.md` said the github draft release gets all three
  files. beta.10 did not. now worded as "from 1.0.0".
- `docs/wiki/Installation.md` said "all four abis". the released apk has two.
  now says arm64-v8a and armeabi-v7a.
- `docs/reproducible-builds.md` said to compare the certificate with "the
  fingerprint published with the release". no release published it. now points
  at `signerCertificateSha256` in the manifest.

### 8. fdroid

`fdroid/metadata/com.sonarium.app.yml` now has a 1.0.0 entry
(`1.0.0` / `1000019`) with both targets and the `universalFoss` output, plus
the historical beta.10 (`1000018`) and beta.9 (`1000017`) entries. the 1.0.0
commit is the audit tree `897d1136` as a placeholder and must be replaced with
`git rev-parse v1.0.0^{}` before submitting. nothing has been submitted and
f-droid has not built or shipped 1.0.0. fdroid signs with its own key, so that
build is a separate install lineage and not an upgrade over the github apk. not
required for the tag.

```sh
# replace the placeholder commit first, then:
fdroid lint com.sonarium.app
fdroid readmeta
fdroid build com.sonarium.app:1000019
```

### 9. workflow footguns

- there is no check that `v${VERSION}` equals `GITHUB_REF_NAME`. add the guard
  or check it by hand before pushing the tag.
- `Require signing secrets for tags` checks only the keystore base64. missing
  passwords fail later, at `apksigner verify`.
- the release upload step does not set `fail_on_unmatched_files: true`, so a
  missing checksum or manifest can still produce a partial release.
- `GITCAFE_REPLACE_RELEASE=1` deletes and recreates the gitcafe release on
  every run. never re-run the tag workflow after publishing 1.0.0.
- the gitcafe upload runs after the github draft upload. a gitcafe failure
  marks the job red while the github draft already exists.
- `pnpm release:prepare` tags `player@<version>`, which does not trigger this
  workflow, and does not bump `bundle.android.versionCode`. do not use it for
  the 1.0.0 tag.
- `generate-release` defaults to `../nuclear-music-player.keystore` and the
  alias `nuclear`, not the sonarium release key. do not use it for 1.0.0
  without overriding both, or it breaks upgrades.

### 10. plugin seeding in apks

the `seed-user-data` cargo feature embedded a local, untracked
`initial_user_data.zip` with `include_bytes!` and unpacked it into the app data
dir on first launch. that zip was a developer data dir and carried third-party
plugins, so a local or test apk built with the feature was not a clean release
artifact. the feature and its seeding code were removed on 2026-12-09. the
intended default plugin stack is unchanged: `pluginDefaults.ts` still seeds the
six marketplace defaults on a fresh android install.

the release apk must not contain seeded data. after the build:

```sh
unzip -l sonarium-1.0.0.apk | grep -Ei 'initial_user|plugins\.json|/plugins/'
# no output
```

## clean signed build from a tagged commit

toolchain used by the workflow: jdk 21, node 24, pnpm 12.0.0, rust stable,
ndk `28.2.13676358`, android sdk and build-tools 36.

```sh
git clone https://github.com/sonariumapp/sonarium
cd sonarium
git fetch --tags
git checkout v1.0.0
git rev-parse HEAD          # must equal .commit in release-manifest.json

corepack enable
node --version              # 24.x
corepack pnpm --version     # 12.0.0
java -version               # 21

export ANDROID_HOME=/path/to/android-sdk
export ANDROID_SDK_ROOT=$ANDROID_HOME
sdkmanager "platforms;android-36" "build-tools;36.0.0" "ndk;28.2.13676358"
export NDK_HOME=$ANDROID_HOME/ndk/28.2.13676358
rustup target add aarch64-linux-android armv7-linux-androideabi

# read these from a prompt or a private file, do not paste them into history
export SONARIUM_KEYSTORE_PATH=/path/to/sonarium-release.keystore
export SONARIUM_KEYSTORE_PASSWORD=...
export SONARIUM_KEY_ALIAS=sonarium
export SONARIUM_KEY_PASSWORD=...

corepack pnpm install --frozen-lockfile

corepack pnpm --filter @nuclearplayer/player tauri android build --apk \
  --target aarch64 armv7
```

if the keystore or any variable is missing, gradle builds unsigned instead of
failing. check the apk, never the log line.

the apk:

```sh
find packages/player/src-tauri/gen/android/app/build/outputs/apk \
  -name 'Sonarium-1.0.0-universalGithub-release.apk'
```

## artifact checks

set `BT` to the build-tools directory you used, for example
`$ANDROID_HOME/build-tools/36.0.0`.

```sh
APK=sonarium-1.0.0.apk

sha256sum -c "$APK.sha256"

"$BT/apksigner" verify --verbose --print-certs "$APK"
# Verifies, scheme v2 true, one signer
# certificate SHA-256: c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6

"$BT/aapt2" dump badging "$APK" | head -n 1
# versionCode='1000019' versionName='1.0.0'

unzip -l "$APK" | awk '{print $4}' | grep '^lib/' | cut -d/ -f2 | sort -u
# arm64-v8a
# armeabi-v7a

"$BT/zipalign" -c -P 16 -v 4 "$APK" | tail -n 1
# Verification successful

unzip -o -q "$APK" 'lib/arm64-v8a/*' -d /tmp/sonarium-abi
readelf -lW /tmp/sonarium-abi/lib/arm64-v8a/libapp_lib.so | grep LOAD
# Align must be 0x4000 for 16 kb pages
# $NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-readelf works too

jq -e '
  .schemaVersion == 1 and
  .product == "Sonarium" and
  .packageName == "com.sonarium.app" and
  .version == "1.0.0" and
  .versionCode == 1000019 and
  .tag == "v1.0.0" and
  .abis == ["arm64-v8a", "armeabi-v7a"] and
  .signerCertificateSha256 == "c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6"
' release-manifest.json

test "$(sha256sum "$APK" | cut -d' ' -f1)" = "$(jq -r .sha256 release-manifest.json)"
test "$(stat -c%s "$APK")" = "$(jq -r .sizeBytes release-manifest.json)"
jq -r .commit release-manifest.json   # equals the tag commit

gh attestation verify "$APK" --repo sonariumapp/sonarium
```

compare the gitcafe asset after the mirror publishes:

```sh
curl -s https://git.cafe/api/repos/sonariumapp/sonarium/releases/tags/v1.0.0 \
  | jq '.assets[] | {name, size, sha256}'
# apk only, sha256 must equal the github asset
```

## publish

the tag build creates a github draft and a gitcafe draft. publishing the
github release triggers `publish-gitcafe.yml`, which publishes the gitcafe
draft. before publishing, download the draft assets and run every check above.
after publishing, do not re-run the tag workflow.

## open gates

not done, not verified, do not claim them:

- no 1.0.0 apk has been built or published from any commit.
- no tag run has exercised the checksum, manifest or attestation steps.
- phone audit on a 1.0.0 build: home, library, search, playback, lockscreen,
  notification, background and low memory. not run.
- upgrade matrix: beta.9 to beta.10 to 1.0.0 in place, plus a fresh install.
  only the signer and versionCode chain were checked, not a device install.
- downgrade: the versionCode only moves up, so a rollback to beta.10 means
  uninstall. confirm the support note before publishing.
- usb dac: detection, hotplug and routing on hardware. not run.
- offline mode, encrypted backup restore and the plugin sandbox at runtime.
  unit tests exist, no 1.0.0 device run.
- fdroid build of the 1.0.0 recipe with both abis: replace the placeholder
  commit, then lint, readmeta and build `1000019`. not run.
- `cargo audit`: the javascript production tree is clean, the rust advisory
  database was not checked. run it at tag time.
- gitcafe still gets the apk only. the checksum and manifest are github only.
- the beta.10 tag is annotated and unsigned. decide whether `v1.0.0` should
  have a signed tag and record the verification command.
- key custody: the release key and its fingerprint are still only in the
  workflow secrets and this document. publish the fingerprint with 1.0.0.
