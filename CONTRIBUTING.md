# contributing

small, reviewable changes only - one logical change per pull request. split anything that grows into a story. read README.md first; it covers the project and how it builds.

## commits

we use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/).

format: `<type>(<scope>): <subject>`

`<scope>` is optional. keep subject short, present tense.

types:
- `feat`: new thing for users
- `fix`: bug fix
- `docs`: docs only
- `style`: formatting, no code behavior change
- `refactor`: code change, no feature/fix
- `test`: tests only
- `chore`: deps, tooling, cleanup

examples:
- `feat(player): add sleep timer`
- `fix(android): handle missing audio focus`
- `chore(deps): bump tauri`

sign off every commit (`git commit -s`): `Signed-off-by: Your Name <you@example.com>`.

bug fixes name what they fix: `Fixes: #123` or `Closes: #123`

## before opening anything

- run checks/tests relevant to your change and paste output in the pull request
- CI must be green before review - a green run on your machine is the start, not the finish
- no personal data anywhere
- keep it mobile-first, fast, and light

## know your code

know what every line does. if you can't explain it, don't send it.

basic linux/android dev basics expected: terminal, git, permissions, adb/android tooling. not an expert, but this app runs on other people's phones, so guessing isn't contributing.

reviewers here are people, not bots: expect to answer questions about your code, and don't open one you can't back up. unattended drive-by or bot PRs get closed.

## downstream builds, forks and packages

sonarium is AGPL-3.0-only. you may modify and redistribute it under that
license. the license covers the code; it does not give you the right to
present a modified build as the official sonarium app or to send its
users to us for support.

any modified build, fork, prebuilt APK or downstream package must:

- **have its own identity:** use a distinct package name, app name, launcher
  label, icon, application id and install path. do not reuse the sonarium
  name, logo or `com.sonarium.app`. if you keep the name, the build is not
  an official sonarium build and will not be linked or supported here.
- **mark itself as modified:** show a dated modification notice in the app
  (about screen or startup) and in the package metadata, naming who modified
  it. do not remove or hide that notice. ship the AGPL-3.0-only license text
  and the complete corresponding source for the exact build.
- **install separately:** do not conflict with, replace or overwrite the
  official sonarium package unless the user explicitly chooses to swap them.
- **install separately:** do not conflict with, replace or overwrite the
  official sonarium package unless the user explicitly chooses to swap them.
- **handle its own support:** route bugs to the fork's or package's own
  tracker and state clearly that sonarium does not support the build.
  modified-build reports sent to sonarium's tracker get closed and pointed
  back to this section.

official builds are only the ones published from this repository's release
workflow. anything else is a third-party build.

## help wanted

Sonarium needs more developers, testers and translators. See the website
[contributing guide](https://sonariumapp.github.io/docs/contributing/) for
areas that need help:
- Android/Kotlin, Rust/Tauri, React/TypeScript, packaging and release tooling
- device testing: Android 8.1/9, Android 15–17, Bluetooth/call and USB DAC
- translations: locale files live in `packages/i18n/src/locales`, with
  `crowdin.yml` configured for translation coordination. Native speakers are
  welcome to help own a locale; do not send bulk machine-translated files.
- docs, website and the community plugin/theme registries

Open an issue or comment on an existing one before starting a large change.

## ai / vibecoded contributions

no AI-agent contributions from new contributors. no vibecoded PRs. every change must be written and understood by the contributor personally. if you can't explain your code, don't send it.

## issues

use the bug report template with the diagnostics it asks for, minus anything personal. "it doesn't work" with no detail gets closed with a pointer back here.

behavior: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) (technical scope only, no politics, stay neutral).
