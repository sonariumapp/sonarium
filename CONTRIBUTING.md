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

## ai / vibecoded contributions

no AI-agent contributions from new contributors. no vibecoded PRs. every change must be written and understood by the contributor personally. if you can't explain your code, don't send it.

## issues

use the bug report template with the diagnostics it asks for, minus anything personal. "it doesn't work" with no detail gets closed with a pointer back here.

behavior: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) (technical scope only, no politics, stay neutral).
