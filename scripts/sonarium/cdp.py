"""Minimal Chrome DevTools Protocol client for the Android WebView."""

from __future__ import annotations

import json
import time
import urllib.request

try:
    import websocket  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - exercised when dependency is absent
    websocket = None  # type: ignore[assignment]


class MissingDependencyError(RuntimeError):
    pass


class CdpError(RuntimeError):
    pass


def ensure_websocket() -> None:
    if websocket is None:
        raise MissingDependencyError(
            "missing Python dependency: websocket-client. Install it with "
            "`python3 -m pip install websocket-client`, or run the scripts with "
            "/tmp/opencode/venv-android/bin/python3."
        )


class Cdp:
    def __init__(self, port: int, timeout: float = 10.0) -> None:
        ensure_websocket()
        self.port = port
        self.next_id = 0
        self.events: list[dict] = []
        pages = json.load(
            urllib.request.urlopen(
                f"http://127.0.0.1:{port}/json", timeout=timeout
            )
        )
        pages = [page for page in pages if page.get("type") == "page"]
        target = next(
            (
                page
                for page in pages
                if page.get("title") == "Sonarium"
                or "tauri.localhost" in page.get("url", "")
            ),
            pages[0] if pages else None,
        )
        if target is None:
            raise CdpError("No debuggable WebView page found")
        self.target = target
        self.ws = websocket.create_connection(
            target["webSocketDebuggerUrl"],
            timeout=timeout,
            suppress_origin=True,
        )
        self.ws.settimeout(0.2)
        self.send("Runtime.enable")
        for domain in ("Log.enable", "Page.enable"):
            try:
                self.send(domain)
            except Exception:  # noqa: BLE001
                pass

    def close(self) -> None:
        if websocket is None:
            return
        try:
            self.ws.close()
        except Exception:  # noqa: BLE001
            pass

    def send(self, method: str, params: dict | None = None, wait: bool = True):
        if websocket is None:
            raise MissingDependencyError("websocket-client is not installed")
        self.next_id += 1
        message_id = self.next_id
        try:
            self.ws.send(
                json.dumps({"id": message_id, "method": method, "params": params or {}})
            )
        except Exception as error:  # noqa: BLE001
            raise CdpError(f"{method}: WebSocket send failed: {error}") from error
        if not wait:
            return None
        deadline = time.time() + 30
        while time.time() < deadline:
            try:
                raw = self.ws.recv()
            except websocket.WebSocketTimeoutException:
                continue
            except Exception as error:  # noqa: BLE001
                raise CdpError(f"{method}: WebSocket closed: {error}") from error
            if not raw:
                continue
            message = json.loads(raw)
            if message.get("id") == message_id:
                if "error" in message:
                    raise CdpError(f"{method}: {message['error']}")
                return message.get("result")
            self.events.append(message)
        raise CdpError(f"Timed out waiting for {method}")

    def drain(self) -> None:
        if websocket is None:
            return
        while True:
            try:
                raw = self.ws.recv()
            except websocket.WebSocketTimeoutException:
                return
            except Exception:  # noqa: BLE001
                return
            if not raw:
                return
            try:
                self.events.append(json.loads(raw))
            except json.JSONDecodeError:
                continue

    def evaluate(self, expression: str, await_promise: bool = False):
        result = self.send(
            "Runtime.evaluate",
            {
                "expression": expression,
                "returnByValue": True,
                "awaitPromise": await_promise,
                "userGesture": True,
            },
        )
        if "exceptionDetails" in result:
            details = result["exceptionDetails"]
            description = (
                details.get("exception", {}).get("description")
                or details.get("text")
                or str(details)
            )
            raise CdpError(str(description))
        return result.get("result", {}).get("value")

    def console_errors(self) -> list[str]:
        self.drain()
        errors: list[str] = []
        for event in self.events:
            method = event.get("method")
            params = event.get("params", {})
            if method == "Runtime.exceptionThrown":
                details = params.get("exceptionDetails", {})
                errors.append(
                    "exception: "
                    + (
                        details.get("exception", {}).get("description")
                        or details.get("text", "")
                    )
                )
            elif method == "Log.entryAdded":
                entry = params.get("entry", {})
                if entry.get("level") in {"error", "warning"}:
                    errors.append(f"{entry.get('level')}: {entry.get('text')}")
            elif method == "Runtime.consoleAPICalled":
                if params.get("type") == "error":
                    args = params.get("args", [])
                    errors.append(
                        "console.error: "
                        + " ".join(
                            str(arg.get("value", arg.get("description", "")))
                            for arg in args
                        )
                    )
        self.events.clear()
        return errors
