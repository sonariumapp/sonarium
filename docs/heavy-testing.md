# heavy and debug testing

one script drives the phone through repeated rounds and writes a report:

```sh
python3 scripts/heavy-test.py --rounds 3 --cycles 5
```

it uses only `adb` and the python standard library. no app code or test
framework is imported.

## what a round does

- cold start via `am start -W`, with a startup budget
- repeated navigation: home, playlists, downloads, drawer, settings
- settings categories: plugins, themes, what's new, logs
- playlist and downloads screenshots
- now playing player/queue tabs
- playback and background/home round trip
- PSS and crash/ANR scan
- screenshots at every stage

the report is written to `/tmp/sonarium-heavy-<timestamp>/report.md` and
`report.json`, with screenshots in `screens/`.

## release and debug rounds

```sh
# release package, non-destructive
python3 scripts/heavy-test.py --rounds 3 --cycles 5

# debug package
python3 scripts/heavy-test.py \
  --package com.sonarium.app.debug \
  --install path/to/Sonarium-debug.apk \
  --rounds 3 --cycles 5
```

run at least three release rounds and three debug rounds before a release
candidate. keep the reports with the workstream.

## optional stress

```sh
# offline / airplane round (restored after)
python3 scripts/heavy-test.py --airplane

# random monkey events after each round
python3 scripts/heavy-test.py --monkey 300

# DESTRUCTIVE: wipe app data on a test device first
python3 scripts/heavy-test.py --fresh
```

`--fresh` clears downloads, playlists and settings. only use it on a test
device. `--airplane` toggles the radio and restores it in a `finally` block.

## limits still to add

the script currently covers navigation, playback state, memory and crashes.
the next fixtures belong here as they become testable:

- 500-track playlist scroll and reorder soak
- download queue with cancellation and failures
- low-storage and permission-denied paths
- USB DAC connect/disconnect
- encrypted backup create/restore
- malicious plugin fixture

do not mark a workstream green from this script alone. the matrix in
`../V1-TEST-MATRIX.md` is the release gate.
