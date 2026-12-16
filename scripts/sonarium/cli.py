"""Command line entry point shared by sonarium-light.py and sonarium-heavy.py."""

from __future__ import annotations

import argparse
import sys
from datetime import datetime, timezone

from . import SUITE_NAME
from .adb import AdbError, dump_json, list_devices
from .cdp import MissingDependencyError, ensure_websocket
from .suite import DEFAULT_PACKAGE, SonariumSuite

EPILOG = """\
examples:
  python3 scripts/sonarium-light.py
  /tmp/opencode/venv-android/bin/python3 scripts/sonarium-heavy.py --serial <serial> --screen-off

reports are written to /tmp/opencode/sonarium-scripts/<serial>-<profile>.json
requires adb and the Python websocket-client package (for WebView CDP).
"""


def build_parser(profile: str) -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="sonarium-light.py" if profile == "light" else "sonarium-heavy.py",
        description=(
            f"{SUITE_NAME}: {profile} Android playback/device torture profile."
        ),
        epilog=EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "serials",
        nargs="*",
        help="adb device serials; auto-detects connected devices when omitted",
    )
    parser.add_argument(
        "--serial",
        action="append",
        default=[],
        metavar="SERIAL",
        help="adb device serial (repeatable; combines with positional serials)",
    )
    parser.add_argument(
        "--package",
        default=DEFAULT_PACKAGE,
        help=f"Android package to drive (default: {DEFAULT_PACKAGE}; debug build "
        "with WebView CDP enabled is required)",
    )
    parser.add_argument(
        "--skip",
        action="append",
        default=[],
        metavar="TEST",
        help="skip a named test block (repeatable)",
    )
    if profile == "heavy":
        parser.add_argument(
            "--screen-off",
            action="store_true",
            help="opt in to screen-off media-key checks (auto-skipped by default "
            "to avoid secure PIN lockout)",
        )
    return parser


def _fallback_payload(serial: str, profile: str, package: str, error: object) -> dict:
    now = datetime.now(timezone.utc).isoformat()
    return {
        "suite": SUITE_NAME,
        "profile": profile,
        "serial": serial,
        "package": package,
        "startedAt": now,
        "finishedAt": now,
        "durationSeconds": 0,
        "passed": 0,
        "failed": 1,
        "skippedCount": 0,
        "checks": [],
        "failures": [f"fatal: {error}"],
        "skipped": [],
        "notes": [],
    }


def entrypoint(profile: str) -> int:
    parser = build_parser(profile)
    args = parser.parse_args()
    try:
        ensure_websocket()
    except MissingDependencyError as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    serials: list[str] = []
    for serial in [*args.serials, *args.serial]:
        if serial not in serials:
            serials.append(serial)
    if not serials:
        try:
            serials = list_devices()
        except AdbError as error:
            print(f"error: {error}", file=sys.stderr)
            return 2
        if not serials:
            print(
                "error: no Android device found (connect a device, enable USB "
                "debugging, and check `adb devices`); pass a serial to target one",
                file=sys.stderr,
            )
            return 2

    summaries: list[tuple[str, dict, object]] = []
    for serial in serials:
        print(f"\n=== {SUITE_NAME} :: {profile} :: {serial} ===", flush=True)
        suite = SonariumSuite(
            serial,
            profile,
            package=args.package,
            screen_off=bool(getattr(args, "screen_off", False)),
            skip=set(args.skip),
        )
        try:
            payload = suite.run()
        except KeyboardInterrupt:
            payload = _fallback_payload(serial, profile, args.package, "interrupted")
            dump_json(suite.result_path, payload)
            summaries.append((serial, payload, suite.result_path))
            print("interrupted", file=sys.stderr)
            continue
        except Exception as error:  # noqa: BLE001
            payload = _fallback_payload(serial, profile, args.package, error)
            dump_json(suite.result_path, payload)
            print(f"[FAIL] {serial}: fatal: {error}", flush=True)
        summaries.append((serial, payload, suite.result_path))
        status = "PASS" if payload.get("failed", 1) == 0 else "FAIL"
        print(
            f"\n[{status}] {serial}: {payload.get('passed', 0)} passed, "
            f"{payload.get('failed', 0)} failed, "
            f"{payload.get('skippedCount', 0)} skipped "
            f"({payload.get('durationSeconds', 0)}s) -> {suite.result_path}",
            flush=True,
        )
        for failure in payload.get("failures", []):
            print(f"  - {failure[:300]}", flush=True)

    all_ok = True
    print(f"\n{SUITE_NAME} summary ({profile}):", flush=True)
    for serial, payload, report_path in summaries:
        ok = payload.get("failed", 1) == 0
        all_ok = all_ok and ok
        print(
            f"  {'PASS' if ok else 'FAIL'} {serial}: "
            f"{payload.get('passed', 0)} passed, {payload.get('failed', 0)} failed, "
            f"{payload.get('skippedCount', 0)} skipped -> {report_path}",
            flush=True,
        )
    return 0 if all_ok else 1
