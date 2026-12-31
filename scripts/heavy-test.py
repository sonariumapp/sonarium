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
import struct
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


SCREEN_SAMPLE_COLUMNS = 6
SCREEN_SAMPLE_ROWS = 12


def screen_delta(before: list[int] | None, after: list[int] | None) -> float:
    """Fraction of sampled cells that changed by more than rounding noise."""
    if not before or not after or len(before) != len(after):
        return 0.0
    changed = sum(1 for a, b in zip(before, after) if abs(a - b) > 2)
    return changed / len(before)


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
        self.package = self.resolve_package(args.package, args.debug)
        self.component = self.resolve_component(self.package, args.activity)
        self.width, self.height = self.window_size()
        self.results: list[RoundResult] = []
        self.meta: dict[str, object] = {
            "package": self.package,
            "requested_package": args.package,
            "component": self.component,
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

    def installed_packages(self) -> set[str]:
        output = self.shell("pm", "list", "packages", timeout=60)
        return {
            line.split("package:", 1)[1].strip()
            for line in output.splitlines()
            if line.startswith("package:")
        }

    def resolve_package(self, requested: str, debug: bool) -> str:
        """Accept a base id, a full id, or --debug, and use what is installed."""
        requested = requested.strip()
        if debug and not requested.endswith(".debug"):
            requested = f"{requested}.debug"
        installed = self.installed_packages()
        candidates = [requested]
        if requested.endswith(".debug"):
            candidates.append(requested[: -len(".debug")])
        else:
            candidates.append(f"{requested}.debug")
        for candidate in candidates:
            if candidate in installed:
                return candidate
        raise RuntimeError(
            f"none of {candidates} are installed. `adb shell pm list packages` "
            "shows what the device has."
        )

    def resolve_component(self, package: str, activity: str | None) -> str:
        """Resolve the launcher activity; debug builds keep the release class."""
        if activity:
            return activity if "/" in activity else f"{package}/{activity}"
        for extra in ([], ["-c", "android.intent.category.LAUNCHER"]):
            output = self.shell(
                "cmd", "package", "resolve-activity", "--brief", *extra, package,
                timeout=30,
            )
            for line in reversed(output.strip().splitlines()):
                if "/" in line and "package=" not in line:
                    return line.strip()
        base = package[: -len(".debug")] if package.endswith(".debug") else package
        return f"{package}/{base}.MainActivity"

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

    def tap(self, x: float, y: float, wait: float | None = None) -> None:
        self.wake()
        px, py = self.px(x, y)
        self.shell("input", "tap", str(px), str(py))
        time.sleep(self.args.tap_wait if wait is None else wait)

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

    def wake(self) -> None:
        """Phones with a short screen timeout doze between steps; a dozing
        screen silently drops injected taps."""
        self.shell("input", "keyevent", "KEYCODE_WAKEUP")
        self.shell("wm", "dismiss-keyguard")
        time.sleep(0.2)

    def start(self, wait: bool = True) -> int | None:
        output = self.shell(
            "am",
            "start",
            "-W",
            "-n",
            self.component,
            timeout=90,
        )
        match = re.search(r"TotalTime:\s*(\d+)", output)
        if not wait:
            return None
        if match is None:
            devices = self.run([*self.adb, "devices"], timeout=30).stdout
            if "\tdevice" not in devices:
                raise RuntimeError(
                    "the device disconnected during the run; reconnect it and "
                    "rerun"
                )
        return int(match.group(1)) if match else None

    def force_stop(self) -> None:
        self.shell("am", "force-stop", self.package)
        time.sleep(0.5)

    def pid(self) -> str | None:
        return self.shell("pidof", self.package).strip() or None

    def logcat_clear(self) -> None:
        self.shell("logcat", "-c")

    def logcat(self) -> str:
        return self.shell("logcat", "-d", "-v", "brief", timeout=90)

    def screenshot(self, name: str) -> str:
        self.wake()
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
        output = self.shell("dumpsys", "meminfo", self.package, timeout=90)
        match = re.search(r"TOTAL PSS:\s*(\d+)", output)
        return int(match.group(1)) if match else None

    def media_state(self) -> str | None:
        output = self.shell("dumpsys", "media_session", timeout=90)
        lines = output.splitlines()
        for index, line in enumerate(lines):
            if self.package not in line:
                continue
            for nearby in lines[index : index + 25]:
                match = re.search(r"state=PlaybackState \{state=([A-Z_]+)\(\d+\)", nearby)
                if match:
                    return match.group(1)
                match = re.search(r"state=(\d+)", nearby)
                if match:
                    return match.group(1)
        return None

    def is_running(self) -> bool:
        return self.pid() is not None

    def wait(self, seconds: float = 1.0) -> None:
        time.sleep(seconds)

    # ---------- screen verification ----------

    def screen_signature(self) -> list[int] | None:
        """Coarse luminance grid from a raw screencap; stdlib only.

        The WebView exposes no text to uiautomator, so a navigation round is
        trusted only when the pixels actually change. Samples are deliberately
        coarse so antialiasing and the status bar clock do not count.
        """
        self.wake()
        try:
            result = subprocess.run(
                [*self.adb, "exec-out", "screencap"],
                capture_output=True,
                timeout=60,
            )
        except subprocess.TimeoutExpired:
            return None
        data = result.stdout
        if result.returncode != 0 or len(data) < 64:
            return None
        width, height, _format = struct.unpack_from("<III", data, 0)
        if width <= 0 or height <= 0:
            return None
        header = len(data) - width * height * 4
        if header < 12 or header > 64:
            return None
        samples: list[int] = []
        for row in range(SCREEN_SAMPLE_ROWS):
            y = min(height - 1, int((row + 0.5) * height / SCREEN_SAMPLE_ROWS))
            for column in range(SCREEN_SAMPLE_COLUMNS):
                x = min(
                    width - 1,
                    int((column + 0.5) * width / SCREEN_SAMPLE_COLUMNS),
                )
                offset = header + (y * width + x) * 4
                red, green, blue = (
                    data[offset],
                    data[offset + 1],
                    data[offset + 2],
                )
                samples.append(((red * 3 + green * 6 + blue) // 10) // 8)
        return samples

    def foreground_component(self) -> str | None:
        output = self.shell("dumpsys", "window", "displays", timeout=30)
        match = re.search(
            r"mCurrentFocus=.*?([A-Za-z0-9_.]+/[A-Za-z0-9_.$]+)", output
        )
        return match.group(1) if match else None

    def in_foreground(self) -> bool:
        component = self.foreground_component()
        return bool(component and component.split("/")[0] == self.package)

    def wait_for_stable_screen(self, timeout: float = 3.0) -> list[int] | None:
        """Wait until two consecutive frames match, so taps are not swallowed
        while the app is still painting the previous screen."""
        deadline = time.time() + timeout
        previous = self.screen_signature()
        while time.time() < deadline:
            time.sleep(0.25)
            current = self.screen_signature()
            if current is not None and current == previous:
                return current
            previous = current
        return previous

    def navigate(
        self,
        result: RoundResult,
        label: str,
        action,
        min_delta: float | None = None,
    ) -> list[int] | None:
        """Run one navigation step and require the destination pixels to change."""
        minimum = self.args.nav_min_delta if min_delta is None else min_delta
        before = self.wait_for_stable_screen()
        action()
        after = self.screen_signature()
        delta = screen_delta(before, after)
        if delta < minimum:
            # A route animation can finish just after the tap wait; sample once
            # more before declaring the destination missing.
            self.wait(0.6)
            settled = self.screen_signature()
            settled_delta = screen_delta(before, settled)
            if settled_delta > delta:
                after = settled
                delta = settled_delta
        self.check(
            result,
            f"destination: {label}",
            delta >= minimum,
            f"screen delta {delta:.2f} (min {minimum:.2f})",
        )
        return after

    def close_keyboard(self) -> None:
        self.key("4")  # KEYCODE_BACK

    # ---------- checks ----------

    def scan_crashes(self, round_result: RoundResult) -> None:
        log = self.logcat()
        patterns = [
            r"FATAL EXCEPTION",
            rf"ANR in {re.escape(self.package)}",
            rf"Process: {re.escape(self.package)}",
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

    # ---------- ui tree taps ----------
    # Coordinates move whenever the shell changes; read the accessibility tree
    # first and fall back to the old coordinates only if the node is missing.

    def ui_nodes(self) -> list[ET.Element]:
        # A dozing screen returns an empty tree, which looks like a failed tap.
        self.wake()
        self.shell("uiautomator", "dump", "/sdcard/window.xml", timeout=30)
        xml = self.shell("exec-out", "cat", "/sdcard/window.xml", timeout=30)
        try:
            return list(ET.fromstring(xml).iter("node"))
        except ET.ParseError:
            return []

    def find_ui(
        self,
        text: str | None = None,
        desc: str | None = None,
        contains: bool = False,
        bottom_only: bool = False,
    ) -> ET.Element | None:
        for node in self.ui_nodes():
            top = 0
            match = re.match(r"\[(\d+),(\d+)\]", node.get("bounds", ""))
            if match:
                top = int(match.group(2))
            if bottom_only and top < int(self.height * 0.8):
                continue
            value = node.get("text", "") if text is not None else node.get(
                "content-desc", ""
            )
            wanted = text if text is not None else desc
            if wanted is None:
                continue
            if (wanted in value) if contains else (value == wanted):
                return node
        return None

    def content_visible(self) -> bool:
        """Any text above the bottom nav means the page, not just the shell,
        has painted."""
        nodes = self.ui_nodes()
        nav_top = None
        for node in nodes:
            if node.get("text") == "Home":
                match = re.match(r"\[(\d+),(\d+)\]", node.get("bounds", ""))
                if match:
                    nav_top = int(match.group(2))
                    break
        if nav_top is None:
            return False
        for node in nodes:
            if not node.get("text"):
                continue
            match = re.match(r"\[(\d+),(\d+)\]", node.get("bounds", ""))
            if not match:
                continue
            top = int(match.group(2))
            if int(self.height * 0.05) < top < nav_top - 10:
                return True
        return False

    def tap_ui(
        self,
        text: str | None = None,
        desc: str | None = None,
        contains: bool = False,
        timeout: float = 4.0,
        fallback: tuple[float, float] | None = None,
    ) -> bool:
        deadline = time.time() + timeout
        while time.time() < deadline:
            node = self.find_ui(text=text, desc=desc, contains=contains)
            if node is not None:
                match = re.match(
                    r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", "")
                )
                if match:
                    left, top, right, bottom = (int(v) for v in match.groups())
                    self.tap(
                        (left + right) / 2 / self.width,
                        (top + bottom) / 2 / self.height,
                    )
                    return True
            time.sleep(0.3)
        if fallback is not None:
            self.tap(*fallback)
        return False

    def tap_nav(self, text: str) -> None:
        deadline = time.time() + 4
        while time.time() < deadline:
            node = self.find_ui(text=text, bottom_only=True)
            if node is not None:
                match = re.match(
                    r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", "")
                )
                if match:
                    left, top, right, bottom = (int(v) for v in match.groups())
                    self.tap(
                        (left + right) / 2 / self.width,
                        (top + bottom) / 2 / self.height,
                    )
                    return
            time.sleep(0.3)

    def open_drawer(self) -> None:
        self.tap(0.072, 0.0725)

    def close_drawer(self) -> None:
        self.key("4")

    def open_settings(self) -> None:
        self.open_drawer()
        # Preferences is the last drawer item, above the mini player.
        self.tap(0.255, 0.781)

    def close_settings(self) -> None:
        self.key("4")

    def open_now_playing(self) -> None:
        self.tap(0.33, 0.842)

    def close_now_playing(self) -> None:
        self.tap(0.089, 0.094)

    def go_home(self) -> None:
        self.tap(0.13, 0.935)

    def go_playlists(self) -> None:
        self.tap(0.39, 0.935)

    def go_downloads(self) -> None:
        self.tap(0.64, 0.935)
        time.sleep(0.5)

    def close_downloads(self) -> None:
        self.tap(0.89, 0.085)

    # ---------- rounds ----------

    def run_round(self, number: int) -> RoundResult:
        devices = self.run([*self.adb, "devices"], timeout=30).stdout
        if "\tdevice" not in devices:
            raise RuntimeError(
                "the device disconnected during the run; reconnect it and rerun"
            )
        result = RoundResult(round=number, started_at=now_iso())
        self.logcat_clear()
        self.shell("svc", "power", "stayon", "true")
        self.wake()

        self.force_stop()
        content_started = time.time()
        startup = self.start()
        result.startup_ms = startup
        # Measure from the launcher until the webview reports painted content.
        # A pixel diff starts after the splash is already gone and always
        # reads as "content was already on screen".
        content_ms = None
        deadline = content_started + 25
        while time.time() < deadline:
            if "sonarium:content-ready" in self.logcat():
                content_ms = int((time.time() - content_started) * 1000)
                break
            time.sleep(0.2)
        self.wait_for_stable_screen()
        result.screenshots.append(self.screenshot(f"{number}-launch"))
        self.check(
            result,
            "cold start",
            startup is not None and startup < self.args.startup_limit_ms,
            f"{startup} ms (limit {self.args.startup_limit_ms} ms)",
        )
        self.check(
            result,
            "time to content",
            content_ms is not None and content_ms < self.args.tti_limit_ms,
            f"{content_ms} ms (limit {self.args.tti_limit_ms} ms)"
            if content_ms is not None
            else "content-ready marker never appeared",
        )
        self.check(result, "process alive", self.is_running(), self.pid() or "no pid")
        self.check(
            result,
            "app in foreground",
            self.in_foreground(),
            self.foreground_component() or "unknown focus",
        )

        # navigation storm: every round trip has to reach a different screen,
        # not just accept the tap. Each step is verified against the framebuffer.
        for cycle in range(self.args.cycles):
            self.navigate(result, "playlists", self.go_playlists)
            self.navigate(result, "downloads", self.go_downloads)
            self.navigate(result, "downloads close", self.close_downloads)
            self.navigate(result, "home", self.go_home)
            self.navigate(result, "drawer open", self.open_drawer)
            self.navigate(result, "drawer close", self.close_drawer)
            self.navigate(result, "settings", self.open_settings)
            self.navigate(result, "settings close", self.close_settings)
            if cycle % 2 == 0:
                time.sleep(0.2)

        self.check(
            result,
            "navigation storm alive",
            self.is_running() and self.in_foreground(),
            f"{self.args.cycles} cycles",
        )

        # settings categories (app row under SETTINGS)
        self.open_settings()
        self.navigate(
            result, "settings plugins", lambda: self.tap(0.13, 0.277), 0.05
        )
        self.wait(0.8)
        result.screenshots.append(self.screenshot(f"{number}-plugins"))
        self.navigate(
            result, "settings themes", lambda: self.tap(0.34, 0.277), 0.05
        )
        self.wait(0.8)
        result.screenshots.append(self.screenshot(f"{number}-themes"))
        self.navigate(
            result, "settings what's new", lambda: self.tap(0.51, 0.277), 0.05
        )
        self.wait(0.8)
        self.navigate(
            result, "settings logs", lambda: self.tap(0.69, 0.277), 0.05
        )
        self.wait(0.8)
        self.close_settings()
        self.check(
            result,
            "settings navigation",
            self.is_running() and self.in_foreground(),
            self.foreground_component() or "unknown focus",
        )

        # playlists and downloads
        self.navigate(result, "playlists page", self.go_playlists)
        result.screenshots.append(self.screenshot(f"{number}-playlists"))
        self.navigate(result, "downloads drawer", self.go_downloads)
        self.swipe(0.5, 0.75, 0.5, 0.35)
        result.screenshots.append(self.screenshot(f"{number}-downloads"))
        self.close_downloads()

        # now playing and queue
        self.go_home()
        self.navigate(result, "now playing", self.open_now_playing)
        self.wait(0.8)
        self.navigate(result, "now playing queue", lambda: self.tap(0.72, 0.083))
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
                self.package,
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
            self.shell("pm", "clear", self.package)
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
    parser.add_argument(
        "--debug",
        action="store_true",
        help="use the debug build (<package>.debug); the activity class keeps "
        "the release package name, so it is resolved from the device",
    )
    parser.add_argument(
        "--activity",
        default=None,
        help="override the launcher activity (package/Activity or .Activity)",
    )
    parser.add_argument("--serial", default=None)
    parser.add_argument("--rounds", type=int, default=1)
    parser.add_argument("--cycles", type=int, default=3)
    parser.add_argument("--startup-limit-ms", type=int, default=2500)
    parser.add_argument("--tti-limit-ms", type=int, default=6000)
    parser.add_argument(
        "--tap-wait",
        type=float,
        default=0.5,
        help="seconds to wait after each tap before checking the screen",
    )
    parser.add_argument(
        "--nav-min-delta",
        type=float,
        default=0.12,
        help="minimum fraction of sampled screen cells that must change for a "
        "navigation step to count",
    )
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
