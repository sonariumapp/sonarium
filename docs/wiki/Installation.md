# installation

## apk from releases

get the apk from
[GitCafe releases](https://git.cafe/sonariumapp/sonarium/releases), mirrored on
[GitHub](https://github.com/sonariumapp/sonarium/releases).

1. download the apk
2. open it. android will ask to allow installs from your browser or
   file manager. grant it once
3. install

universal apk, arm64-v8a and armeabi-v7a. arm64 phones use the arm64 slice,
the app is fat but installs fine either way.

if your file manager refuses, rename the download so it ends in .apk.
some browsers rename it.

verify it first if you want. see the
[[faq]].

## upgrading from the early betas

beta.1 was signed with an android debug key and beta.2 was unsigned.
from beta.3 on, every release is signed with the sonarium release key.
android sees that as a different app than beta.1, so uninstall beta.1
first, then install beta.3. after that, every future release upgrades
in place with no uninstall.

## obtainium

add `https://github.com/sonariumapp/sonarium` in
[obtainium](https://obtainium.imranr.dev/). it tracks the latest signed
apk from github releases and updates it in place. if a build is ever
published as a pre-release, enable "include prereleases". no account,
no play store.

the release apk is signed with the sonarium release key, so updates
install over the previous build. if you installed an early beta signed
with a different key, uninstall it once first.

## f-droid

not there yet. we want it on f-droid eventually. f-droid builds
everything from source which means the build has to be fully
reproducible from their infra first. no date promised.

## grapheneos

works. use the usual "install unknown apps" permission per app.
grapheneos users: nothing special beyond the sideload permission.
no accessibility service or exotic permissions needed.

## lineageos

works. nothing special required. microg is irrelevant here since we
use no google services.

## waydroid

expected to work, it is just an app in a container. treat it as
untested and unsupported until someone reports otherwise.

## what it needs at first run

internet, unless you only play local files. on first streaming use the
app fetches its yt-dlp helper binary into its private data dir. see
[[playback]].
