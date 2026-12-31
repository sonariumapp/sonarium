# installation

## apk from releases

the current published release is 1.0.9 (2026-12-31). 1.0.10 is in progress
on dev and has not been tagged or released.

get the apk from
[GitCafe releases](https://git.cafe/sonariumapp/sonarium/releases), mirrored on
[GitHub](https://github.com/sonariumapp/sonarium/releases).

1. download the apk
2. open it. android will ask to allow installs from your browser or
   file manager. grant it once
3. install

universal apk, arm64-v8a and armeabi-v7a. arm64 phones use the arm64 slice,
the app is fat but installs fine either way.

ponydroidos r on kyocera gratina kyf42: see
[PonyDroidOS R and KYF42](../ponydroidos.md) for keypad controls, adaptive
layout, outer screen metadata, and testing.

if your file manager refuses, rename the download so it ends in .apk.
some browsers rename it.

verify it first if you want. see [[faq]] and [[trust]].

## supported android

android 8.1 (api 27) is the floor. the apk is compiled with `minSdk 27` and
the oreo paths (notification channel, foreground service start, legacy storage
export) are guarded in code. there is no oreo hardware in the test lab, so
treat android 8.1 as built-and-audited but not device-proven; a report from an
8.1 device is welcome. android 9 through 17 are expected to work; the current
test phone runs android 17.

keep android system webview updated. the ui uses modern css (`oklch`,
`color-mix`, `dvh`, `:has`) and needs chromium 111 or newer in the webview.
older webviews will render wrong colours or refuse some layouts. low-end and
older devices get automatic device-tier limits (performance mode, reduced
work, smaller artwork and widget bitmaps, lower cache budgets); see
[performance.md](../performance.md).

## android 13+ and miui / hyperos

- notifications: on android 13+, notification permission is requested from the
  ui when needed instead of at startup. a denied permission does not stop
  playback, but it can hide notification controls; the Downloads drawer shows
  the state and opens app notification settings
- local music: the audio permission is requested only when you tap Scan for
  local music; android 13+ uses `READ_MEDIA_AUDIO`, while older versions use the
  capped storage permission
- xiaomi / redmi / poco: the Downloads drawer shows the Xiaomi battery guide
  row (MIUI/HyperOS detection) with Autostart settings, Battery settings and
  notification/app-details shortcuts, plus built-in fallback steps when strict
  offline is on or the guide fetch fails
- these 1.0.10 changes have been reviewed in code and covered by unit helpers
  only; a Redmi Note 10S / MIUI 14 hardware run is still required (steps in
  [miui14.md](../miui14.md))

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

## komi store

[Komi Store](https://komistore.app) indexes public GitHub repositories with
published releases automatically. Sonarium's public GitHub mirror publishes
the signed APK with every release, so it is eligible without a manual
submission. search for Sonarium in Komi Store or add
`https://github.com/sonariumapp/sonarium` as a repository. the release
workflow also pings Komi Store to refresh its index after verification.

Komi Store serves the same signed release APK from GitHub, so it shares the
same signing lineage and updates install over GitHub/GitCafe/Obtanium builds
without uninstalling. no special account is needed.

## holomarket

tagged releases are submitted to
[HoloMarket](https://neotica.id/holomarket) after upload and verification.
every build is reviewed by a HoloMarket owner before it appears in the store,
and the APK is the same signed release build from GitHub. updates install over
the GitHub/GitCafe release build without uninstalling because the signing key
is the same. 1.0.9 was published after moderation; a future tag starts a new
moderation submission. it is a third-party store; Sonarium has no account
integration with it.

## f-droid

not there yet. an f-droid recipe with entries through 1.0.9 is prepared in the
repository, but nothing has been submitted or built. 1.0.10 metadata is not
updated yet because it is not tagged. f-droid builds everything from source and
signs with its own key, so its apk is a separate install lineage from the
GitHub/GitCafe release apk: switching requires uninstalling and reinstalling.
byte-identical reproducible builds are not achieved or verified yet. no date
promised.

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

internet, unless you only play local files. with network available the app
seeds its default plugin stack on first launch on android (youtube,
soundcloud, metadata, artwork and dashboard plugins). android uses its
built-in native youtube resolver; no separate yt-dlp helper is downloaded on
android. see [[playback]].
