#!/usr/bin/env python3
"""Sonarium heavy/debug test harness.

One script, stdlib + adb. It drives the installed app through repeated
navigation, playback, background and (optionally) offline/airplane rounds,
records metrics, screenshots and crashes, and writes a markdown + JSON report.

Default mode is non-destructive. It does not clear app data, uninstall, or
change network state. Use --fresh, --airplane and --monkey explicitly.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class Check:
    name: str
    ok: bool
    detail: str = ""
    screenshot: str | None = None


@dataclass
class RoundResult:
    round: int
    started_at: str
    startup_ms: int | None = None
    pss_kb: int | None = None
    media_state: str | None = None
    checks: list[Check] = field(default_factory=list)
    crashes: list[str] = field(default_factory=list)
    screenshots: list[str] = field(default_factory=list)


class Runner:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.adb = ["adb"]
        if args.serial:
            self.adb += ["-s", args.serial]
        self.out = Path(args.out) if args.out else Path(
            f"/tmp/sonarium-heavy-{datetime.now().strftime('%Y%m%d-%H%M%S')}"
        )
        self.out.mkdir(parents=True, exist_ok=True)
        (self.out / "screens").mkdir(exist_ok=True)
        self.require_device()
        self.width, self.height = self.window_size()
        self.results: list[RoundResult] = []
        self.meta: dict[str, object] = {
            "package": args.package,
            "device": self.shell("getprop ro.product.model").strip(),
            "android": self.shell("getprop ro.build.version.release").strip(),
            "started_at": now_iso(),
            "args": {k: v for k, v in vars(args).items() if k != "serial"},
        }

    # ---------- adb primitives ----------

    def require_device(self) -> None:
        output = self.run([*self.adb, "devices"], timeout=30).stdout
        if "\tdevice" not in output:
            raise RuntimeError(
                "no adb device. connect the phone, enable usb debugging, and "
                "check `adb devices`."
            )

    def run(
        self,
        cmd: list[str],
        timeout: int = 60,
        check: bool = False,
    ) -> subprocess.CompletedProcess[str]:
        try:
            result = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=timeout,
                check=False,
            )
        except subprocess.TimeoutExpired as error:
            raise RuntimeError(f"timeout: {' '.join(cmd)}") from error
        if check and result.returncode != 0:
            raise RuntimeError(
                f"command failed ({result.returncode}): {' '.join(cmd)}\n"
                f"{result.stderr.strip()}"
            )
        return result

    def shell(self, *args: str, timeout: int = 60) -> str:
        return self.run([*self.adb, "shell", *args], timeout=timeout).stdout

    def window_size(self) -> tuple[int, int]:
        output = self.shell("wm", "size")
        match = re.search(r"(\d+)x(\d+)", output)
        if not match:
            return 1080, 2400
        return int(match.group(1)), int(match.group(2))

    def px(self, x: float, y: float) -> tuple[int, int]:
        return int(self.width * x), int(self.height * y)

    def tap(self, x: float, y: float, wait: float = 0.35) -> None:
        px, py = self.px(x, y)
        self.shell("input", "tap", str(px), str(py))
        time.sleep(wait)

    def swipe(
        self,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        duration_ms: int = 300,
    ) -> None:
        a = self.px(x1, y1)
        b = self.px(x2, y2)
        self.shell(
            "input",
            "swipe",
            str(a[0]),
            str(a[1]),
            str(b[0]),
            str(b[1]),
            str(duration_ms),
        )
        time.sleep(0.35)

    def key(self, code: str, wait: float = 0.5) -> None:
        self.shell("input", "keyevent", code)
        time.sleep(wait)

    def start(self, wait: bool = True) -> int | None:
        output = self.shell(
            "am",
            "start",
            "-W",
            "-n",
            f"{self.args.package}/{self.args.package}.MainActivity",
            timeout=90,
        )
        match = re.search(r"TotalTime:\s*(\d+)", output)
        if not wait:
            return None
        return int(match.group(1)) if match else None

    def force_stop(self) -> None:
        self.shell("am", "force-stop", self.args.package)
        time.sleep(0.5)

    def pid(self) -> str | None:
        return self.shell("pidof", self.args.package).strip() or None

    def logcat_clear(self) -> None:
        self.shell("logcat", "-c")

    def logcat(self) -> str:
        return self.shell("logcat", "-d", "-v", "brief", timeout=90)

    def screenshot(self, name: str) -> str:
        path = self.out / "screens" / f"{name}.png"
        with path.open("wb") as handle:
            result = subprocess.run(
                [*self.adb, "exec-out", "screencap", "-p"],
                stdout=handle,
                stderr=subprocess.PIPE,
                timeout=60,
            )
        if result.returncode != 0:
            return ""
        return str(path)

    def meminfo(self) -> int | None:
        output = self.shell("dumpsys", "meminfo", self.args.package, timeout=90)
        match = re.search(r"TOTAL PSS:\s*(\d+)", output)
        return int(match.group(1)) if match else None

    def media_state(self) -> str | None:
        output = self.shell("dumpsys", "media_session", timeout=90)
        lines = output.splitlines()
        for index, line in enumerate(lines):
            if self.args.package not in line:
                continue
            for nearby in lines[index : index + 25]:
                match = re.search(r"state=(\w+)", nearby)
                if match:
                    return match.group(1)
        return None

    def is_running(self) -> bool:
        return self.pid() is not None

    def wait(self, seconds: float = 1.0) -> None:
        time.sleep(seconds)

    def close_keyboard(self) -> None:
        self.key("4")  # KEYCODE_BACK

    # ---------- checks ----------

    def scan_crashes(self, round_result: RoundResult) -> None:
        log = self.logcat()
        patterns = [
            r"FATAL EXCEPTION",
            rf"ANR in {re.escape(self.args.package)}",
            rf"Process: {re.escape(self.args.package)}",
        ]
        for pattern in patterns:
            for match in re.finditer(pattern, log):
                start = max(0, match.start() - 200)
                end = min(len(log), match.end() + 700)
                block = log[start:end].strip()
                if block not in round_result.crashes:
                    round_result.crashes.append(block)

    def check(
        self,
        round_result: RoundResult,
        name: str,
        condition: bool,
        detail: str = "",
        screenshot: str | None = None,
    ) -> None:
        round_result.checks.append(
            Check(name=name, ok=condition, detail=detail, screenshot=screenshot)
        )

    def open_drawer(self) -> None:
        self.tap(0.078, 0.052)

    def close_drawer(self) -> None:
        self.tap(0.75, 0.45)

    def open_settings(self) -> None:
        self.open_drawer()
        self.tap(0.185, 0.765)

    def close_settings(self) -> None:
        self.tap(0.91, 0.083)

    def open_now_playing(self) -> None:
        self.tap(0.33, 0.86)

    def close_now_playing(self) -> None:
        self.tap(0.078, 0.083)

    def go_home(self) -> None:
        self.tap(0.13, 0.925)

    def go_playlists(self) -> None:
        self.tap(0.38, 0.925)

    def go_downloads(self) -> None:
        self.tap(0.62, 0.925)
        time.sleep(0.5)

    def close_downloads(self) -> None:
        self.tap(0.89, 0.085)

    # ---------- rounds ----------

    def run_round(self, number: int) -> RoundResult:
        result = RoundResult(round=number, started_at=now_iso())
        self.logcat_clear()

        self.force_stop()
        startup = self.start()
        result.startup_ms = startup
        result.screenshots.append(self.screenshot(f"{number}-launch"))
        self.check(
            result,
            "cold start",
            startup is not None and startup < self.args.startup_limit_ms,
            f"{startup} ms (limit {self.args.startup_limit_ms} ms)",
        )
        self.check(result, "process alive", self.is_running(), self.pid() or "no pid")

        # navigation storm
        for cycle in range(self.args.cycles):
            self.go_playlists()
            self.go_downloads()
            self.close_downloads()
            self.go_home()
            self.open_drawer()
            self.close_drawer()
            self.open_settings()
            self.close_settings()
            if cycle % 2 == 0:
                time.sleep(0.2)

        self.check(
            result,
            "navigation storm alive",
            self.is_running(),
            f"{self.args.cycles} cycles",
        )

        # settings categories
        self.open_settings()
        self.tap(0.111, 0.27)  # Plugins
        self.wait(0.8)
        result.screenshots.append(self.screenshot(f"{number}-plugins"))
        self.tap(0.272, 0.27)  # Themes
        self.wait(0.8)
        result.screenshots.append(self.screenshot(f"{number}-themes"))
        self.tap(0.444, 0.27)  # What's New
        self.wait(0.8)
        self.tap(0.611, 0.27)  # Logs
        self.wait(0.8)
        self.close_settings()
        self.check(result, "settings navigation", self.is_running())

        # playlists and downloads
        self.go_playlists()
        result.screenshots.append(self.screenshot(f"{number}-playlists"))
        self.go_downloads()
        self.swipe(0.5, 0.75, 0.5, 0.35)
        result.screenshots.append(self.screenshot(f"{number}-downloads"))
        self.close_downloads()

        # now playing and queue
        self.go_home()
        self.open_now_playing()
        self.wait(0.8)
        self.tap(0.72, 0.083)  # Queue
        self.wait(0.8)
        result.screenshots.append(self.screenshot(f"{number}-queue"))
        self.tap(0.28, 0.083)  # Player
        self.wait(0.5)
        result.media_state = self.media_state()
        self.close_now_playing()

        # playback / background
        self.go_home()
        self.tap(0.79, 0.86)  # play/pause in mini player
        self.wait(1.0)
        result.media_state = self.media_state() or result.media_state
        self.key("3")  # home
        self.wait(1.5)
        self.check(result, "background alive", self.is_running(), self.pid() or "no pid")
        self.start()
        self.wait(1.0)

        result.pss_kb = self.meminfo()
        self.scan_crashes(result)
        self.check(
            result,
            "no crash/ANR",
            not result.crashes,
            f"{len(result.crashes)} crash block(s)",
            self.screenshot(f"{number}-after-crash") if result.crashes else None,
        )
        result.screenshots.append(self.screenshot(f"{number}-end"))
        return result

    def run_airplane(self, result: RoundResult) -> None:
        try:
            self.shell("cmd", "connectivity", "airplane-mode", "enable")
            self.wait(3)
            self.go_home()
            self.tap(0.5, 0.065)  # search box
            self.shell("input", "text", "Trivium")
            self.key("66")
            self.wait(3)
            result.screenshots.append(self.screenshot("airplane-search"))
            self.check(result, "airplane search alive", self.is_running())
            self.scan_crashes(result)
        finally:
            self.shell("cmd", "connectivity", "airplane-mode", "disable")
            self.wait(2)

    def run_monkey(self, result: RoundResult) -> None:
        output = self.run(
            [
                *self.adb,
                "shell",
                "monkey",
                "-p",
                self.args.package,
                "-c",
                "android.intent.category.LAUNCHER",
                "--throttle",
                "80",
                "--pct-syskeys",
                "0",
                str(self.args.monkey),
            ],
            timeout=max(120, self.args.monkey // 5),
        )
        result.screenshots.append(self.screenshot("after-monkey"))
        self.scan_crashes(result)
        self.check(
            result,
            "monkey survived",
            "Monkey finished" in output.stdout or "monkey aborted" not in output.stdout,
            output.stdout.strip().splitlines()[-1] if output.stdout.strip() else "",
        )

    def execute(self) -> int:
        print(f"sonarium heavy test -> {self.out}")
        if self.args.install:
            self.run([*self.adb, "install", "-r", self.args.install], timeout=300)
        if self.args.fresh:
            print("clearing app data (destructive)")
            self.shell("pm", "clear", self.args.package)
            self.wait(1)

        failed = False
        for number in range(1, self.args.rounds + 1):
            print(f"round {number}/{self.args.rounds}")
            result = self.run_round(number)
            if self.args.airplane:
                self.run_airplane(result)
            if self.args.monkey:
                self.run_monkey(result)
            self.results.append(result)
            if result.crashes or any(not c.ok for c in result.checks):
                failed = True
            print(
                f"  startup={result.startup_ms}ms pss={result.pss_kb}kB "
                f"crashes={len(result.crashes)}"
            )

        self.write_report()
        print(f"report: {self.out / 'report.md'}")
        return 1 if failed else 0

    def write_report(self) -> None:
        payload = {
            "meta": self.meta,
            "finished_at": now_iso(),
            "rounds": [asdict(result) for result in self.results],
        }
        (self.out / "report.json").write_text(json.dumps(payload, indent=2) + "\n")

        lines = [
            "# Sonarium heavy test",
            "",
            f"- package: `{self.meta['package']}`",
            f"- device: `{self.meta['device']}` / android `{self.meta['android']}`",
            f"- size: `{self.width}x{self.height}`",
            f"- started: `{self.meta['started_at']}`",
            f"- finished: `{payload['finished_at']}`",
            "",
        ]
        for result in self.results:
            lines += [
                f"## round {result.round}",
                "",
                f"- startup: {result.startup_ms} ms",
                f"- PSS: {result.pss_kb} kB",
                f"- media: {result.media_state}",
                f"- crashes: {len(result.crashes)}",
                "",
                "| check | result | detail |",
                "| --- | --- | --- |",
            ]
            for check in result.checks:
                lines.append(
                    f"| {check.name} | {'ok' if check.ok else 'FAIL'} | {check.detail} |"
                )
            if result.crashes:
                lines += ["", "### crash blocks", "", "```"]
                lines += result.crashes
                lines += ["```"]
            lines += [""]
        lines += ["## screenshots", ""]
        for result in self.results:
            for shot in result.screenshots:
                if shot:
                    lines.append(f"- `{shot}`")
        (self.out / "report.md").write_text("\n".join(lines) + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--package", default="com.sonarium.app")
    parser.add_argument("--serial", default=None)
    parser.add_argument("--rounds", type=int, default=1)
    parser.add_argument("--cycles", type=int, default=3)
    parser.add_argument("--startup-limit-ms", type=int, default=2500)
    parser.add_argument("--out", default=None)
    parser.add_argument("--install", default=None, help="APK path to install -r")
    parser.add_argument(
        "--fresh",
        action="store_true",
        help="DESTRUCTIVE: pm clear the app before the run",
    )
    parser.add_argument(
        "--airplane",
        action="store_true",
        help="toggle airplane mode for an offline round (restored after)",
    )
    parser.add_argument(
        "--monkey",
        type=int, default=0,
        help="run N random monkey events after each round",
    )
    args = parser.parse_args()

    if args.fresh:
        print("--fresh wipes app data. pass --fresh only on a test device.")

    try:
        return Runner(args).execute()
    except KeyboardInterrupt:
        print("interrupted")
        return 130


if __name__ == "__main__":
    sys.exit(main())
