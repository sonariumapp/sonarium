#!/usr/bin/env python3
"""Repeatable startup time and PSS/memory benchmark for Sonarium on Android.

Uses only adb and the Python standard library. Works with phones and an
attached emulator. It measures cold start, warm resume, time to the WebView's
content-ready marker and idle process PSS/RSS (all processes named under the
app package, including the WebView sandbox when it follows the package name).

Examples:
  python3 scripts/perf-benchmark.py --serial 3b9e5721 --label nord-before
  python3 scripts/perf-benchmark.py --serial RFGL718660Y --rounds 5 --label s26-1.0.6
  python3 scripts/perf-benchmark.py --serial 3b9e5721 --baseline /tmp/opencode/sonarium-perf/3b9e5721-nord-before.json
  python3 scripts/perf-benchmark.py --package com.sonarium.app.debug --debug --rounds 3

Reports are written to /tmp/opencode/sonarium-perf/<serial>-<label>.json and
.md by default. Do not compare debug builds with release builds, and mark any
number that did not come from a real device as emulator-only.
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_PACKAGE = "com.sonarium.app"
DEFAULT_OUT_DIR = Path("/tmp/opencode/sonarium-perf")
VOLUME_STREAM_MEDIA = 3
VOLUME_MAX_LOW = 1
SUMMARY_KEYS = [
    "coldStartMs",
    "warmStartMs",
    "contentReadyMs",
    "idlePssKb",
    "totalPssKb",
    "totalRssKb",
]


class BenchmarkError(RuntimeError):
    pass


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def slug(value: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_.-]+", "-", value.strip()).strip("-")
    return cleaned or "perf"


def parse_start_output(output: str) -> dict:
    status = re.search(r"Status:\s*(\S+)", output)
    launch_state = re.search(r"LaunchState:\s*(\S+)", output)
    total_time = re.search(r"TotalTime:\s*(\d+)", output)
    wait_time = re.search(r"WaitTime:\s*(\d+)", output)
    # Android 17 can print WaitTime without TotalTime; both are ms wall-clock
    # launch durations, so fall back to WaitTime instead of failing the run.
    start_time = total_time or wait_time
    if not start_time:
        raise BenchmarkError(
            "could not read TotalTime or WaitTime from `am start -W` output:\n"
            f"{output.strip()}"
        )
    status_value = status.group(1) if status else "unknown"
    if status_value.lower() not in {"ok", "unknown"}:
        raise BenchmarkError(
            f"`am start -W` returned Status: {status_value}\n{output.strip()}"
        )
    return {
        "status": status_value,
        "launchState": launch_state.group(1) if launch_state else None,
        "totalTimeMs": int(start_time.group(1)),
        "waitTimeMs": int(wait_time.group(1)) if wait_time else None,
        "totalTimeSource": "TotalTime" if total_time else "WaitTime",
    }


def summarize(values: list[int]) -> dict | None:
    if not values:
        return None
    median = statistics.median(values)
    if isinstance(median, float) and median.is_integer():
        median = int(median)
    elif isinstance(median, float):
        median = round(median, 1)
    return {
        "count": len(values),
        "min": min(values),
        "median": median,
        "max": max(values),
    }


class AdbBench:
    def __init__(self, serial: str, args: argparse.Namespace) -> None:
        self.serial = serial
        self.args = args
        self.adb = ["adb", "-s", serial]
        self._check_device()
        self.package = self._resolve_package(args.package, args.debug)
        self.component = self._resolve_component(self.package)
        self.device = self._device_info()
        self.app = self._package_info()
        self.volume_before = self._media_volume()
        if (
            self.volume_before is not None
            and self.volume_before > VOLUME_MAX_LOW
        ):
            self._lower_volume(VOLUME_MAX_LOW)
            time.sleep(0.3)
        self.volume_after = self._media_volume()
        self.stay_on_before: str | None = None

    # ---- adb primitives -------------------------------------------------
    def run(
        self,
        command: list[str],
        timeout: int = 60,
    ) -> subprocess.CompletedProcess[str]:
        try:
            result = subprocess.run(
                command,
                capture_output=True,
                text=True,
                timeout=timeout,
                check=False,
            )
        except subprocess.TimeoutExpired as error:
            raise BenchmarkError(
                f"timeout after {timeout}s: {' '.join(command)}"
            ) from error
        except FileNotFoundError as error:
            raise BenchmarkError(
                "adb not found; install platform-tools or set PATH"
            ) from error
        return result

    def shell(self, *args: str, timeout: int = 60) -> str:
        result = self.run(
            [*self.adb, "shell", *args],
            timeout=timeout,
        )
        if result.returncode != 0:
            raise BenchmarkError(
                f"adb shell {' '.join(args)} failed ({result.returncode}): "
                f"{result.stderr.strip() or result.stdout.strip()}"
            )
        return result.stdout

    def _check_device(self) -> None:
        result = self.run([*self.adb, "get-state"], timeout=30)
        if result.returncode != 0 or result.stdout.strip() != "device":
            detail = result.stderr.strip() or result.stdout.strip()
            raise BenchmarkError(
                f"device {self.serial} is not in state 'device': {detail or 'offline'}"
            )

    def _resolve_package(self, requested: str, debug: bool) -> str:
        package = requested.strip()
        if debug and not package.endswith(".debug"):
            package = f"{package}.debug"
        packages = self.shell("pm", "list", "packages")
        installed = {
            line.split("package:", 1)[1].strip()
            for line in packages.splitlines()
            if line.startswith("package:")
        }
        if package not in installed:
            hint = ""
            if (
                package == DEFAULT_PACKAGE
                and f"{DEFAULT_PACKAGE}.debug" in installed
            ):
                hint = " (debug build is installed; pass --debug)"
            raise BenchmarkError(
                f"package {package} is not installed on {self.serial}{hint}"
            )
        return package

    def _resolve_component(self, package: str) -> str:
        output = self.shell(
            "cmd",
            "package",
            "resolve-activity",
            "--brief",
            "-c",
            "android.intent.category.LAUNCHER",
            package,
            timeout=30,
        )
        for line in reversed(output.strip().splitlines()):
            if "/" in line and "package=" not in line:
                return line.strip()
        base_package = (
            package[: -len(".debug")] if package.endswith(".debug") else package
        )
        return f"{package}/{base_package}.MainActivity"

    def getprop(self, key: str) -> str | None:
        value = self.shell("getprop", key, timeout=15).strip()
        return value or None

    def _device_info(self) -> dict:
        return {
            "serial": self.serial,
            "manufacturer": self.getprop("ro.product.manufacturer"),
            "model": self.getprop("ro.product.model"),
            "androidRelease": self.getprop("ro.build.version.release"),
            "sdk": self.getprop("ro.build.version.sdk"),
            "fingerprint": self.getprop("ro.build.fingerprint"),
        }

    def _package_info(self) -> dict:
        output = self.shell("dumpsys", "package", self.package, timeout=60)
        version_name = re.search(r"versionName=(\S+)", output)
        version_code = re.search(r"versionCode=(\d+)", output)
        last_update = re.search(r"lastUpdateTime=([^\n]+)", output)
        return {
            "package": self.package,
            "versionName": version_name.group(1) if version_name else None,
            "versionCode": int(version_code.group(1)) if version_code else None,
            "lastUpdateTime": last_update.group(1).strip() if last_update else None,
        }

    def _media_volume(self) -> int | None:
        output = self.shell(
            "cmd",
            "media_session",
            "volume",
            "--stream",
            str(VOLUME_STREAM_MEDIA),
            "--get",
            timeout=15,
        )
        match = re.search(r"volume is (\d+)", output, re.IGNORECASE)
        return int(match.group(1)) if match else None

    def _lower_volume(self, level: int) -> None:
        self.shell(
            "cmd",
            "media_session",
            "volume",
            "--stream",
            str(VOLUME_STREAM_MEDIA),
            "--set",
            str(level),
            timeout=15,
        )

    def wake(self) -> None:
        try:
            self.shell("input", "keyevent", "KEYCODE_WAKEUP", timeout=15)
            self.shell("wm", "dismiss-keyguard", timeout=15)
        except BenchmarkError:
            pass

    def clear_logcat(self) -> None:
        self.run([*self.adb, "logcat", "-c"], timeout=30)

    def logcat(self) -> str:
        result = self.run([*self.adb, "logcat", "-d", "-v", "brief"], timeout=60)
        return result.stdout

    def force_stop(self) -> None:
        self.shell("am", "force-stop", self.package, timeout=30)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            pid = self.package_pids()
            if not pid:
                break
            time.sleep(0.15)
        time.sleep(0.5)

    def start_activity(self) -> tuple[dict, str]:
        result = self.run(
            [
                *self.adb,
                "shell",
                "am",
                "start",
                "-W",
                "-n",
                self.component,
            ],
            timeout=90,
        )
        combined = f"{result.stdout}\n{result.stderr}"
        if result.returncode != 0:
            raise BenchmarkError(
                f"`am start -W -n {self.component}` failed: {combined.strip()}"
            )
        return parse_start_output(combined), combined

    def wait_content_ready(
        self,
        launched_at: float,
        timeout: float,
    ) -> int | None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if "sonarium:content-ready" in self.logcat():
                return int((time.monotonic() - launched_at) * 1000)
            time.sleep(0.15)
        return None

    def package_pids(self) -> list[tuple[int, str]]:
        output = self.shell("ps", "-A", "-o", "PID,NAME", timeout=30)
        found: list[tuple[int, str]] = []
        for line in output.splitlines():
            parts = line.strip().split(None, 1)
            if len(parts) != 2 or not parts[0].isdigit():
                continue
            pid = int(parts[0])
            name = parts[1].strip()
            if name == self.package or name.startswith(f"{self.package}:"):
                found.append((pid, name))
        return found

    def meminfo(self, pid: int) -> dict:
        output = self.shell("dumpsys", "meminfo", str(pid), timeout=90)
        pss = re.search(r"TOTAL PSS:\s*(\d+)", output)
        rss = re.search(r"TOTAL RSS:\s*(\d+)", output)
        if not pss:
            pss = re.search(r"^\s*TOTAL\s+(\d+)", output, re.MULTILINE)
        return {
            "pssKb": int(pss.group(1)) if pss else None,
            "rssKb": int(rss.group(1)) if rss else None,
        }

    def measure_memory(self) -> dict:
        pids = self.package_pids()
        processes = []
        for pid, name in pids:
            info = self.meminfo(pid)
            processes.append(
                {
                    "pid": pid,
                    "name": name,
                    "role": "app" if name == self.package else "sandbox",
                    "pssKb": info["pssKb"],
                    "rssKb": info["rssKb"],
                }
            )
        app_process = next(
            (process for process in processes if process["role"] == "app"),
            None,
        )
        pss_values = [p["pssKb"] for p in processes if p["pssKb"] is not None]
        rss_values = [p["rssKb"] for p in processes if p["rssKb"] is not None]
        return {
            "processes": processes,
            "idlePssKb": app_process["pssKb"] if app_process else None,
            "totalPssKb": sum(pss_values) if pss_values else None,
            "totalRssKb": sum(rss_values) if rss_values else None,
        }

    def set_stay_on(self, enabled: bool) -> None:
        try:
            value = "true" if enabled else "false"
            self.shell("svc", "power", "stayon", value, timeout=15)
        except BenchmarkError:
            pass

    def restore_stay_on(self) -> None:
        if self.stay_on_before is not None:
            try:
                if re.fullmatch(r"\d+", self.stay_on_before):
                    self.shell(
                        "settings",
                        "put",
                        "global",
                        "stay_on_while_plugged_in",
                        self.stay_on_before,
                        timeout=15,
                    )
                else:
                    self.set_stay_on(False)
            except BenchmarkError:
                pass

    # ---- benchmark rounds -------------------------------------------------
    def run_round(self, number: int) -> dict:
        self.force_stop()
        self.wake()
        self.clear_logcat()
        launched_at = time.monotonic()
        cold, _ = self.start_activity()
        content_ms = self.wait_content_ready(
            launched_at,
            self.args.startup_timeout,
        )
        time.sleep(self.args.settle_seconds)
        memory = self.measure_memory()

        self.shell("input", "keyevent", "KEYCODE_HOME", timeout=15)
        time.sleep(1.0)
        self.wake()
        warm, _ = self.start_activity()

        return {
            "round": number,
            "coldStartMs": cold["totalTimeMs"],
            "coldWaitMs": cold["waitTimeMs"],
            "coldLaunchState": cold["launchState"],
            "coldTotalTimeSource": cold["totalTimeSource"],
            "contentReadyMs": content_ms,
            "warmStartMs": warm["totalTimeMs"],
            "warmWaitMs": warm["waitTimeMs"],
            "warmLaunchState": warm["launchState"],
            "warmTotalTimeSource": warm["totalTimeSource"],
            "idlePssKb": memory["idlePssKb"],
            "totalPssKb": memory["totalPssKb"],
            "totalRssKb": memory["totalRssKb"],
            "processes": memory["processes"],
        }

    def execute(self, label: str | None, baseline: dict | None) -> dict:
        self.stay_on_before = (
            self.shell(
                "settings",
                "get",
                "global",
                "stay_on_while_plugged_in",
                timeout=15,
            ).strip()
            or None
        )
        self.set_stay_on(True)
        rounds: list[dict] = []
        checks: list[dict] = []
        failures: list[str] = []
        try:
            for number in range(1, self.args.rounds + 1):
                print(
                    f"[{self.serial}] round {number}/{self.args.rounds}",
                    flush=True,
                )
                result = self.run_round(number)
                rounds.append(result)
                print(
                    f"  cold={result['coldStartMs']}ms "
                    f"warm={result['warmStartMs']}ms "
                    f"content={result['contentReadyMs']}ms "
                    f"pss={result['totalPssKb']}kB",
                    flush=True,
                )

            summary = {
                key: summarize(
                    [
                        int(round_data[key])
                        for round_data in rounds
                        if isinstance(round_data.get(key), (int, float))
                    ]
                )
                for key in SUMMARY_KEYS
            }

            limit_flags = [
                ("coldStartMs", "max_cold_start_ms", "max cold start milliseconds"),
                ("warmStartMs", "max_warm_start_ms", "max warm start milliseconds"),
                (
                    "contentReadyMs",
                    "max_content_ready_ms",
                    "max content-ready milliseconds",
                ),
                ("idlePssKb", "max_idle_pss_kb", "max app process PSS kB"),
                ("totalPssKb", "max_total_pss_kb", "max total package PSS kB"),
            ]
            for key, arg_name, label_text in limit_flags:
                limit = getattr(self.args, arg_name)
                value = summary[key]["median"] if summary[key] else None
                if limit is None or value is None:
                    continue
                ok = value <= limit
                checks.append(
                    {
                        "name": label_text,
                        "ok": ok,
                        "value": value,
                        "limit": limit,
                        "metric": key,
                    }
                )
                if not ok:
                    failures.append(
                        f"{key} median {value} exceeds budget {limit}"
                    )
                print(
                    f"[{'PASS' if ok else 'FAIL'}] {label_text}: "
                    f"{value} (limit {limit})"
                )

            if baseline is not None:
                baseline_summary = baseline.get("summary") or {}
                percent = self.args.max_regression_percent
                for key in SUMMARY_KEYS:
                    current = summary[key]["median"] if summary[key] else None
                    previous_entry = baseline_summary.get(key)
                    previous = (
                        previous_entry.get("median")
                        if isinstance(previous_entry, dict)
                        else None
                    )
                    if current is None or previous is None or previous <= 0:
                        continue
                    delta = current - previous
                    delta_percent = (delta / previous) * 100
                    ok = delta_percent <= percent
                    checks.append(
                        {
                            "name": f"regression vs baseline: {key}",
                            "ok": ok,
                            "value": current,
                            "baseline": previous,
                            "deltaPercent": round(delta_percent, 2),
                            "limitPercent": percent,
                            "metric": key,
                        }
                    )
                    if not ok:
                        failures.append(
                            f"{key} regressed {delta_percent:.1f}% over baseline "
                            f"(limit {percent:.1f}%)"
                        )
                    print(
                        f"[{'PASS' if ok else 'FAIL'}] regression vs baseline {key}: "
                        f"{delta_percent:+.1f}% (limit +{percent:.1f}%)"
                    )

            missing_content = [
                round_data["round"]
                for round_data in rounds
                if round_data["contentReadyMs"] is None
            ]
            if missing_content:
                message = (
                    "content-ready marker was not observed in round(s) "
                    + ", ".join(str(number) for number in missing_content)
                )
                print(f"[WARN] {message}")
            else:
                message = None

            report = {
                "schemaVersion": 1,
                "tool": "scripts/perf-benchmark.py",
                "generatedAt": now_iso(),
                "label": label,
                "serial": self.serial,
                "device": self.device,
                "package": self.package,
                "app": self.app,
                "settings": {
                    "rounds": self.args.rounds,
                    "settleSeconds": self.args.settle_seconds,
                    "startupTimeoutSeconds": self.args.startup_timeout,
                    "mediaVolumeBefore": self.volume_before,
                    "mediaVolumeAfter": self.volume_after,
                    "baseline": self.args.baseline,
                    "maxRegressionPercent": self.args.max_regression_percent,
                },
                "rounds": rounds,
                "summary": summary,
                "checks": checks,
                "failures": failures,
                "warnings": [message] if message else [],
            }
            self.write_reports(report, label)
            return report
        finally:
            self.restore_stay_on()

    def write_reports(self, report: dict, label: str | None) -> None:
        out_dir = Path(self.args.out_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        suffix = slug(label) if label else "perf"
        json_path = out_dir / f"{slug(self.serial)}-{suffix}.json"
        md_path = out_dir / f"{slug(self.serial)}-{suffix}.md"
        report["reportPaths"] = {
            "json": str(json_path),
            "markdown": str(md_path),
        }
        json_path.write_text(json.dumps(report, indent=2) + "\n")

        device = report["device"]
        app = report["app"]
        lines = [
            "# Sonarium performance benchmark",
            "",
            f"- device: {device.get('manufacturer') or ''} {device.get('model') or ''} "
            f"(serial `{self.serial}`, Android {device.get('androidRelease') or '?'} "
            f"/ SDK {device.get('sdk') or '?'})",
            f"- package: `{report['package']}` "
            f"(versionName {app.get('versionName')}, versionCode {app.get('versionCode')})",
            f"- label: `{report.get('label') or 'perf'}`",
            f"- generated: `{report['generatedAt']}`",
            f"- rounds: {report['settings']['rounds']}, "
            f"media volume {report['settings']['mediaVolumeAfter']}/15",
            "",
            "| metric | median | min | max | unit |",
            "| --- | --- | --- | --- | --- |",
        ]
        units = {
            "coldStartMs": "ms",
            "warmStartMs": "ms",
            "contentReadyMs": "ms",
            "idlePssKb": "kB",
            "totalPssKb": "kB",
            "totalRssKb": "kB",
        }
        for key in SUMMARY_KEYS:
            entry = report["summary"].get(key)
            if not entry:
                lines.append(f"| {key} | n/a | n/a | n/a | {units[key]} |")
                continue
            lines.append(
                f"| {key} | {entry['median']} | {entry['min']} | "
                f"{entry['max']} | {units[key]} |"
            )
        lines += ["", "## checks", ""]
        if report["checks"]:
            for check in report["checks"]:
                lines.append(
                    f"- {'PASS' if check['ok'] else 'FAIL'}: {check['name']} "
                    f"({check.get('value')})"
                )
        else:
            lines.append("- no budgets or baseline configured; report only")
        if report["warnings"]:
            lines += ["", "## warnings", ""]
            lines += [f"- {warning}" for warning in report["warnings"]]
        lines += ["", "## per-round values", ""]
        lines += [
            "| round | cold ms | warm ms | content ms | idle PSS kB | total PSS kB | total RSS kB |",
            "| --- | --- | --- | --- | --- | --- | --- |",
        ]
        for item in report["rounds"]:
            lines.append(
                f"| {item['round']} | {item['coldStartMs']} | {item['warmStartMs']} | "
                f"{item['contentReadyMs']} | {item['idlePssKb']} | "
                f"{item['totalPssKb']} | {item['totalRssKb']} |"
            )
        lines += [""]
        md_path.write_text("\n".join(lines))
        print(f"[{self.serial}] report: {json_path}", flush=True)
        print(f"[{self.serial}] report: {md_path}", flush=True)


def list_devices() -> list[str]:
    try:
        result = subprocess.run(
            ["adb", "devices"],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
    except FileNotFoundError as error:
        raise BenchmarkError(
            "adb not found; install platform-tools or set PATH"
        ) from error
    if result.returncode != 0:
        raise BenchmarkError(
            f"adb devices failed: {result.stderr.strip() or result.stdout.strip()}"
        )
    serials = []
    for line in result.stdout.splitlines()[1:]:
        parts = line.split()
        if len(parts) >= 2 and parts[1] == "device":
            serials.append(parts[0])
    return serials


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=__doc__,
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
        help=f"Android package to measure (default: {DEFAULT_PACKAGE})",
    )
    parser.add_argument(
        "--debug",
        action="store_true",
        help="measure the debug build (<package>.debug)",
    )
    parser.add_argument("--rounds", type=int, default=3)
    parser.add_argument(
        "--settle-seconds",
        type=float,
        default=3.0,
        help="seconds to wait after content-ready before reading PSS",
    )
    parser.add_argument(
        "--startup-timeout",
        type=float,
        default=25.0,
        help="seconds to wait for the sonarium:content-ready marker",
    )
    parser.add_argument(
        "--out-dir",
        default=str(DEFAULT_OUT_DIR),
        help=f"report directory (default: {DEFAULT_OUT_DIR})",
    )
    parser.add_argument(
        "--label",
        default=None,
        help="label for the report files, e.g. nord-before or 1.0.6-after",
    )
    parser.add_argument(
        "--baseline",
        default=None,
        help="previous JSON report to compare against (single device only)",
    )
    parser.add_argument(
        "--max-regression-percent",
        type=float,
        default=10.0,
        help="maximum median regression percent vs --baseline (default: 10)",
    )
    parser.add_argument("--max-cold-start-ms", type=int, default=None)
    parser.add_argument("--max-warm-start-ms", type=int, default=None)
    parser.add_argument("--max-content-ready-ms", type=int, default=None)
    parser.add_argument("--max-idle-pss-kb", type=int, default=None)
    parser.add_argument("--max-total-pss-kb", type=int, default=None)
    return parser


def main() -> int:
    args = build_parser().parse_args()
    if args.rounds < 1:
        print("error: --rounds must be at least 1", file=sys.stderr)
        return 2

    baseline = None
    if args.baseline:
        try:
            baseline = json.loads(Path(args.baseline).read_text())
        except (OSError, json.JSONDecodeError) as error:
            print(f"error: cannot read baseline {args.baseline}: {error}", file=sys.stderr)
            return 2

    serials: list[str] = []
    for serial in [*args.serials, *args.serial]:
        if serial not in serials:
            serials.append(serial)
    if not serials:
        try:
            serials = list_devices()
        except BenchmarkError as error:
            print(f"error: {error}", file=sys.stderr)
            return 2
        if not serials:
            print(
                "error: no Android device or emulator attached (check `adb devices`); "
                "pass a serial to target one",
                file=sys.stderr,
            )
            return 2

    if baseline is not None and len(serials) != 1:
        print(
            "error: --baseline can only be compared against a single device; "
            "pass one --serial",
            file=sys.stderr,
        )
        return 2

    exit_code = 0
    for serial in serials:
        try:
            benchmark = AdbBench(serial, args)
            report = benchmark.execute(args.label, baseline)
        except BenchmarkError as error:
            print(f"[{serial}] error: {error}", file=sys.stderr)
            exit_code = 2
            continue
        if report.get("failures"):
            exit_code = max(exit_code, 1)
            print(
                f"[{serial}] failed: {len(report['failures'])} check(s)",
                file=sys.stderr,
            )
        else:
            print(f"[{serial}] done", flush=True)
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
