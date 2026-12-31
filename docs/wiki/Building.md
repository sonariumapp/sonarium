# building

build it yourself if you want. you need linux or mac or windows with
wsl not required, any of them works.

## prerequisites

- node 24+
- corepack (ships with node) for pnpm
- rust with the android targets
- jdk 21
- android sdk and ndk

rust android targets:

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
```

jdk 21 must be the active java for gradle. sdk manager and ndk install
through android studio or the command line tools.

## build

```bash
# deps
corepack pnpm install

# build apk
export ANDROID_HOME=/path/to/android-sdk
export ANDROID_SDK_ROOT=$ANDROID_HOME
export NDK_HOME=$ANDROID_HOME/ndk/28.2.13676358
corepack pnpm --filter @nuclearplayer/player tauri android build --apk
```

the apk lands in
`packages/player/src-tauri/gen/android/app/build/outputs/apk/` and is
named `Sonarium-<version>-<flavor>-<build>.apk`.

if the node tauri cli cannot load its native binding, the same build
works through cargo:

```bash
cd packages/player
cargo tauri android build --debug --apk
```

release builds are the default. pass `--debug` for a debug build, which is
signed with the debug keystore automatically. debug builds install fine and
behave the same.

## signing release builds

release apks are signed by gradle when the release signing environment
is present. the keystore and credentials are never committed. set:

```bash
export SONARIUM_KEYSTORE_PATH=/absolute/path/to/sonarium-release.keystore
export SONARIUM_KEYSTORE_PASSWORD=...
export SONARIUM_KEY_ALIAS=sonarium
export SONARIUM_KEY_PASSWORD=...
corepack pnpm --filter @nuclearplayer/player tauri android build --apk
```

if the keystore file or any variable is missing, the release build is
left unsigned instead of failing, so local and debug builds keep
working. verify a signed apk with:

```bash
"$ANDROID_HOME/build-tools/<version>/apksigner" verify --print-certs <apk>
```

for older unsigned artifacts, `generate-release` can still sign them
post-build. it reads the passphrase from stdin, never from argv.

keep your release keystore private and backed up. the debug keystore is
for development only, never ship a debug signed apk as a release.

## android version code

tauri derives `versionCode` from the semver version but ignores
prerelease suffixes, so `1.0.0-beta.1` and `1.0.0-beta.2` both got
`1000000`. `bundle.android.versionCode` in `tauri.conf.json` overrides
it. bump that value for every release and keep it above the last shipped
code; the gradle build fails if it is `1000000` or lower.

## notes

- first build is slow. gradle and cargo caches make the next ones fast
- if gradle complains about java, check `JAVA_HOME` points at jdk 21
- the webview bundles are built by turbo before the android build, the
  pnpm filter handles that
