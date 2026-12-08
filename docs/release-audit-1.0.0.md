# release audit 1.0.0

audit date: 2026-12-09. tree: `dev` at `897d1136`. 1.0.0 has not shipped:
there is no `v1.0.0` tag, no 1.0.0 apk and no 1.0.0 release. values below are
what was measured, not what a future tag will produce.

this document records the dependency and license evidence, the plugin-seeding
fix, and the release gates that still need a tag. the pre-tag checklist is
[release-1.0.0-checklist.md](release-1.0.0-checklist.md).

## toolchain used for this audit

| component | value |
| --- | --- |
| node | `v24.22.3` |
| pnpm | `12.0.0` via `corepack pnpm` |
| rust | `cargo 1.100.1` / `rustc 1.100.1` |
| repo license | `AGPL-3.0-only` (`LICENSE`, root `package.json`, `src-tauri/Cargo.toml`) |

## dependency audit

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm audit --prod
```

result:

```text
No known vulnerabilities found
```

that is the production dependency tree only, matching what ships in the apk.
`pnpm audit` without `--prod` also covers build and test tooling; a clean dev
audit is not claimed here. no `cargo audit` run was recorded for this audit, so
the rust advisory database is an explicit open gate, not evidence.

## license summary

javascript production tree, from `corepack pnpm licenses list --prod`:

```sh
corepack pnpm licenses list --prod
```

244 packages. every license is permissive or a font/data license:

| license | packages |
| --- | --- |
| MIT | 197 |
| ISC | 16 |
| Apache-2.0 | 13 |
| MIT OR Apache-2.0 | 7 |
| OFL-1.1 (`@fontsource/*` fonts) | 3 |
| BSD-3-Clause | 3 |
| Apache-2.0 OR MIT (`@tauri-apps/api`) | 1 |
| MPL-2.0 (`lightningcss`) | 1 |
| Unlicense (`isbot`) | 1 |
| 0BSD (`tslib`) | 1 |
| MIT AND ISC (`victory-vendor`) | 1 |

rust dependency graph, reachable crates from a locked workspace metadata dump:

```sh
cd packages/player/src-tauri
cargo metadata --locked --format-version 1 > /tmp/cargo-metadata.json
```

796 reachable crates. the dominant licenses are `MIT OR Apache-2.0` (360),
`MIT` (182), `Apache-2.0 OR MIT` (90) and `MIT/Apache-2.0` (31). the rest are
permissive variants: ISC, BSD-2/3-Clause, Zlib, 0BSD, CC0-1.0, Unlicense,
Unicode-3.0, CDLA-Permissive-2.0 and `bzip2-1.0.6`.

the only copyleft license in the rust graph is MPL-2.0, on 7 crates:

```text
cssparser 0.37.0, cssparser 0.38.0, cssparser-macros 0.7.1,
dtoa-short 0.3.5, option-ext 0.2.0, selectors 0.38.0, selectors 0.41.0
```

notes that need to stay true at tag time:

- `r-efi 5.3.0` is dual/triple licensed `MIT OR Apache-2.0 OR LGPL-2.1-or-later`.
  the permissive option is used, so it is not an LGPL obligation.
- `libbz2-rs-sys 0.2.5` uses `bzip2-1.0.6`, a permissive bzip2 license, not GPL.
- `dlopen2_derive 0.4.1` declares a license file instead of an SPDX field; the
  file is the MIT license.
- no dependency is only available under GPL, AGPL, SSPL, EUPL, OSL, Commons
  Clause or a similar reciprocal license. the app's own AGPL-3.0-only license is
  the project license, not a dependency obligation.

re-run both listings after any dependency or lockfile change before the tag.

## plugin seeding (release hygiene)

the seed path was `seed-user-data` in `packages/player/src-tauri/Cargo.toml`:
it embedded a local, untracked `initial_user_data.zip` via `include_bytes!` and
unpacked it into the app data dir on first launch. that zip was the developer's
own data dir, including third-party plugins, so any apk built with
`--features seed-user-data` carried that seeded plugin state as first-launch
data. the feature was off by default and the zip is not in the repo, which is
why the release workflow did not use it; the risk was a local or test build
turning it on and later being mistaken for a clean release artifact.

the feature and its `INITIAL_USER_DATA_ZIP` / `seed_initial_user_data` code are
removed, so no build can embed a developer data dir. the intended default
plugin stack is unchanged: `packages/player/src/services/plugins/pluginDefaults.ts`
still seeds the six marketplace defaults on a fresh android install, and the
built-in providers/plugins are untouched.

## f-droid

`fdroid/metadata/com.sonarium.app.yml` now has a 1.0.0 build:

- `versionName: 1.0.0`, `versionCode: 1000019`
- both targets: `rustup target add aarch64-linux-android armv7-linux-androideabi`
  and `cargo tauri android build --apk --target aarch64 armv7 --flavor foss`
- `universalFoss` output path
- `CurrentVersion: 1.0.0`, `CurrentVersionCode: 1000019`
- beta.10 (`1000018`) and beta.9 (`1000017`) kept as historical entries

the 1.0.0 commit is a placeholder for the audit tree
`897d113632bb072a6e390e48766cc15da215bc4d`. it must be replaced with the tag
commit before submission:

```sh
git rev-parse v1.0.0^{}
# edit fdroid/metadata/com.sonarium.app.yml, replace the 1.0.0 commit
```

nothing has been submitted to fdroiddata. f-droid has not built or shipped
1.0.0, and f-droid signs with its own key, so its apk is a separate install
lineage, not an upgrade over the github apk. do not describe it as shipped.

`fdroid/fdroiddata-submission.md` still embeds the older beta.9 recipe. use
`fdroid/metadata/com.sonarium.app.yml` as the source of truth and refresh that
document before opening the submission MR.

## remaining gates

these are not done and must not be claimed:

- **tag**: no `v1.0.0` tag exists. decide whether to tag `dev` directly or
  merge to `master` first, then tag.
- **f-droid**: replace the placeholder commit, run `fdroid lint` and
  `fdroid readmeta`, and run a buildserver build of `1000019`. no f-droid
  build of the 1.0.0 recipe has been run.
- **reproducible build**: byte-identical output is not promised. the gate is
  the verifiable chain: same commit, `Cargo.lock`, `pnpm-lock.yaml`, toolchain,
  versionName, versionCode, abi set and signer certificate. no 1.0.0 rebuild
  comparison has been done.
- **attestation**: the workflow has `actions/attest-build-provenance@v2`, but
  no 1.0.0 apk exists to attest. beta.10 has no attestation, checksum file or
  manifest. the 1.0.0 tag is the first run that will exercise this path.
- **rust advisories**: `cargo audit` was not run. javascript advisories are
  clean only for the production tree.
- **device**: no 1.0.0 build has been installed. upgrade matrix, offline mode,
  plugin sandbox at runtime, usb dac and the heavy/debug rounds are open.

## exact commands at tag time

run from a clean checkout of the tag:

```sh
git fetch --tags
git checkout v1.0.0
git rev-parse HEAD
# must equal the 1.0.0 commit in fdroid/metadata/com.sonarium.app.yml and
# .commit in release-manifest.json

corepack pnpm install --frozen-lockfile
corepack pnpm audit --prod
corepack pnpm licenses list --prod

cd packages/player/src-tauri
cargo metadata --locked --format-version 1 > /tmp/cargo-metadata.json
cargo audit
cd ../..
```

f-droid metadata:

```sh
# after replacing the placeholder commit with the tag commit:
fdroid lint com.sonarium.app
fdroid readmeta
fdroid build com.sonarium.app:1000019
```

the audit-time YAML parse used the `yaml` package from the pnpm store and
asserted the 1.0.0 versionCode, both targets, the `universalFoss` output and
the beta.10/beta.9 history. `fdroid lint` is the release-time parser of record.

signed release build and artifact checks:

```sh
export ANDROID_HOME=/path/to/android-sdk
export ANDROID_SDK_ROOT=$ANDROID_HOME
export NDK_HOME=$ANDROID_HOME/ndk/28.2.13676358
rustup target add aarch64-linux-android armv7-linux-androideabi

export SONARIUM_KEYSTORE_PATH=/path/to/sonarium-release.keystore
export SONARIUM_KEYSTORE_PASSWORD=...
export SONARIUM_KEY_ALIAS=sonarium
export SONARIUM_KEY_PASSWORD=...

corepack pnpm --filter @nuclearplayer/player tauri android build --apk \
  --target aarch64 armv7

APK=sonarium-1.0.0.apk
sha256sum -c "$APK.sha256"
"$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --verbose --print-certs "$APK"
"$ANDROID_HOME/build-tools/36.0.0/aapt2" dump badging "$APK" | head -n 1
unzip -l "$APK" | awk '{print $4}' | grep '^lib/' | cut -d/ -f2 | sort -u
"$ANDROID_HOME/build-tools/36.0.0/zipalign" -c -P 16 -v 4 "$APK" | tail -n 1

jq -e '
  .version == "1.0.0" and
  .versionCode == 1000019 and
  .tag == "v1.0.0" and
  .abis == ["arm64-v8a", "armeabi-v7a"] and
  .signerCertificateSha256 == "c246983b70bf9958620ee8c2c4432d37909bdb63980ef600652831c3ced349d6"
' release-manifest.json
test "$(sha256sum "$APK" | cut -d' ' -f1)" = "$(jq -r .sha256 release-manifest.json)"
test "$(stat -c%s "$APK")" = "$(jq -r .sizeBytes release-manifest.json)"

gh attestation verify "$APK" --repo sonariumapp/sonarium
```
