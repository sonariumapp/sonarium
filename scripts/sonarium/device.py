"""Device state, WebView CDP bridge and app actions for Sonarium scripts."""

from __future__ import annotations

import hashlib
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Callable

from .adb import Adb, AdbError
from .cdp import Cdp, CdpError

VOLUME_MAX_LOW = 1  # 1/15: test devices must stay at 0 or 1, never louder
VOLUME_SCALE = 15

UI_STATE_JS = r"""
(() => {
  const buttons = [...document.querySelectorAll('button')];
  const transport =
    buttons.find((b) => (b.getAttribute('aria-label') || '') === 'Play or Pause') ||
    buttons.find((b) => b.querySelector('svg.lucide-pause, svg.lucide-play'));
  const iconClass = transport?.querySelector('svg')?.getAttribute('class') || '';
  const miniTitleEl = document.querySelector('[data-testid=mobile-mini-player-title]');
  const miniTitle = miniTitleEl ? (miniTitleEl.innerText || '').trim() : null;
  const spinner = Boolean(transport?.querySelector('.animate-spin'));
  const errors = [...document.querySelectorAll('div,button')]
    .map((el) => (el.innerText || '').trim())
    .filter((text) => /tap to retry|failed|unavailable|timed out|source error|response code/i.test(text) && text.length < 160);
  const body = document.body?.innerText || '';
  return {
    url: location.href,
    iconClass,
    icon: iconClass.includes('lucide-pause') ? 'pause' : iconClass.includes('lucide-play') ? 'play' : null,
    miniTitle,
    spinner,
    error: errors[0] || null,
    hasDashboard: body.includes('Dashboard') || body.includes('Jump Back In'),
    hasNext: buttons.some((b) => (b.getAttribute('aria-label') || '') === 'Next track'),
    hasShell: body.includes('Playlists') || body.includes('Downloads') || body.includes('Preferences'),
    bodyTextLength: body.length,
  };
})()
"""

CLICK_TRANSPORT_JS = r"""
(() => {
  const buttons = [...document.querySelectorAll('button')];
  const b =
    buttons.find((x) => (x.getAttribute('aria-label') || '') === 'Play or Pause') ||
    buttons.find((x) => x.querySelector('svg.lucide-pause, svg.lucide-play'));
  if (!b) return false;
  b.click();
  return true;
})()
"""

CLICK_NEXT_JS = r"""
(() => {
  const b = [...document.querySelectorAll('button')]
    .find((x) => (x.getAttribute('aria-label') || '') === 'Next track');
  if (!b) return false;
  b.click();
  return true;
})()
"""

START_FRAME_MONITOR_JS = r"""
(() => {
  if (window.__sonariumFrames?.raf) cancelAnimationFrame(window.__sonariumFrames.raf);
  window.__sonariumFrames = { max: 0, last: performance.now(), raf: 0 };
  const tick = (now) => {
    const f = window.__sonariumFrames;
    if (!f) return;
    f.max = Math.max(f.max, now - f.last);
    f.last = now;
    f.raf = requestAnimationFrame(tick);
  };
  window.__sonariumFrames.raf = requestAnimationFrame(tick);
  return true;
})()
"""

STOP_FRAME_MONITOR_JS = r"""
(() => {
  const f = window.__sonariumFrames;
  if (!f) return null;
  if (f.raf) cancelAnimationFrame(f.raf);
  const max = f.max;
  window.__sonariumFrames = null;
  return max;
})()
"""


def parse_kv(text: str, key: str) -> str | None:
    match = re.search(rf"\b{re.escape(key)}[=:]([^\s,]+)", text)
    return match.group(1) if match else None


def device_elapsed_ms(adb: Adb) -> float:
    uptime = adb.shell("cat /proc/uptime", timeout=15).strip().split()[0]
    return float(uptime) * 1000.0


def compute_position_ms(adb: Adb, native: dict) -> float:
    position = float(native.get("position_ms", 0) or 0)
    if native.get("state") != "PLAYING":
        return position
    elapsed = device_elapsed_ms(adb) - float(native.get("updated_elapsed_ms", 0) or 0)
    return position + max(0.0, elapsed) * float(native.get("speed", 1.0) or 1.0)


def native_state(adb: Adb, package: str) -> dict:
    out = adb.shell("dumpsys media_session", timeout=15)
    lines = out.splitlines()
    candidates: list[dict] = []
    for index, line in enumerate(lines):
        if f"package={package}" not in line:
            continue
        block = "\n".join(lines[index : index + 28])
        # Android 10+ prints `state=PLAYING(3)`; Android 8.1/9 prints only
        # `state=3` (PlaybackState.STATE_* numeric codes).
        state_match = re.search(
            r"state=PlaybackState \{state=(?:([A-Z_]+)\()?(\d+)\)?, "
            r"position=(\d+), "
            r"buffered position=(\d+), speed=([0-9.]+), updated=(\d+)",
            block,
        )
        if not state_match:
            continue
        state_code = int(state_match.group(2))
        state_name = state_match.group(1) or {
            0: "NONE",
            1: "STOPPED",
            2: "PAUSED",
            3: "PLAYING",
            4: "FAST_FORWARDING",
            5: "REWINDING",
            6: "BUFFERING",
            7: "ERROR",
            8: "CONNECTING",
            9: "SKIPPING_TO_PREVIOUS",
            10: "SKIPPING_TO_NEXT",
            11: "SKIPPING_TO_QUEUE_ITEM",
        }.get(state_code, f"STATE_{state_code}")
        metadata = re.search(r"description=([^\n]+)", block)
        title = artist = album = None
        if metadata:
            parts = [part.strip() for part in metadata.group(1).split(",")]
            if parts:
                title = parts[0] or None
            if len(parts) > 1:
                artist = parts[1] or None
            if len(parts) > 2:
                album = parts[2] or None
        active = re.search(r"active=(true|false)", block)
        candidates.append(
            {
                "state": state_name,
                "state_code": state_code,
                "position_ms": int(state_match.group(3)),
                "buffered_ms": int(state_match.group(4)),
                "speed": float(state_match.group(5)),
                "updated_elapsed_ms": int(state_match.group(6)),
                "title": title,
                "artist": artist,
                "album": album,
                "active": active.group(1) == "true" if active else None,
            }
        )
    for candidate in candidates:
        if candidate["state"] in {"PLAYING", "PAUSED", "BUFFERING", "STOPPED"}:
            return candidate
    if candidates:
        return candidates[0]
    return {"state": "NONE", "state_code": 0, "title": None, "artist": None, "album": None}


def audio_state(adb: Adb, package: str) -> dict:
    pid = adb.pidof(package)
    if pid is None:
        return {"state": "no-pid", "pid": None}
    out = adb.shell("dumpsys audio", timeout=15)
    matches: list[dict] = []
    for line in out.splitlines():
        current = "AudioPlaybackConfiguration" in line and f"/{pid} " in line
        # Android 8.1/9 dumpsys audio lists players as
        # `ID:79 -- type:... -- u/pid:10068/3262 -- state:started -- attr:...`
        legacy = (
            "AudioPlaybackConfiguration" not in line
            and re.search(rf"\bu/pid:\d+/{pid}\b", line) is not None
            and parse_kv(line, "state") is not None
        )
        if not (current or legacy):
            continue
        state = parse_kv(line, "state")
        muted = parse_kv(line, "mutedState")
        device_ids = re.search(r"deviceIds:(\[[^\]]*\])", line)
        usage = re.search(r"usage=([^\s]+)", line)
        matches.append(
            {
                "state": state,
                "pid": pid,
                "muted": muted,
                "device_ids": device_ids.group(1) if device_ids else None,
                "usage": usage.group(1) if usage else None,
            }
        )
    for match in matches:
        if match["state"] == "started":
            return match
    if matches:
        return matches[0]
    return {"state": "missing", "pid": pid}


def media_volume(adb: Adb) -> dict | None:
    commands = (
        "cmd media_session volume --stream 3 --get",
        "media volume --stream 3 --get",
    )
    for command in commands:
        try:
            out = adb.shell(command, timeout=15)
        except Exception:  # noqa: BLE001
            continue
        match = re.search(
            r"volume is (\d+)(?:\s+in range \[(\d+)\.\.(\d+)\])?", out
        )
        if not match:
            continue
        return {
            "level": int(match.group(1)),
            "min": int(match.group(2)) if match.group(2) is not None else 0,
            "max": int(match.group(3)) if match.group(3) is not None else VOLUME_SCALE,
            "raw": out.strip(),
        }
    return None


def lower_media_volume_to(adb: Adb, target: int) -> None:
    """Lower the media stream only; never called with a value above current."""
    level = max(0, int(target))
    result = adb.run(
        "shell",
        f"cmd media_session volume --stream 3 --set {level}",
        timeout=15,
    )
    if result.returncode == 0 and "No shell command implementation" not in (
        result.stdout + result.stderr
    ):
        return
    adb.shell(f"media volume --stream 3 --set {level}", timeout=15)


def wakefulness(adb: Adb) -> str:
    out = adb.shell("dumpsys power", timeout=15)
    match = re.search(r"mWakefulness=(\w+)", out)
    return match.group(1) if match else "unknown"


def device_locked(adb: Adb) -> bool | None:
    try:
        out = adb.shell("dumpsys trust", timeout=15)
    except Exception:  # noqa: BLE001
        return None
    match = re.search(r"deviceLocked=(1|0|true|false)", out)
    if not match:
        return None
    return match.group(1) in {"1", "true"}


def foreground_component(adb: Adb) -> str | None:
    for command in ("dumpsys window displays", "dumpsys activity activities"):
        try:
            out = adb.shell(command, timeout=15)
        except Exception:  # noqa: BLE001
            continue
        match = re.search(
            r"(?:mCurrentFocus|mResumedActivity)[^\n]*?([A-Za-z0-9_.]+/[A-Za-z0-9_.$]+)",
            out,
        )
        if match:
            return match.group(1)
    return None


def in_foreground(adb: Adb, package: str) -> bool:
    component = foreground_component(adb)
    return bool(component and component.split("/")[0] == package)


def notification_media_check(adb: Adb, package: str) -> dict:
    out = adb.shell("dumpsys notification --noredact", timeout=20)
    lines = out.splitlines()
    for index, line in enumerate(lines):
        if package not in line:
            continue
        start = max(0, index - 4)
        end = min(len(lines), index + 40)
        block = "\n".join(lines[start:end])
        if (
            "MediaStyle" in block
            or "android.media" in block
            or "media" in line.lower()
            or "media" in block.lower()
        ):
            return {
                "found": True,
                "has_media_style": "MediaStyle" in block,
                "snippet": re.sub(r"\s+", " ", block)[:500],
            }
    return {"found": False, "has_media_style": False}


def scan_crashes(adb: Adb, package: str) -> list[str]:
    crash = adb.run("logcat", "-d", "-b", "crash", timeout=30).stdout
    main = adb.run("logcat", "-d", timeout=30).stdout
    hits: list[str] = []
    crash_lines = crash.splitlines()
    for index, line in enumerate(crash_lines):
        if package in line or f"ANR in {package}" in line:
            hits.append(line[:300])
        elif "FATAL EXCEPTION" in line:
            window = "\n".join(crash_lines[index : index + 15])
            if package in window:
                hits.append(line[:300])
    main_lines = main.splitlines()
    for index, line in enumerate(main_lines):
        if f"ANR in {package}" in line:
            hits.append(line[:300])
        elif "FATAL EXCEPTION" in line:
            # Main log FATAL lines carry Process: nearby; only include when the
            # app package is visible in the surrounding block.
            window = "\n".join(main_lines[index : index + 15])
            if package in window:
                hits.append(line[:300])
    deduped: list[str] = []
    for hit in hits:
        if hit not in deduped:
            deduped.append(hit)
    return deduped[:10]


class DeviceSession:
    def __init__(
        self, serial: str, package: str, note: Callable[[str], None] | None = None
    ) -> None:
        self.serial = serial
        self.package = package
        self.adb = Adb(serial)
        self.cdp: Cdp | None = None
        self.note_callback = note
        self.last_ui: dict = {}

    def note(self, message: str) -> None:
        if self.note_callback is not None:
            self.note_callback(message)

    # ---- CDP ------------------------------------------------------------
    def close_cdp(self) -> None:
        if self.cdp is not None:
            try:
                self.cdp.close()
            except Exception:  # noqa: BLE001
                pass
            self.cdp = None

    def connect_cdp_once(self) -> bool:
        port = self.adb.forward_webview(self.package)
        if not port:
            return False
        self.cdp = Cdp(port)
        return True

    def connect_cdp(self, timeout: float = 12.0) -> bool:
        self.close_cdp()
        deadline = time.time() + timeout
        last_error: object = "no WebView devtools socket (is this a debug build?)"
        while time.time() < deadline:
            try:
                if self.adb.pidof(self.package) is None:
                    time.sleep(0.3)
                    continue
                if self.connect_cdp_once():
                    return True
            except Exception as error:  # noqa: BLE001
                last_error = error
                self.close_cdp()
                time.sleep(0.5)
        self.note(f"CDP connect failed for {self.package}: {last_error}")
        return False

    def js(self, expression: str, await_promise: bool = False):
        if self.cdp is None:
            return None
        try:
            return self.cdp.evaluate(expression, await_promise=await_promise)
        except Exception as error:  # noqa: BLE001
            self.note(f"JS error: {str(error)[:180]}")
            self.close_cdp()
            return None

    def console_errors(self) -> list[str]:
        if self.cdp is None:
            return []
        try:
            return self.cdp.console_errors()
        except Exception:  # noqa: BLE001
            return []

    def ui_state(self) -> dict:
        if self.cdp is None:
            try:
                self.connect_cdp_once()
            except Exception:  # noqa: BLE001
                self.close_cdp()
        state = self.js(UI_STATE_JS) or {}
        if state:
            self.last_ui = state
        return state

    def content_ready(self, state: dict | None = None) -> bool:
        state = state if state is not None else self.ui_state()
        return bool(
            state.get("hasDashboard")
            or state.get("miniTitle")
            or state.get("hasNext")
            or state.get("hasShell")
        )

    # ---- native / UI state ---------------------------------------------
    def native(self) -> dict:
        return native_state(self.adb, self.package)

    def audio(self) -> dict:
        return audio_state(self.adb, self.package)

    def position_ms(self, native: dict | None = None) -> float:
        return compute_position_ms(
            self.adb, native if native is not None else self.native()
        )

    def wait_native(self, states: set[str], timeout: float = 12.0) -> dict:
        deadline = time.time() + timeout
        last: dict = {"state": "UNKNOWN"}
        while time.time() < deadline:
            last = self.native()
            if last.get("state") in states:
                return last
            time.sleep(0.25)
        return last

    def wait_audio(self, state: str, timeout: float = 5.0) -> dict:
        deadline = time.time() + timeout
        last: dict = {}
        while time.time() < deadline:
            last = self.audio()
            if last.get("state") == state:
                return last
            time.sleep(0.25)
        return last

    def wait_audio_not_started(self, timeout: float = 5.0) -> dict:
        deadline = time.time() + timeout
        last: dict = {}
        while time.time() < deadline:
            last = self.audio()
            if last.get("state") in {"paused", "idle", "stopped", "missing", "no-pid"}:
                return last
            time.sleep(0.25)
        return last

    def wait_ui_icon(self, icon: str, timeout: float = 6.0) -> dict:
        deadline = time.time() + timeout
        last: dict = {}
        while time.time() < deadline:
            last = self.ui_state()
            if last.get("icon") == icon:
                return last
            time.sleep(0.2)
        return last

    @staticmethod
    def titles_match(native_title: str | None, ui_title: str | None) -> bool:
        import re

        native = (native_title or "").strip()
        ui = (ui_title or "").strip()
        if not native or not ui:
            return False

        def clean(value: str) -> str:
            value = re.sub(
                r"\((?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?\)\s*$",
                "",
                value,
                flags=re.IGNORECASE,
            )
            value = re.sub(
                r"[-–—]\s*(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?\s*$",
                "",
                value,
                flags=re.IGNORECASE,
            )
            return value.strip() or value

        clean_native = clean(native)
        clean_ui = clean(ui)
        # Android MediaSession flattens metadata as "title, artist, album", so
        # a title containing a comma is parsed as a shorter native title plus
        # the remainder in the artist field.
        return clean_native == clean_ui or clean_ui.startswith(clean_native)

    def wait_sync(self, timeout: float = 6.0) -> bool:
        deadline = time.time() + timeout
        while time.time() < deadline:
            native = self.native()
            ui = self.ui_state()
            expected = "pause" if native.get("state") == "PLAYING" else "play"
            if native.get("state") in ("PLAYING", "PAUSED") and ui.get("icon") == expected:
                native_title = (native.get("title") or "").strip().lower()
                native_artist = (native.get("artist") or "").strip().lower()
                # Media privacy shield (default on in 1.0.10) publishes generic
                # "Sonarium / Playing|Paused" session metadata by design.
                shield_generic = native_title == "sonarium" and native_artist in {
                    "playing",
                    "paused",
                }
                if (
                    not native.get("title")
                    or shield_generic
                    or self.titles_match(native.get("title"), ui.get("miniTitle"))
                ):
                    return True
            time.sleep(0.25)
        return False

    def ensure_playing(self, timeout: float = 35.0) -> bool:
        deadline = time.time() + timeout
        native = self.native()
        if native.get("state") != "PLAYING":
            # Prefer explicit play over play-pause toggling, which can flip a
            # paused media session into recovery or back off unexpectedly.
            result = self.adb.run(
                "shell",
                "cmd media_session dispatch play",
                timeout=15,
            )
            if result.returncode != 0 or "No shell command implementation" in (
                result.stdout + result.stderr
            ):
                self.adb.shell("input keyevent KEYCODE_MEDIA_PLAY", timeout=15)
            native = self.wait_native(
                {"PLAYING"}, timeout=min(3.0, max(1.0, deadline - time.time()))
            )
        while time.time() < deadline:
            native = self.native()
            ui = self.ui_state()
            if native.get("state") == "PLAYING":
                audio = self.audio()
                if not ui.get("spinner") and audio.get("state") == "started":
                    self.ensure_room_for_tests()
                    return True
            elif ui.get("spinner"):
                # A provider is still resolving; do not toggle the transport.
                pass
            elif ui.get("icon") == "play":
                self.js(CLICK_TRANSPORT_JS)
            time.sleep(0.3)
        return False

    def ensure_room_for_tests(self) -> None:
        """Restart a nearly-finished queue track so tests don't race its end."""
        result = self.js(
            """(() => {
                try {
                    const A = window.SonariumAndroid;
                    const d = Number(A?.playbackDuration?.() || 0);
                    const p = Number(A?.playbackPosition?.() || 0);
                    if (d >= 180000 && p > Math.max(0, d - 140000)) {
                        A.playbackSeek?.(0);
                        return { seeked: true, durationMs: d, positionMs: p };
                    }
                    return { seeked: false, durationMs: d, positionMs: p };
                } catch (e) {
                    return { error: String(e) };
                }
            })()"""
        )
        if isinstance(result, dict) and result.get("seeked"):
            time.sleep(0.4)

    # ---- launching ------------------------------------------------------
    def launch(self, fresh: bool = False, timeout: float = 25.0) -> dict:
        if fresh:
            self.adb.force_stop(self.package)
            self.close_cdp()
            time.sleep(0.5)
        self.adb.wake()
        if wakefulness(self.adb) != "Awake":
            self.adb.shell("input keyevent KEYCODE_WAKEUP", timeout=15)
        self.adb.shell("wm dismiss-keyguard", timeout=15)
        t0 = time.time()
        self.adb.start(self.package)
        deadline = time.time() + timeout
        ready = False
        state: dict = {}
        while time.time() < deadline:
            if self.cdp is None:
                try:
                    self.connect_cdp_once()
                except Exception:  # noqa: BLE001
                    self.close_cdp()
            if self.cdp is not None:
                state = self.ui_state()
                if self.content_ready(state):
                    ready = True
                    break
            time.sleep(0.4)
        return {"seconds": time.time() - t0, "ready": ready, "ui": state}

    def restore_foreground(self, timeout: float = 20.0) -> dict:
        result = self.launch(fresh=False, timeout=timeout)
        return {
            "ready": result["ready"],
            "seconds": result["seconds"],
            "foreground": in_foreground(self.adb, self.package),
            "ui": self.ui_state(),
        }

    def in_foreground(self) -> bool:
        return in_foreground(self.adb, self.package)

    # ---- stream server auth probe --------------------------------------
    def stream_server_info(self) -> dict:
        value = self.js(
            """(async () => {
                try {
                    const internals = window.__TAURI_INTERNALS__;
                    if (!internals || typeof internals.invoke !== 'function') {
                        return { error: 'window.__TAURI_INTERNALS__.invoke is unavailable' };
                    }
                    const port = await internals.invoke('stream_server_port');
                    const token = await internals.invoke('stream_server_token');
                    return { port, token };
                } catch (error) {
                    return { error: String(error) };
                }
            })()""",
            await_promise=True,
        )
        return value if isinstance(value, dict) else {"error": f"bad CDP result: {value!r}"}

    def probe_stream_auth(self) -> dict:
        info = self.stream_server_info()
        error = info.get("error")
        port = info.get("port")
        token = info.get("token")
        result: dict = {
            "port": port,
            "token_length": len(token) if isinstance(token, str) else 0,
            "token_fingerprint": None,
            "missing_token_status": None,
            "wrong_token_status": None,
            "valid_token_local_status": None,
            "valid_token_stream_status": None,
            "info_ok": False,
            "error": error,
        }
        if (
            error
            or not isinstance(port, int)
            or not (1 <= port <= 65535)
            or not isinstance(token, str)
            or not token
        ):
            result["error"] = error or f"invalid stream server info: {info!r}"
            return result
        result["info_ok"] = True
        result["token_fingerprint"] = hashlib.sha256(token.encode()).hexdigest()[:12]
        try:
            local_port = self.adb.forward_port(port)
        except Exception as forward_error:  # noqa: BLE001
            result["error"] = f"forward failed: {forward_error}"
            return result

        def status(path: str):
            url = f"http://127.0.0.1:{local_port}{path}"
            request = urllib.request.Request(url, method="GET")
            try:
                with urllib.request.urlopen(request, timeout=6) as response:
                    response.read(256)
                    return response.status
            except urllib.error.HTTPError as http_error:
                try:
                    http_error.read(256)
                except Exception:  # noqa: BLE001
                    pass
                return http_error.code
            except Exception as request_error:  # noqa: BLE001
                return f"error:{request_error}"

        encoded_token = urllib.parse.quote(token, safe="")
        wrong_token = "sonarium-wrong-token-probe"
        result["missing_token_status"] = status("/local/nonexistent")
        result["wrong_token_status"] = status(
            f"/local/nonexistent?token={wrong_token}"
        )
        result["valid_token_local_status"] = status(
            f"/local/nonexistent?token={encoded_token}"
        )
        result["valid_token_stream_status"] = status(
            f"/stream/not-base64?token={encoded_token}"
        )
        return result
