# release 1.0.5 checklist

**status: preparation only — 1.0.5 has not been tagged or released.**
`master` remains 1.0.4 and published 1.0.4 assets are untouched.

Planned version: `1.0.5`, Android `versionCode 1000050` (previous shipped
`1.0.4` was `1000040` in `packages/player/src-tauri/tauri.conf.json`).

## version and changelog

- [ ] `packages/player/src-tauri/tauri.conf.json` `version` is `1.0.5` and
      `bundle.android.versionCode` is `1000050`.
- [ ] `packages/player/package.json` `version` is `1.0.5`.
- [ ] `CHANGELOG.md` and `packages/player/sonarium-changelog.json` both cover
      1.0.5 and pass `pnpm lint:changelog`.
- [ ] `docs/wiki/` and `README.md` screenshots/text match the final tree.

## pre-tag gates

- [x] `dev` is clean, pushed, and audited at the chosen release commit (`5d0c8a90` + follow-up plugin compatibility/screenshot commit).
- [ ] Decide where the release tag points. Do **not** tag `master` while it
      still carries 1.0.4 config. Either merge the reviewed `dev` commit into
      `master` first or tag the reviewed `dev` commit directly; the release
      workflow checks the tag against `tauri.conf.json` version.
- [ ] `git rev-parse v1.0.5^{}` and `git merge-base --is-ancestor` confirm the
      tag commit before/after tagging.
- [ ] No published 1.0.4 asset is replaced (published releases are immutable;
      this is the first release after the no-replacement rule was recorded).
- [ ] Release notes mention the honest limits below.

## quality gates

- [ ] JS suite: `pnpm test` (all packages), `pnpm type-check`, `pnpm lint`,
      `pnpm lint:changelog`.
- [ ] Rust: `cargo test --manifest-path packages/player/src-tauri/Cargo.toml --lib`.
- [ ] Android debug build succeeds (local `pnpm tauri android build --debug
      --apk --target aarch64` or `pnpm build:android -- --debug`); CI Android
      debug build job passes.
- [ ] Kotlin unit tests pass (including `MonochromeChallengeTest`).
- [ ] Release build (when explicitly approved) is signed with the Sonarium
      release key, checksum/manifest match, and provenance attestation
      verifies with `gh attestation verify --signer-workflow
      .github/workflows/release-android.yml`.

## device torture gates

Run the Sonarium scripts (`docs/device-testing.md`) on every available test
phone with media volume kept low (0–1/15):

```sh
/tmp/opencode/venv-android/bin/python3 scripts/sonarium-light.py
/tmp/opencode/venv-android/bin/python3 scripts/sonarium-heavy.py
```

- [x] OnePlus Nord N10 5G (Android 17): light **35/35**, heavy **72/0**
      (1 skipped: secure PIN keyguard screen-off) at 1.0.5 debug; backup
      restore via Preferences UI, wrong-passphrase rejection, force-stop
      position resume, notification and token auth probe passed.
- [x] Samsung S26 (Android 17): latest debug APK installed; light **35/35**,
      heavy **72/0** (1 skipped: screen-off opt-in), volume 0/15; backup
      restore, wrong-passphrase rejection, force-stop resume, notifications and
      token auth probe passed.
- [x] Tokenized stream proxy checks pass on Nord: missing/wrong token `403`,
      valid token route `404`/`400`; streaming playback through the proxy and
      local-file playback from `downloads/sonarium-torture.wav` verified
      (native Media3 PLAYING, audio started, position advancing).
- [ ] Backup restore through real Preferences UI stops old native playback,
      reloads cleanly, and pause/resume still work.
- [ ] Force-stop/restart restores position for the same item only.
- [ ] Notification MediaStyle and media-key/background/app-switch checks pass.
- [ ] Bluetooth/call matrix recorded separately (LDAC/AVRCP already verified
      on S26 earlier; Nord earbud pairing and call matrix remain pending).
- [ ] Android 8.1/9 emulator/device pass or release copy keeps the compatibility
      claim explicitly static-only/pending.
- [ ] Android 15–17 UI checks (insets, predictive back, foldable/large screen,
      notification permission denied, OEM battery savers).

## screenshots

- [x] Captured fresh 1.0.5 premium set on Nord using Tool - Fear Inoculum
      (now playing, lyrics, queue, stream picker/wrong-version, album, DSP/EQ,
      Hide Slop settings, backup panel); resized copies in
      `assets/screenshots/` and README updated; originals in
      `_internal/screenshots-review/v1.0.5-premium/`.

## known limits to keep out of release claims

- Android output remains non-exclusive/Android-mixer; no bit-perfect claim.
- UAPP-style exclusive USB audio is a separate future transport.
- Plugin phase 1 still evaluates in-realm and therefore CSP keeps
  `unsafe-eval`/`wasm-unsafe-eval` until the phase 2 worker host lands.
- MicroG signature spoofing is an external platform dependency; not shipped
  by Sonarium.
- No in-app updater or app-store distribution.
