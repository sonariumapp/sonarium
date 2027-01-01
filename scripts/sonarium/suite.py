"""Light and heavy device torture suites for Sonarium scripts."""

from __future__ import annotations

import json
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

from . import SUITE_NAME
from .adb import dump_json
from .device import (
    CLICK_NEXT_JS,
    CLICK_TRANSPORT_JS,
    START_FRAME_MONITOR_JS,
    STOP_FRAME_MONITOR_JS,
    UI_STATE_JS,
    VOLUME_MAX_LOW,
    VOLUME_SCALE,
    DeviceSession,
    compute_position_ms,
    device_locked,
    lower_media_volume_to,
    media_volume,
    notification_media_check,
    scan_crashes,
    wakefulness,
)

RESULTS_DIR = Path("/tmp/opencode/sonarium-scripts")
DEFAULT_PACKAGE = "com.sonarium.app.debug"
BACKUP_PASSPHRASE = "sonarium-device-test-passphrase"
WRONG_PASSPHRASE = "sonarium-wrong-passphrase"

SETTINGS_OPEN_JS = r"""
(() => Boolean(
  document.querySelector('[data-testid=settings-panel-header]') ||
  [...document.querySelectorAll('input[type=file]')].some(
    (input) => (input.accept || '').includes('.snb')
  )
))()
"""

BACKUP_PANEL_VISIBLE_JS = r"""
(() => Boolean(
  [...document.querySelectorAll('input[type=file]')].some(
    (input) => (input.accept || '').includes('.snb')
  )
))()
"""

CLICK_SETTINGS_GENERAL_JS = r"""
(() => {
  const item = document.querySelector('[data-testid=settings-navigation-item-general]');
  if (item) {
    item.click();
    return 'item';
  }
  const chips = [...document.querySelectorAll('[data-testid^=settings-navigation-item-]')]
    .filter((el) => (el.innerText || '').trim() === 'General' || (el.innerText || '').trim() === 'Settings');
  if (chips.length) {
    chips[0].click();
    return 'chip';
  }
  return null;
})()
"""

PREFERENCES_NAV_STATE_JS = r"""
(() => {
  const menu = [...document.querySelectorAll('button')]
    .find((b) => (b.getAttribute('aria-label') || '') === 'Menu');
  const items = [...document.querySelectorAll('[data-testid=sidebar-navigation-item]')]
    .filter((el) => (el.textContent || '').trim() === 'Preferences');
  const visible = items.some((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < window.innerWidth;
  });
  return { hasMenu: Boolean(menu), prefsCount: items.length, prefsVisible: visible };
})()
"""

CLICK_MENU_JS = r"""
(() => {
  const buttons = [...document.querySelectorAll('button')]
    .filter((b) => (b.getAttribute('aria-label') || '') === 'Menu');
  const visible = buttons.filter((b) => {
    const rect = b.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < window.innerWidth;
  });
  const button = visible[visible.length - 1] || buttons[buttons.length - 1];
  if (!button) return false;
  button.click();
  return true;
})()
"""

CLICK_PREFERENCES_JS = r"""
(() => {
  const items = [...document.querySelectorAll('[data-testid=sidebar-navigation-item]')]
    .filter((el) => (el.textContent || '').trim() === 'Preferences');
  if (items.length) {
    items[items.length - 1].click();
    return 'sidebar';
  }
  const candidates = [...document.querySelectorAll('button,[role=button],a,div,span')]
    .filter((el) => (el.textContent || '').trim() === 'Preferences');
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const el = candidates[index];
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      el.click();
      return 'text';
    }
  }
  if (candidates.length) {
    candidates[candidates.length - 1].click();
    return 'text-hidden';
  }
  return null;
})()
"""

BACKUP_CAPTURE_INSTALL_JS = r"""
(() => {
  const internals = window.__TAURI_INTERNALS__;
  if (!internals || typeof internals.invoke !== 'function') return false;
  if (!window.__sonariumTestOrigInvoke) {
    window.__sonariumTestOrigInvoke = internals.invoke;
    internals.invoke = function (cmd, args, options) {
      const result = window.__sonariumTestOrigInvoke.call(this, cmd, args, options);
      if (cmd === 'backup_create' && result && typeof result.then === 'function') {
        result.then((data) => {
          if (typeof data === 'string') window.__sonariumTestBackup = data;
        }).catch(() => {});
      }
      return result;
    };
  }
  window.__sonariumTestBackup = null;
  return Boolean(window.__sonariumTestOrigInvoke);
})()
"""

CLICK_EXPORT_BACKUP_JS = r"""
(() => {
  const button = [...document.querySelectorAll('button')]
    .find((b) => /^export backup$/i.test((b.innerText || '').trim()));
  if (!button) return null;
  button.scrollIntoView({ block: 'center' });
  button.click();
  return 'ok';
})()
"""

EXPORT_DIALOG_JS = r"""
(() => [...document.querySelectorAll('input[type=password]')].filter(
  (input) => /passphrase/i.test(input.placeholder || ''),
).length >= 2)()
"""

RESTORE_DIALOG_JS = r"""
(() => [...document.querySelectorAll('input[type=password]')].some(
  (input) => /^passphrase$/i.test((input.placeholder || '').trim()),
))()
"""

INJECT_BACKUP_FILE_JS = r"""
(() => {
  const data = window.__sonariumTestBackup;
  if (typeof data !== 'string' || data.length < 100) return 'no-backup-data';
  const input = [...document.querySelectorAll('input[type=file]')]
    .find((candidate) => (candidate.accept || '').includes('.snb'));
  if (!input) return 'no-snb-input';
  try {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'sonarium-test.snb', { type: 'application/octet-stream' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  } catch (error) {
    return String(error);
  }
})()
"""


def _fill_password_inputs_js(passphrase: str, count: int | None) -> str:
    value = json.dumps(passphrase)
    if count == 2:
        select = (
            "const targets = [...document.querySelectorAll('input[type=password]')]"
            ".filter((input) => /passphrase/i.test(input.placeholder || '')).slice(0, 2);"
        )
        expected = "if (targets.length < 2) return 'missing-inputs';"
    else:
        select = (
            "const all = [...document.querySelectorAll('input[type=password]')];\n"
            "  const target = all.find((input) => /^passphrase$/i.test((input.placeholder || '').trim())) || all[all.length - 1];\n"
            "  const targets = target ? [target] : [];"
        )
        expected = "if (!targets.length) return 'missing-input';"
    return f"""
(() => {{
  {select}
  {expected}
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  for (const input of targets) {{
    setter.call(input, {value});
    input.dispatchEvent(new Event('input', {{ bubbles: true }}));
    input.dispatchEvent(new Event('change', {{ bubbles: true }}));
  }}
  return 'ok';
}})()
"""


def _click_dialog_button_js(label: str) -> str:
    wanted = json.dumps(label.lower())
    return f"""
(() => {{
  const dialogButtons = [...document.querySelectorAll('[role=dialog] button')];
  const buttons = dialogButtons.length > 0 ? dialogButtons : [...document.querySelectorAll('button')];
  const visible = buttons.filter((b) => {{
    const rect = b.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }});
  let button = visible
    .filter((b) => (b.innerText || '').trim().toLowerCase() === {wanted})
    .pop();
  if (!button) {{
    const dialogs = [...document.querySelectorAll('[role=dialog]')];
    const dialog = dialogs.find((d) => d.querySelectorAll('input[type=password]').length >= 1) || document;
    button = [...dialog.querySelectorAll('button')].pop();
  }}
  if (!button) return 'no-button';
  if (button.disabled) return 'button-disabled';
  button.click();
  return 'ok';
}})()
"""


class SonariumSuite:
    def __init__(
        self,
        serial: str,
        profile: str,
        package: str = DEFAULT_PACKAGE,
        screen_off: bool = False,
        skip: set[str] | None = None,
        results_dir: Path = RESULTS_DIR,
    ) -> None:
        self.serial = serial
        self.profile = profile
        self.package = package
        self.screen_off = screen_off
        self.skip_names = skip or set()
        self.checks: list[dict] = []
        self.failures: list[str] = []
        self.notes: list[str] = []
        self.skipped: list[dict] = []
        self.started_at = time.time()
        self.result_path = results_dir / f"{serial}-{profile}.json"
        self.device = DeviceSession(serial, package, note=self.note)
        self.meta: dict = {
            "suite": SUITE_NAME,
            "profile": profile,
            "serial": serial,
            "package": package,
            "screenOff": screen_off,
        }
        self.volume_initial: int | None = None
        self.token_fingerprints: list[str] = []

    @property
    def adb(self):
        return self.device.adb

    # ---- reporting -----------------------------------------------------
    @staticmethod
    def _format_detail(detail: object) -> str:
        if isinstance(detail, str):
            return detail
        try:
            return json.dumps(detail, ensure_ascii=False, default=str)
        except Exception:  # noqa: BLE001
            return str(detail)

    def check(self, name: str, ok: bool, detail: object = "") -> bool:
        entry = {"name": name, "ok": bool(ok), "detail": detail}
        self.checks.append(entry)
        text = self._format_detail(detail) if detail != "" else ""
        print(
            f"[{'PASS' if ok else 'FAIL'}] {name}"
            + (f" :: {text[:300]}" if text else ""),
            flush=True,
        )
        if not ok:
            self.failures.append(f"{name}: {text}")
        return bool(ok)

    def note(self, message: str) -> None:
        print(f"[INFO] {message}", flush=True)
        self.notes.append(message)

    def skip(self, name: str, reason: str) -> None:
        print(f"[SKIP] {name} :: {reason}", flush=True)
        self.skipped.append({"name": name, "reason": reason})
        self.notes.append(f"skipped {name}: {reason}")

    # ---- shared helpers ------------------------------------------------
    def js(self, expression: str, await_promise: bool = False):
        return self.device.js(expression, await_promise=await_promise)

    def wait_js(self, expression: str, timeout: float = 8.0, interval: float = 0.25):
        deadline = time.time() + timeout
        while time.time() < deadline:
            value = self.js(expression)
            if value:
                return value
            time.sleep(interval)
        return None

    @staticmethod
    def _normalize_title(title: str) -> str:
        import re

        cleaned = re.sub(
            r"\((?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?\)\s*$",
            "",
            title,
            flags=re.IGNORECASE,
        )
        cleaned = re.sub(
            r"[-–—]\s*(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?\s*$",
            "",
            cleaned,
            flags=re.IGNORECASE,
        )
        return cleaned.strip() or title

    @classmethod
    def _titles_match(cls, native: dict, ui: dict) -> bool:
        native_title = (native.get("title") or "").strip()
        ui_title = (ui.get("miniTitle") or "").strip()
        if not native_title or not ui_title:
            return False
        normalized_native = cls._normalize_title(native_title)
        normalized_ui = cls._normalize_title(ui_title)
        # The media privacy shield (on by default in 1.0.10) deliberately
        # publishes generic session metadata while the in-app UI keeps the
        # real track title. Accept that generic surface, not a wrong title.
        native_artist = (native.get("artist") or "").strip().lower()
        if normalized_native.lower() == "sonarium" and native_artist in {
            "playing",
            "paused",
        }:
            return True
        # Android flattens MediaSession metadata as "title, artist, album", so
        # comma-containing titles appear truncated in dumpsys.
        return normalized_native == normalized_ui or normalized_ui.startswith(
            normalized_native
        )

    @staticmethod
    def _ui_consistent(native: dict, ui: dict) -> bool:
        state = native.get("state")
        icon = ui.get("icon")
        if state == "PLAYING":
            return icon == "pause"
        if state == "PAUSED":
            return icon == "play"
        # Stopped/absent native session must not claim playing in the UI.
        return icon != "pause"

    def open_preferences_ui(self, timeout: float = 15.0) -> bool:
        def settings_open() -> bool:
            return bool(self.js(SETTINGS_OPEN_JS))

        def backup_panel_visible() -> bool:
            return bool(self.js(BACKUP_PANEL_VISIBLE_JS))

        def ensure_backup_panel() -> bool:
            if backup_panel_visible():
                return True
            for _ in range(3):
                if self.js(CLICK_SETTINGS_GENERAL_JS):
                    time.sleep(0.35)
                    if backup_panel_visible():
                        return True
                time.sleep(0.2)
            return backup_panel_visible()

        if settings_open():
            return ensure_backup_panel()
        deadline = time.time() + timeout
        last_state: object = None
        while time.time() < deadline:
            state = self.js(PREFERENCES_NAV_STATE_JS) or {}
            last_state = state
            if not state.get("prefsVisible"):
                self.js(CLICK_MENU_JS)
                time.sleep(0.45)
            clicked = self.js(CLICK_PREFERENCES_JS)
            if clicked:
                poll = time.time() + 2.0
                while time.time() < poll:
                    if settings_open():
                        # Preferences can open in a pane without changing the
                        # URL; make sure the general Settings content with the
                        # backup panel is the active pane.
                        return ensure_backup_panel()
                    time.sleep(0.2)
            time.sleep(0.25)
        self.note(f"Preferences navigation failed; last nav state={last_state}")
        return settings_open() and ensure_backup_panel()

    def _restore_health_checks(self) -> None:
        native = self.device.native()
        ui = self.device.ui_state()
        audio = self.device.audio()
        self.check(
            "backup restore stops old native playback",
            native.get("state") != "PLAYING" and audio.get("state") != "started",
            {"native": native, "audio": audio},
        )
        self.check(
            "post-restore UI state agrees with native",
            self._ui_consistent(native, ui),
            {"native": native.get("state"), "ui": ui.get("icon"), "title": ui.get("miniTitle")},
        )
        self.check(
            "post-restore audio state agrees with native",
            (native.get("state") == "PLAYING") == (audio.get("state") == "started"),
            {"native": native.get("state"), "audio": audio},
        )
        time.sleep(0.6)
        errors = self.device.console_errors()
        # Tauri can invoke an old-page IPC callback just as the restored
        # WebView reloads; its own console message calls this a reload race
        # while Rust finishes an async command. Ignore only that exact
        # platform noise, not app errors.
        reload_noise = "Cannot read properties of undefined (reading 'runCallback')"
        filtered = [error for error in errors if reload_noise not in error]
        if len(filtered) != len(errors):
            self.note(
                f"ignored {len(errors) - len(filtered)} Tauri reload callback race message(s)"
            )
        self.check(
            "console clean after restore",
            self.device.cdp is not None and not filtered,
            filtered[:5],
        )

    # ---- tests ---------------------------------------------------------
    def test_preflight(self) -> None:
        adb = self.adb
        self.device.adb.wake()
        info = adb.android_version()
        self.meta.update(
            {
                "device": info.get("ro.product.model"),
                "manufacturer": info.get("ro.product.manufacturer"),
                "android": info.get("ro.build.version.release"),
                "sdk": info.get("ro.build.version.sdk"),
            }
        )
        locked = device_locked(adb)
        self.check(
            "preflight device unlocked",
            locked is not True,
            f"deviceLocked={locked}",
        )
        installed = self.package in adb.shell("pm list packages", timeout=20)
        package_dump = adb.shell(f"dumpsys package {self.package}", timeout=20)
        version_match = re.search(r"versionName=([^\s]+)", package_dump)
        version = version_match.group(1) if version_match else None
        self.meta["version"] = version
        self.meta["installed"] = installed
        self.check(
            "preflight package/version present",
            installed and bool(version),
            f"{self.package} versionName={version} installed={installed}",
        )
        volume = media_volume(adb)
        self.volume_initial = volume.get("level") if volume else None
        if volume and volume.get("level") is not None and volume["level"] > VOLUME_MAX_LOW:
            self.note(
                f"media volume {volume['level']} is above {VOLUME_MAX_LOW}/{VOLUME_SCALE}; "
                f"lowering to {VOLUME_MAX_LOW} (volume is never raised)"
            )
            lower_media_volume_to(adb, VOLUME_MAX_LOW)
            time.sleep(0.3)
            volume = media_volume(adb)
        detail = (
            f"level={volume['level']}/{volume['max']} kept <= {VOLUME_MAX_LOW}/{VOLUME_SCALE}"
            if volume
            else "could not read media volume"
        )
        self.check(
            f"preflight media volume kept low (<={VOLUME_MAX_LOW}/{VOLUME_SCALE})",
            bool(volume)
            and volume.get("level") is not None
            and volume["level"] <= VOLUME_MAX_LOW,
            detail,
        )
        self.note(
            f"device {info.get('ro.product.model')} Android {info.get('ro.build.version.release')} "
            f"package={self.package} version={version} locked={locked} volume={self.volume_initial}"
        )

    def test_cold_start_and_play(self) -> None:
        launch = self.device.launch(fresh=True)
        self.check(
            "cold start content ready < 15s",
            launch["ready"] and launch["seconds"] < 15,
            {"seconds": round(launch["seconds"], 2), "ready": launch["ready"]},
        )
        t0 = time.time()
        ok = self.device.ensure_playing(timeout=55)
        play_ready = time.time() - t0
        native = self.device.native()
        audio = self.device.wait_audio("started", timeout=4.0)
        ui = self.device.ui_state()
        self.check(
            "cold start reaches native Media3 PLAYING",
            ok and native.get("state") == "PLAYING",
            {"native": native, "readySeconds": round(play_ready, 2)},
        )
        self.check(
            "audio track started",
            audio.get("state") == "started",
            audio,
        )
        expected_icon = "pause" if native.get("state") == "PLAYING" else "play"
        self.check(
            "UI mirrors native playing",
            native.get("state") == "PLAYING" and ui.get("icon") == expected_icon,
            {"native": native.get("state"), "icon": ui.get("icon")},
        )
        self.check(
            "UI title matches native metadata",
            self._titles_match(native, ui),
            {"native": native.get("title"), "ui": ui.get("miniTitle")},
        )
        self.note(f"cold play ready in {play_ready:.2f}s")

    def test_media_key_pause_play(self) -> None:
        ready = self.device.ensure_playing()
        self.check(
            "media key test starts from native PLAYING",
            ready,
            self.device.native(),
        )
        if not ready:
            self.skip("media_key_pause_play", "playback was not playing before media key test")
            return
        before = self.device.native()
        self.adb.shell("input keyevent 85", timeout=15)
        paused = self.device.wait_native({"PAUSED"}, timeout=5)
        ui_pause = self.device.wait_ui_icon("play", timeout=6)
        audio_pause = self.device.wait_audio_not_started(timeout=4)
        self.check(
            "media key pauses native",
            paused.get("state") == "PAUSED",
            paused,
        )
        self.check(
            "UI icon follows native pause",
            ui_pause.get("icon") == "play",
            ui_pause,
        )
        self.check(
            "audio track pauses with native",
            audio_pause.get("state") != "started",
            audio_pause,
        )
        self.adb.shell("input keyevent 85", timeout=15)
        playing = self.device.wait_native({"PLAYING"}, timeout=6)
        ui_play = self.device.wait_ui_icon("pause", timeout=6)
        audio_play = self.device.wait_audio("started", timeout=5)
        self.check(
            "media key resumes native",
            playing.get("state") == "PLAYING",
            playing,
        )
        self.check(
            "UI icon follows native resume",
            ui_play.get("icon") == "pause",
            ui_play,
        )
        self.check(
            "audio track resumes with native",
            audio_play.get("state") == "started",
            audio_play,
        )
        self.check(
            "media key keeps same track",
            playing.get("title") == before.get("title"),
            {"before": before.get("title"), "after": playing.get("title")},
        )

    def test_background_home(self) -> None:
        self.device.ensure_playing()
        self.adb.shell("input keyevent 3", timeout=15)
        time.sleep(1.5)
        first = self.device.native()
        pos1 = compute_position_ms(self.adb, first)
        time.sleep(5.5)
        second = self.device.native()
        pos2 = compute_position_ms(self.adb, second)
        # AudioTrack config can briefly report paused during the background
        # route/offload handoff; allow a short settle window.
        audio = self.device.wait_audio("started", timeout=3.0)
        self.check(
            "HOME keeps native PLAYING",
            first.get("state") == "PLAYING" and second.get("state") == "PLAYING",
            {"first": first.get("state"), "second": second.get("state")},
        )
        self.check(
            "HOME playback position advances",
            pos2 - pos1 >= 3500,
            f"delta={(pos2 - pos1):.0f}ms",
        )
        self.check(
            "HOME audio track stays started",
            audio.get("state") == "started",
            audio,
        )
        launch = self.device.launch(fresh=False)
        time.sleep(0.7)
        self.check(
            "returning to app keeps UI synced",
            launch["ready"] and self.device.wait_sync(timeout=6),
            {"native": self.device.native(), "ui": self.device.ui_state()},
        )

    def test_app_switch_settings(self) -> None:
        self.device.ensure_playing()
        self.adb.shell("am start -a android.settings.SETTINGS", timeout=30)
        time.sleep(1.2)
        first = self.device.native()
        pos1 = compute_position_ms(self.adb, first)
        time.sleep(4.5)
        second = self.device.native()
        pos2 = compute_position_ms(self.adb, second)
        self.check(
            "app switch keeps native PLAYING",
            first.get("state") == "PLAYING" and second.get("state") == "PLAYING",
            {"first": first.get("state"), "second": second.get("state")},
        )
        self.check(
            "app switch position advances",
            pos2 - pos1 >= 2800,
            f"delta={(pos2 - pos1):.0f}ms",
        )
        launch = self.device.launch(fresh=False)
        time.sleep(0.7)
        self.check(
            "return from settings UI synced",
            launch["ready"] and self.device.wait_sync(timeout=6),
            {"native": self.device.native(), "ui": self.device.ui_state()},
        )

    def test_screen_off_media_keys(self) -> None:
        if not self.screen_off:
            self.skip(
                "screen-off media keys",
                "auto-skipped: opt in with --screen-off to avoid secure PIN lockout",
            )
            return
        self.device.ensure_playing()
        if wakefulness(self.adb) != "Awake":
            self.adb.wake()
            time.sleep(0.5)
        self.adb.shell("input keyevent 26", timeout=15)
        deadline = time.time() + 5
        sleep_state = wakefulness(self.adb)
        while time.time() < deadline and sleep_state == "Awake":
            time.sleep(0.25)
            sleep_state = wakefulness(self.adb)
        try:
            self.check("screen turns off", sleep_state != "Awake", sleep_state)
            time.sleep(1.0)
            first = self.device.native()
            pos1 = compute_position_ms(self.adb, first)
            time.sleep(5.0)
            second = self.device.native()
            pos2 = compute_position_ms(self.adb, second)
            self.check(
                "screen-off keeps native PLAYING",
                first.get("state") == "PLAYING" and second.get("state") == "PLAYING",
                {"first": first.get("state"), "second": second.get("state")},
            )
            self.check(
                "screen-off position advances",
                pos2 - pos1 >= 3000,
                f"delta={(pos2 - pos1):.0f}ms",
            )
            self.adb.shell("input keyevent 85", timeout=15)
            paused = self.device.wait_native({"PAUSED"}, timeout=5)
            self.check(
                "screen-off media key pauses",
                paused.get("state") == "PAUSED",
                paused,
            )
            self.adb.shell("input keyevent 85", timeout=15)
            playing = self.device.wait_native({"PLAYING"}, timeout=6)
            self.check(
                "screen-off media key resumes",
                playing.get("state") == "PLAYING",
                playing,
            )
        finally:
            self.adb.shell("input keyevent KEYCODE_WAKEUP", timeout=15)
            self.adb.shell("wm dismiss-keyguard", timeout=15)
            time.sleep(1.0)
            if device_locked(self.adb) is True:
                self.note(
                    "device is still locked after screen-off test; unlock it manually "
                    "or rerun without --screen-off on secure-lock devices"
                )
            self.device.launch(fresh=False)
            time.sleep(0.5)
        self.check(
            "after unlock UI synced",
            self.device.wait_sync(timeout=6),
            {"native": self.device.native(), "ui": self.device.ui_state()},
        )

    def test_rapid_skip_burst(self) -> None:
        self.device.ensure_playing()
        before = self.device.native()
        self.js(START_FRAME_MONITOR_JS)
        clicked = 0
        for _ in range(4):
            if self.js(CLICK_NEXT_JS):
                clicked += 1
            time.sleep(0.12)
        immediate_ui = self.device.ui_state()
        deadline = time.time() + 40
        settled = False
        native: dict = {}
        ui: dict = {}
        while time.time() < deadline:
            native = self.device.native()
            ui = self.device.ui_state()
            if (
                native.get("state") == "PLAYING"
                and not ui.get("spinner")
                and ui.get("icon") == "pause"
                and self._titles_match(native, ui)
            ):
                settled = True
                break
            time.sleep(0.5)
        max_frame = self.js(STOP_FRAME_MONITOR_JS)
        native = self.device.native()
        ui = self.device.ui_state()
        self.check(
            "rapid next burst accepted 4 clicks",
            clicked == 4,
            f"clicked={clicked}",
        )
        self.check(
            "rapid skip keeps UI rendering (<120ms frame gap)",
            max_frame is not None and max_frame < 120,
            f"max frame={max_frame}ms immediate={immediate_ui.get('icon')}/{immediate_ui.get('spinner')}",
        )
        self.check(
            "rapid skip settles back to playing",
            settled,
            {"native": native, "ui": ui},
        )
        self.check(
            "rapid skip leaves a valid track",
            bool(native.get("title")),
            {"before": before.get("title"), "after": native.get("title")},
        )
        self.check(
            "rapid skip UI matches native title",
            self._titles_match(native, ui),
            {"native": native.get("title"), "ui": ui.get("miniTitle")},
        )
        self.check(
            "rapid skip leaves no visible error",
            not ui.get("error"),
            ui.get("error"),
        )

    def test_token_auth_probe(self, label: str = "token auth probe") -> None:
        result = self.device.probe_stream_auth()
        fingerprint = result.get("token_fingerprint")
        if fingerprint:
            self.token_fingerprints.append(fingerprint)
        self.check(
            f"{label}: stream_server_port + token available",
            bool(result.get("info_ok")),
            {
                "port": result.get("port"),
                "token_length": result.get("token_length"),
                "fingerprint": fingerprint,
                "error": result.get("error"),
            },
        )
        self.check(
            f"{label}: /local/nonexistent missing token -> 403",
            result.get("missing_token_status") == 403,
            {"status": result.get("missing_token_status")},
        )
        self.check(
            f"{label}: /local/nonexistent wrong token -> 403",
            result.get("wrong_token_status") == 403,
            {"status": result.get("wrong_token_status")},
        )
        self.check(
            f"{label}: /local/nonexistent correct token -> 404",
            result.get("valid_token_local_status") == 404,
            {"status": result.get("valid_token_local_status")},
        )
        self.check(
            f"{label}: /stream/not-base64 correct token -> 400",
            result.get("valid_token_stream_status") == 400,
            {"status": result.get("valid_token_stream_status")},
        )

    def test_token_auth_probe_repeated(self) -> None:
        self.test_token_auth_probe(label="token auth probe (repeated)")
        if len(self.token_fingerprints) >= 2:
            if self.token_fingerprints[-1] == self.token_fingerprints[-2]:
                self.note(
                    "stream server token fingerprint unchanged since previous probe"
                )
            else:
                self.note(
                    "stream server token rotated since previous probe (per-launch token)"
                )

    def test_backup_restore_while_playing(self) -> None:
        self.device.ensure_playing()
        before = self.device.native()
        opened = self.open_preferences_ui()
        self.check(
            "Preferences UI opens",
            opened,
            {"opened": opened, "ui": self.device.ui_state()},
        )
        if not opened:
            return
        capture = self.js(BACKUP_CAPTURE_INSTALL_JS)
        self.check("backup create instrumentation installed", bool(capture), capture)
        if not capture:
            return
        clicked = self.js(CLICK_EXPORT_BACKUP_JS)
        self.check("Export backup button clicked", clicked == "ok", clicked)
        if clicked != "ok":
            return
        dialog_ready = self.wait_js(EXPORT_DIALOG_JS, timeout=8)
        self.check(
            "backup export passphrase dialog opens",
            bool(dialog_ready),
            dialog_ready,
        )
        if not dialog_ready:
            return
        filled = self.js(_fill_password_inputs_js(BACKUP_PASSPHRASE, count=2))
        self.check("backup export passphrase fields filled", filled == "ok", filled)
        if filled != "ok":
            return
        time.sleep(0.2)
        submitted = self.js(_click_dialog_button_js("Export"))
        self.check(
            "backup export submitted through Preferences UI",
            submitted == "ok",
            submitted,
        )
        if submitted != "ok":
            return
        export_state: dict = {}
        export_ok = False
        deadline = time.time() + 20
        while time.time() < deadline:
            export_state = (
                self.js(
                    """(() => {
                        const dialogOpen = [...document.querySelectorAll('input[type=password]')]
                          .filter((input) => /passphrase/i.test(input.placeholder || '')).length >= 2;
                        const body = document.body?.innerText || '';
                        return {
                          capturedLen: typeof window.__sonariumTestBackup === 'string'
                            ? window.__sonariumTestBackup.length : 0,
                          dialogOpen,
                          savedToast: /backup saved|saved to downloads/i.test(body),
                          bodyTail: body.slice(-300),
                        };
                    })()"""
                )
                or {}
            )
            if not export_state.get("dialogOpen"):
                # Dialog closed without error means the Android export path
                # ran; the file is written by the app's native bridge.
                export_ok = True
                break
            time.sleep(0.4)
        self.check(
            "backup export succeeds via Preferences UI",
            export_ok,
            export_state,
        )
        if not export_ok:
            return
        # Capture a fresh copy for the restore input directly from the Tauri
        # command. Wrapping window.__TAURI_INTERNALS__.invoke is not reliable
        # once the bundled invoke function has captured its own reference.
        backup_len = self.js(
            """(async () => {
                try {
                    const data = await window.__TAURI_INTERNALS__.invoke(
                        'backup_create',
                        { passphrase: 'sonarium-device-test-passphrase' },
                    );
                    if (typeof data !== 'string') return String(data);
                    window.__sonariumTestBackup = data;
                    return data.length;
                } catch (error) {
                    return 'ERR:' + String(error);
                }
            })()""",
            await_promise=True,
        )
        self.check(
            "backup data captured for restore",
            isinstance(backup_len, int) and backup_len > 1000,
            backup_len,
        )
        if not (isinstance(backup_len, int) and backup_len > 1000):
            return
        self.note(
            f"backup export UI closed cleanly; captured {backup_len} base64 chars for restore"
        )

        injected = self.js(INJECT_BACKUP_FILE_JS)
        self.check(
            "backup .snb file injected into restore input",
            injected == "ok",
            injected,
        )
        if injected != "ok":
            return
        restore_dialog = self.wait_js(RESTORE_DIALOG_JS, timeout=8)
        self.check(
            "backup restore passphrase dialog opens",
            bool(restore_dialog),
            restore_dialog,
        )
        if not restore_dialog:
            return
        wrong_fill = self.js(_fill_password_inputs_js(WRONG_PASSPHRASE, count=None))
        if wrong_fill == "ok":
            time.sleep(0.2)
            self.js(_click_dialog_button_js("Restore"))
        wrong_state: dict = {}
        wrong_rejected = False
        deadline = time.time() + 8
        while time.time() < deadline:
            wrong_state = (
                self.js(
                    """(() => {
                        const dialog = [...document.querySelectorAll('[role=dialog]')]
                          .find((d) => d.querySelectorAll('input[type=password]').length >= 1);
                        const body = document.body?.innerText || '';
                        return {
                          dialogOpen: Boolean(dialog),
                          wrongError: /wrong passphrase|corrupt backup/i.test(body),
                          bodyTail: body.slice(-400),
                        };
                    })()"""
                )
                or {}
            )
            if wrong_state.get("dialogOpen") and wrong_state.get("wrongError"):
                wrong_rejected = True
                break
            time.sleep(0.25)
        self.check(
            "backup restore rejects wrong passphrase",
            wrong_fill == "ok" and wrong_rejected,
            {"fill": wrong_fill, **wrong_state},
        )
        if not wrong_state.get("dialogOpen"):
            return
        time.sleep(0.25)
        # Clear collected console events so the post-restore check is about the
        # reload and restored session, not earlier warnings.
        self.device.console_errors()
        before_origin = self.js("performance.timeOrigin")
        if not isinstance(before_origin, (int, float)) and self.device.cdp is not None:
            try:
                before_origin = self.device.cdp.evaluate("performance.timeOrigin")
            except Exception:  # noqa: BLE001
                before_origin = None
        correct_fill = self.js(_fill_password_inputs_js(BACKUP_PASSPHRASE, count=None))
        if correct_fill == "ok":
            time.sleep(0.2)
            submitted = self.js(_click_dialog_button_js("Restore"))
        else:
            submitted = correct_fill
        self.check(
            "backup restore submitted through Preferences UI",
            correct_fill == "ok" and submitted == "ok",
            {"fill": correct_fill, "submit": submitted},
        )
        if correct_fill != "ok" or submitted != "ok":
            return

        # Keep the CDP connection if possible so reload console errors are seen;
        # reconnect if the target/socket drops during the reload.
        reloaded = False
        content_ready = False
        last_state: dict = {}
        deadline = time.time() + 25
        while time.time() < deadline:
            if self.device.cdp is None:
                try:
                    self.device.connect_cdp_once()
                except Exception:  # noqa: BLE001
                    self.device.close_cdp()
                    time.sleep(0.4)
                    continue
            try:
                state = self.device.cdp.evaluate(UI_STATE_JS)
                origin = self.device.cdp.evaluate("performance.timeOrigin")
                dialog_open = self.device.cdp.evaluate(
                    "Boolean([...document.querySelectorAll('input[type=password]')].find((i) => /^passphrase$/i.test((i.placeholder || '').trim())))"
                )
                last_state = {"ui": state, "origin": origin, "dialogOpen": dialog_open}
                if (
                    isinstance(origin, (int, float))
                    and isinstance(before_origin, (int, float))
                    and origin != before_origin
                    and not dialog_open
                    and self.device.content_ready(state)
                ):
                    self.device.last_ui = state
                    reloaded = True
                    content_ready = True
                    break
            except Exception:  # noqa: BLE001
                self.device.close_cdp()
            time.sleep(0.4)
        self.check(
            "app reloads cleanly after restore",
            reloaded and content_ready,
            {"beforeOrigin": before_origin, **last_state},
        )
        if not reloaded:
            return
        time.sleep(1.5)
        native = self.device.native()
        deadline = time.time() + 4
        while time.time() < deadline and native.get("state") == "PLAYING":
            time.sleep(0.25)
            native = self.device.native()
        self._restore_health_checks()
        self.note(
            f"backup restore during playback: before={before.get('title')} "
            f"native={native.get('state')} ui={self.device.ui_state().get('icon')}"
        )
        started = self.device.ensure_playing(timeout=60)
        self.check(
            "playback starts after restore",
            started,
            self.device.native(),
        )
        if not started:
            return
        self.adb.shell("input keyevent 85", timeout=15)
        paused = self.device.wait_native({"PAUSED"}, timeout=5)
        ui_pause = self.device.wait_ui_icon("play", timeout=6)
        audio_pause = self.device.wait_audio_not_started(timeout=4)
        self.check(
            "pause works after restore",
            paused.get("state") == "PAUSED"
            and ui_pause.get("icon") == "play"
            and audio_pause.get("state") != "started",
            {"native": paused, "ui": ui_pause.get("icon"), "audio": audio_pause},
        )
        self.adb.shell("input keyevent 85", timeout=15)
        playing = self.device.wait_native({"PLAYING"}, timeout=6)
        ui_play = self.device.wait_ui_icon("pause", timeout=6)
        audio_play = self.device.wait_audio("started", timeout=5)
        self.check(
            "resume works after restore",
            playing.get("state") == "PLAYING"
            and ui_play.get("icon") == "pause"
            and audio_play.get("state") == "started",
            {"native": playing, "ui": ui_play.get("icon"), "audio": audio_play},
        )

    def test_force_stop_and_restart(self) -> None:
        self.device.ensure_playing()
        # Allow the five-second position checkpoint to save after playback settles.
        time.sleep(6.0)
        before = self.device.native()
        before_pos = compute_position_ms(self.adb, before)
        self.adb.force_stop(self.package)
        self.device.close_cdp()
        time.sleep(1.0)
        self.check(
            "force-stop removes app process",
            self.adb.pidof(self.package) is None,
            self.adb.pidof(self.package),
        )
        native = self.device.native()
        self.check(
            "force-stop clears playing session",
            native.get("state") != "PLAYING",
            native,
        )
        launch = self.device.launch(fresh=False)
        time.sleep(1.0)
        self.check(
            "restart content ready after force-stop",
            bool(launch.get("ready")),
            {"seconds": round(launch.get("seconds", 0.0), 2)},
        )
        native = self.device.native()
        ui = self.device.ui_state()
        audio = self.device.audio()
        self.check(
            "restart restores paused without autoplay",
            native.get("state") != "PLAYING"
            and audio.get("state") != "started"
            and ui.get("icon") != "pause",
            {"native": native.get("state"), "ui": ui.get("icon"), "audio": audio.get("state")},
        )
        self.check(
            "restart restores the previous current track",
            self._titles_match(before, ui),
            {"before": before.get("title"), "ui": ui.get("miniTitle")},
        )
        t0 = time.time()
        ok = self.device.ensure_playing(timeout=40)
        resumed = self.device.native()
        resumed_pos = compute_position_ms(self.adb, resumed)
        self.check(
            "playback recovers after restart",
            ok and resumed.get("state") == "PLAYING",
            {"elapsed": round(time.time() - t0, 2), "native": resumed},
        )
        self.check(
            "playback resumes near saved position after restart",
            resumed_pos >= max(0.0, before_pos - 2500),
            {
                "before_pos_ms": round(before_pos),
                "resumed_pos_ms": round(resumed_pos),
                "before": before.get("title"),
                "resumed": resumed.get("title"),
            },
        )
        self.check(
            "UI synced after restart playback",
            self.device.wait_sync(timeout=6),
            {"native": self.device.native(), "ui": self.device.ui_state()},
        )

    def test_notification_media(self) -> None:
        self.device.ensure_playing()
        info = notification_media_check(self.adb, self.package)
        self.check("media notification present", info.get("found") is True, info)
        self.check(
            "notification uses MediaStyle",
            info.get("has_media_style") is True,
            info,
        )
        self.adb.shell("cmd statusbar expand-notifications", timeout=15)
        time.sleep(1.5)
        tapped = False
        try:
            dump = self.adb.shell(
                "uiautomator dump /sdcard/window_dump.xml && cat /sdcard/window_dump.xml",
                timeout=20,
            )
            if self.package in dump or "Sonarium" in dump:
                start = dump.find("<?xml")
                if start >= 0:
                    try:
                        root = ET.fromstring(dump[start:])
                    except ET.ParseError:
                        root = None
                    if root is not None:
                        for node in root.iter("node"):
                            desc = (node.get("content-desc") or "").lower()
                            text = (node.get("text") or "").lower()
                            if desc in ("pause", "play") or text in ("pause", "play"):
                                bounds = re.match(
                                    r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]",
                                    node.get("bounds", ""),
                                )
                                if bounds:
                                    x = (int(bounds.group(1)) + int(bounds.group(3))) // 2
                                    y = (int(bounds.group(2)) + int(bounds.group(4))) // 2
                                    self.adb.tap(x, y)
                                    tapped = True
                                    break
        except Exception as error:  # noqa: BLE001
            self.note(f"notification UI tap skipped: {error}")
        finally:
            self.adb.shell("cmd statusbar collapse", timeout=15)
        self.note(f"notification shade action tapped={tapped}")
        if tapped:
            time.sleep(1.5)
            self.check(
                "notification action changed state consistently",
                self.device.wait_sync(timeout=6),
                {"native": self.device.native(), "ui": self.device.ui_state()},
            )

    def test_console_clean(self) -> None:
        if self.device.cdp is None:
            self.check("console clean", False, "CDP not connected")
            return
        errors = self.device.console_errors()
        self.check("console clean", not errors, errors[:5])

    def test_restore_foreground(self) -> None:
        result = self.device.restore_foreground()
        self.check(
            "app restored to foreground",
            bool(result.get("ready")) and bool(result.get("foreground")),
            result,
        )

    # ---- driver --------------------------------------------------------
    def _light_tests(self):
        return [
            ("preflight", self.test_preflight),
            ("cold_start_and_play", self.test_cold_start_and_play),
            ("media_key_pause_play", self.test_media_key_pause_play),
            ("background_home", self.test_background_home),
            ("rapid_skip_burst", self.test_rapid_skip_burst),
            ("token_auth_probe", self.test_token_auth_probe),
            ("console_clean", self.test_console_clean),
            ("restore_foreground", self.test_restore_foreground),
        ]

    def _heavy_tests(self):
        return [
            ("preflight", self.test_preflight),
            ("cold_start_and_play", self.test_cold_start_and_play),
            ("media_key_pause_play", self.test_media_key_pause_play),
            ("background_home", self.test_background_home),
            ("app_switch_settings", self.test_app_switch_settings),
            ("screen_off_media_keys", self.test_screen_off_media_keys),
            ("rapid_skip_burst", self.test_rapid_skip_burst),
            ("token_auth_probe", self.test_token_auth_probe),
            ("backup_restore_while_playing", self.test_backup_restore_while_playing),
            ("force_stop_and_restart", self.test_force_stop_and_restart),
            ("notification_media", self.test_notification_media),
            ("token_auth_probe_repeated", self.test_token_auth_probe_repeated),
            ("console_clean", self.test_console_clean),
            ("restore_foreground", self.test_restore_foreground),
        ]

    def _cleanup(self) -> None:
        adb = self.adb
        try:
            hits = scan_crashes(adb, self.package)
            self.check("no app crashes or ANRs", not hits, hits)
        except Exception as error:  # noqa: BLE001
            self.check("no app crashes or ANRs", False, f"crash scan failed: {error}")
        try:
            volume = media_volume(adb)
            level = volume.get("level") if volume else None
            max_allowed = VOLUME_MAX_LOW
            if self.volume_initial is not None:
                max_allowed = min(max_allowed, self.volume_initial)
            ok = level is not None and level <= VOLUME_MAX_LOW and level <= max_allowed
            self.check(
                f"media volume stayed low (<={VOLUME_MAX_LOW}/{VOLUME_SCALE}, never raised)",
                ok,
                {
                    "initial": self.volume_initial,
                    "final": level,
                    "maxAllowed": max_allowed,
                },
            )
        except Exception as error:  # noqa: BLE001
            self.check(
                f"media volume stayed low (<={VOLUME_MAX_LOW}/{VOLUME_SCALE}, never raised)",
                False,
                f"volume read failed: {error}",
            )
        try:
            adb.shell("cmd statusbar collapse", timeout=15)
        except Exception:  # noqa: BLE001
            pass
        try:
            if wakefulness(adb) != "Awake":
                adb.shell("input keyevent KEYCODE_WAKEUP", timeout=15)
                adb.shell("wm dismiss-keyguard", timeout=15)
        except Exception:  # noqa: BLE001
            pass
        try:
            adb.shell("svc power stayon false", timeout=15)
        except Exception:  # noqa: BLE001
            pass
        self.device.close_cdp()
        try:
            adb.clear_forwards()
        except Exception:  # noqa: BLE001
            pass

    def _build_payload(self) -> dict:
        passed = sum(1 for check in self.checks if check["ok"])
        failed = sum(1 for check in self.checks if not check["ok"])
        return {
            **self.meta,
            "startedAt": datetime.fromtimestamp(
                self.started_at, tz=timezone.utc
            ).isoformat(),
            "finishedAt": datetime.now(timezone.utc).isoformat(),
            "durationSeconds": round(time.time() - self.started_at, 1),
            "passed": passed,
            "failed": failed,
            "skippedCount": len(self.skipped),
            "checks": self.checks,
            "failures": self.failures,
            "skipped": self.skipped,
            "notes": self.notes,
        }

    def run(self) -> dict:
        tests = self._heavy_tests() if self.profile == "heavy" else self._light_tests()
        try:
            self.device.adb.shell("svc power stayon true", timeout=15)
            self.device.adb.shell("cmd statusbar collapse", timeout=15)
            self.device.adb.clear_logcat()
            for name, test in tests:
                if name in self.skip_names:
                    self.skip(name, "skipped via --skip")
                    continue
                print(f"\n--- {self.serial} :: {name} ---", flush=True)
                try:
                    test()
                except Exception as error:  # noqa: BLE001
                    self.check(f"{name} completed", False, f"exception: {error}")
        except Exception as error:  # noqa: BLE001
            self.check("suite completed", False, f"fatal: {error}")
        finally:
            self._cleanup()
        payload = self._build_payload()
        dump_json(self.result_path, payload)
        return payload
