# release 1.0.6 checklist (draft, untagged)

**status: 1.0.6 is not tagged, version-bumped or released.** the current
published release is 1.0.5 (GitHub and GitCafe, 2026-12-16). all 1.0.6 work
stays on `dev` until the maintainer approves, bumps the version/versionCode
and tags it (use the 1.0.5 checklist as the historical release record).

## release automation changes on `dev`

- `.github/workflows/release-android.yml` calls `verify-release.yml` through
  `workflow_call` after the GitHub release is published, then calls
  `publish-gitcafe.yml` only if verification succeeded and `GITCAFE_TOKEN` was
  configured for the build. these jobs run only for `refs/tags/v*`; manual
  dispatch of `release-android.yml` still builds without uploading or
  publishing.
- this replaces relying on `release: published` events, which GitHub does not
  emit for releases published with `GITHUB_TOKEN`.
- `verify-release.yml` checks out the release tag ref (`inputs.tag`) and uses
  that tag for asset download, provenance source-ref, version and manifest
  checks. manual dispatch takes the same required tag input.
- `publish-gitcafe.yml` requires `GITCAFE_TOKEN` (fails loudly when missing)
  and takes the tag input. `scripts/publish-gitcafe-release.mjs` retries a
  missing GitCafe release 6 times at 10 second intervals, then exits non-zero
  with a clear error instead of silently succeeding. an already-published
  release remains an idempotent success.
- published assets are not replaced: the GitCafe draft upload still uses
  `GITCAFE_REPLACE_RELEASE=0`, verification only reads release assets, and
  tokens are checked for non-empty presence without printing them.

## F-Droid and fastlane

- the 1.0.5 recipe remains pinned to peeled `v1.0.5` commit
  `5130e5fff841e41cc1106f0a000d0a25f00bd3f7`, versionName `1.0.5`,
  versionCode `1000050`, `foss` flavor. 1.0.6 has no recipe entry, no fastlane
  changelog and no version bump until it is tagged.
- nothing has been submitted to F-Droid. no F-Droid build, `fdroid lint` or
  `fdroid readmeta` has been run (fdroidserver is not installed locally).
- `fdroid/fdroiddata-submission.md` embeds the same YAML as
  `fdroid/metadata/com.sonarium.app.yml`. the stale F-Droid 1.0.0-only claim
  in `docs/release-1.0.5-checklist.md` and the full-reproducibility wording in
  `docs/wiki/Installation.md` are updated; `docs/reproducible-builds.md`
  keeps the 1.0.5 pin and the 1.0.6 untagged/separate-lineage notes.
- `fastlane/metadata/android/en-US/full_description.txt` source URL points at
  the current GitCafe repository (GitHub mirror). changelogs are present for
  every released versionCode through `1000050` from `CHANGELOG.md`. real phone
  screenshots are still missing before any F-Droid submission MR.

## checks performed 2026-12-18

- local workflow/doc validation script over the repo working tree: 76 PASS,
  ALL CHECKS PASSED. covered YAML parse for 8 workflows plus
  `.github/actions/setup-js/action.yml`; reusable workflow wiring, tag checkout
  and role/repo guards; F-Droid recipe values, `v1.0.5^{}` commit match,
  `UpdateCheckData` regex extraction of `1000050`/`1.0.5`, embedded YAML byte
  match; 18 fastlane changelog files; stale-doc checks.
- `js-yaml` 4.3.2 parsed every workflow YAML, the setup-js action and
  `fdroid/metadata/com.sonarium.app.yml`.
- `bash -n` on 40 extracted workflow run blocks: 0 failures. the GitCafe token
  guard snippet was exercised with token present/missing and tag/non-tag runs.
- `node --check scripts/publish-gitcafe-release.mjs`: ok. mocked fetch checks:
  missing token exits 1, 404 retries 6 times then exits 1, draft publish POST
  succeeds, already-published release exits 0.
- not run: actionlint, shellcheck, `fdroid lint`/`readmeta`/`build`, a tag,
  workflow run, release or F-Droid submission. actual GitHub Actions evaluation
  of the reusable workflow calls and permissions is unverified until a run.

## before tagging 1.0.6 (when approved)

- bump version/versionCode in `tauri.conf.json`, `package.json`,
  `tauri.properties`, `CHANGELOG.md` and `sonarium-changelog.json`; add the
  fastlane changelog for the new versionCode; add the F-Droid build entry only
  after the peeled tag commit exists; run `pnpm lint:changelog` and the full
  release checklist.
- verify the tag commit, signed APK, checksum, manifest, ABI set, provenance
  and immutable assets after publish; do not replace published assets.
