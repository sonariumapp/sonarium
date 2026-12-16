"""ADB primitives for the Sonarium scripts."""

from __future__ import annotations

import os
import re
import socket
import subprocess
import time
from pathlib import Path

ADB = os.environ.get("ADB", "adb")


class AdbError(RuntimeError):
    pass


def adb_command() -> str:
    return os.environ.get("ADB", ADB)


def list_devices() -> list[str]:
    """Return serials of devices in the `device` state."""
    try:
        result = subprocess.run(
            [adb_command(), "devices"],
            capture_output=True,
            text=True,
            timeout=30,
        )
    except FileNotFoundError as error:
        raise AdbError(
            f"adb executable not found ({adb_command()!r}); install platform-tools "
            "or set $ADB"
        ) from error
    except subprocess.TimeoutExpired as error:
        raise AdbError("adb devices timed out") from error
    if result.returncode != 0:
        raise AdbError(f"adb devices failed: {result.stderr.strip()}")
    serials: list[str] = []
    for line in result.stdout.splitlines()[1:]:
        parts = line.split()
        if len(parts) >= 2 and parts[1] == "device":
            serials.append(parts[0])
    return serials


class Adb:
    def __init__(self, serial: str | None = None) -> None:
        self.serial = serial or self._first_device()
        self._forwards: dict[str, int] = {}

    @staticmethod
    def _first_device() -> str:
        serials = list_devices()
        if not serials:
            raise AdbError(
                "No Android device attached (adb devices shows no device in state "
                "'device')"
            )
        return serials[0]

    def run(
        self, *args: str, timeout: int = 60, check: bool = False
    ) -> subprocess.CompletedProcess[str]:
        try:
            result = subprocess.run(
                [adb_command(), "-s", self.serial, *args],
                capture_output=True,
                text=True,
                timeout=timeout,
            )
        except FileNotFoundError as error:
            raise AdbError(
                f"adb executable not found ({adb_command()!r})"
            ) from error
        except subprocess.TimeoutExpired as error:
            raise AdbError(f"adb {' '.join(args)} timed out after {timeout}s") from error
        if check and result.returncode != 0:
            raise AdbError(
                f"adb {' '.join(args)} failed: {result.stderr.strip() or result.stdout.strip()}"
            )
        return result

    def shell(self, command: str, timeout: int = 60) -> str:
        return self.run("shell", command, timeout=timeout).stdout

    def pidof(self, package: str) -> int | None:
        out = self.shell(f"pidof {package}", timeout=15).strip()
        return int(out.split()[0]) if out else None

    def force_stop(self, package: str) -> None:
        self.shell(f"am force-stop {package}", timeout=30)

    def start(self, package: str) -> None:
        result = self.run(
            "shell",
            "monkey",
            "-p",
            package,
            "-c",
            "android.intent.category.LAUNCHER",
            "1",
            timeout=60,
        )
        output = f"{result.stdout}\n{result.stderr}"
        if (
            result.returncode != 0
            or "No activities found" in output
            or "monkey aborted" in output
        ):
            raise AdbError(f"Could not launch {package}: {output.strip()}")

    def clear_logcat(self) -> None:
        self.run("logcat", "-c", timeout=30)

    def logcat(self, *args: str, timeout: int = 60) -> str:
        return self.run("logcat", "-d", *args, timeout=timeout).stdout

    def wake(self) -> None:
        self.shell("input keyevent KEYCODE_WAKEUP", timeout=15)
        self.shell("wm dismiss-keyguard", timeout=15)

    def tap(self, x: int, y: int) -> None:
        self.shell(f"input tap {x} {y}", timeout=15)

    def android_version(self) -> dict[str, str]:
        keys = [
            "ro.build.version.sdk",
            "ro.build.version.release",
            "ro.product.model",
            "ro.product.manufacturer",
        ]
        return {key: self.shell(f"getprop {key}", timeout=15).strip() for key in keys}

    def find_webview_socket(self, package: str) -> str | None:
        pid = self.pidof(package)
        if pid is None:
            return None
        sockets = self.shell("cat /proc/net/unix", timeout=15)
        fallback = None
        for line in sockets.splitlines():
            match = re.search(r"(webview_devtools_remote_\d+)", line)
            if not match:
                continue
            candidate = match.group(1)
            if candidate.endswith(f"_{pid}"):
                return candidate
            fallback = fallback or candidate
        return fallback

    def forward_webview(self, package: str) -> int | None:
        """Forward the app WebView devtools socket; None when CDP is disabled."""
        name = self.find_webview_socket(package)
        if name is None:
            return None
        if name in self._forwards:
            return self._forwards[name]
        port = self._free_port()
        result = self.run(
            "forward", f"tcp:{port}", f"localabstract:{name}", timeout=30
        )
        if result.returncode != 0:
            raise AdbError(
                f"adb forward failed for {name}: {result.stderr.strip() or result.stdout.strip()}"
            )
        self._forwards[name] = port
        return port

    def forward_port(self, device_port: int) -> int:
        """Forward an arbitrary device loopback TCP port to a free host port."""
        key = f"tcp:{device_port}"
        if key in self._forwards:
            return self._forwards[key]
        port = self._free_port()
        result = self.run(
            "forward", f"tcp:{port}", f"tcp:{device_port}", timeout=30
        )
        if result.returncode != 0:
            raise AdbError(
                f"adb forward failed for device port {device_port}: "
                f"{result.stderr.strip() or result.stdout.strip()}"
            )
        self._forwards[key] = port
        return port

    def clear_forwards(self) -> None:
        for target, port in list(self._forwards.items()):
            try:
                self.run("forward", "--remove", f"tcp:{port}", timeout=15)
            except Exception:  # noqa: BLE001
                pass
            self._forwards.pop(target, None)

    @staticmethod
    def _free_port() -> int:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            return int(sock.getsockname()[1])

    def install(self, apk: Path, reinstall: bool = True) -> None:
        args = ["install"]
        if reinstall:
            args.append("-r")
        result = self.run(*args, str(apk), timeout=600)
        if result.returncode != 0 or "Success" not in result.stdout:
            raise AdbError(
                f"install failed for {apk.name}:\n{result.stdout}\n{result.stderr}"
            )

    def uninstall(self, package: str) -> None:
        self.run("uninstall", package, timeout=120)


def wait_until(predicate, timeout: float = 30.0, interval: float = 0.5, label=""):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        try:
            last = predicate()
            if last:
                return last
        except Exception as error:  # noqa: BLE001
            last = error
        time.sleep(interval)
    raise TimeoutError(f"Timed out waiting for {label or predicate}: {last}")


def dump_json(path: Path, payload) -> None:
    import json

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
