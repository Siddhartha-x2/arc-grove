"""Windows apps connector (ported from arc/connectors/desktop.mjs): opens apps
from an allowlist only. Each entry is a full path to an existing .exe the owner
approved (or a known app found on this PC). The model can only name an app,
never supply a path, command or arguments. Launching runs the program directly
(no shell, no arguments) and always needs confirmation."""

from __future__ import annotations

import json
import os
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from . import Capability, ConnectorError

_LOCAL = os.environ.get("LOCALAPPDATA", "")
_PROGRAMS = os.environ.get("ProgramFiles", r"C:\Program Files")
_WIN = os.environ.get("SystemRoot", r"C:\Windows")
KNOWN_APPS: list[dict[str, Any]] = [
    {"id": "vscode", "name": "VS Code", "aliases": ["vs code", "vscode", "visual studio code", "code editor"],
     "paths": [os.path.join(_LOCAL, "Programs", "Microsoft VS Code", "Code.exe"), os.path.join(_PROGRAMS, "Microsoft VS Code", "Code.exe")]},
    {"id": "brave", "name": "Brave", "aliases": ["brave", "brave browser"],
     "paths": [os.path.join(_LOCAL, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"), os.path.join(_PROGRAMS, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")]},
    {"id": "opera", "name": "Opera", "aliases": ["opera", "opera browser"], "paths": [os.path.join(_LOCAL, "Programs", "Opera", "opera.exe")]},
    {"id": "notepad", "name": "Notepad", "aliases": ["notepad", "text editor"], "paths": [os.path.join(_WIN, "System32", "notepad.exe")]},
    {"id": "calculator", "name": "Calculator", "aliases": ["calculator", "calc"], "paths": [os.path.join(_WIN, "System32", "calc.exe")]},
    {"id": "explorer", "name": "File Explorer", "aliases": ["file explorer", "explorer", "files app"], "paths": [os.path.join(_WIN, "explorer.exe")]},
    {"id": "lmstudio", "name": "LM Studio", "aliases": ["lm studio", "lmstudio"], "paths": [os.path.join(_LOCAL, "Programs", "LM Studio", "LM Studio.exe")]},
]


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(s).lower()).strip()


def valid_app_path(p: Any) -> bool:
    return isinstance(p, str) and os.path.isabs(p) and p.lower().endswith(".exe") and '"' not in p and os.path.isfile(p)


def valid_args(a: Any) -> bool:
    """Fixed launch options the owner wrote into apps.json (never from the model): a short list of plain strings."""
    return isinstance(a, list) and len(a) <= 6 and all(isinstance(x, str) and 0 < len(x) <= 120 and chr(0) not in x and not x.startswith(("&", "|")) for x in a)


def _launch(path: str, args: tuple[str, ...] = ()) -> None:
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    subprocess.Popen([path, *args], shell=False, close_fds=True, creationflags=flags, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _close_windows(path: str) -> int:
    """Ask every visible top-level window of that program to close, as clicking its X would (no force-kill)."""
    import ctypes
    from ctypes import wintypes as w

    user32, kernel32 = ctypes.windll.user32, ctypes.windll.kernel32  # type: ignore[attr-defined]
    target = os.path.normcase(os.path.realpath(path))
    found: list[int] = []
    proc = ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)

    def image(pid: int) -> str:
        h = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return ""
        try:
            buf = ctypes.create_unicode_buffer(1024)
            size = w.DWORD(1024)
            return buf.value if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)) else ""
        finally:
            kernel32.CloseHandle(h)

    def cb(hwnd, _):
        if user32.IsWindowVisible(hwnd) and user32.GetWindowTextLengthW(hwnd) > 0 and not user32.GetWindow(hwnd, 4):  # skip owned popups
            pid = w.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if os.path.normcase(image(pid.value)) == target:
                found.append(int(hwnd))
        return True

    user32.EnumWindows(proc(cb), 0)
    for hwnd in found:
        user32.PostMessageW(w.HWND(hwnd), 0x0010, 0, 0)  # WM_CLOSE: the app may still ask to save
    return len(found)


@dataclass(frozen=True)
class App:
    id: str
    name: str
    aliases: tuple[str, ...]
    path: str
    args: tuple[str, ...] = ()


class DesktopConnector:
    name = "desktop"
    capabilities = (
        Capability("desktop.open_app", "allowlisted apps", "launch, needs confirmation"),
        Capability("desktop.close_app", "allowlisted apps", "close windows normally, needs confirmation"),
    )

    def __init__(self, data_dir: Path, launch: Callable[..., None] = _launch, known: list[dict[str, Any]] | None = None,
                 closer: Callable[[str], int] = _close_windows) -> None:
        self.file = data_dir / "apps.json"
        self._launch = launch
        self._closer = closer
        self.known = KNOWN_APPS if known is None else known

    def _custom(self) -> list[dict[str, Any]]:
        try:
            data = json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            return []
        return [a for a in data if isinstance(a, dict) and isinstance(a.get("name"), str) and valid_app_path(a.get("path"))
                and ("args" not in a or valid_args(a["args"]))] if isinstance(data, list) else []

    def apps(self) -> list[App]:
        out = []
        for a in self.known:
            found = next((p for p in a["paths"] if os.path.exists(p)), None)
            if found:
                out.append(App(a["id"], a["name"], tuple(a["aliases"]), found))
        out += [App("custom:" + _norm(a["name"]), a["name"], (_norm(a["name"]),), a["path"], tuple(a.get("args") or ())) for a in self._custom()]
        return out

    def status(self) -> dict[str, Any]:
        return {"state": "connected", "apps": [a.name for a in self.apps()]}

    def list(self) -> list[dict[str, str]]:
        return [{"name": a.name, "path": a.path} for a in self.apps()]

    def find(self, query: str) -> App | str:
        """Exact name/alias match (or an alias inside the words); never a path."""
        q = _norm(query)
        if not q:
            return "Which app?"
        scored = []
        for a in self.apps():
            names = [_norm(n) for n in (a.name, *a.aliases)]
            matched = [(n == q, len(n)) for n in names if n == q or f" {n} " in f" {q} "]
            if matched:
                scored.append((max(matched), a))  # exact match first, then the longest matched name
        if not scored:
            return f"“{query}” isn't in ARC's app list. Add it with: python -m arc_agent.cli app-add \"<name>\" \"<full path to .exe>\""
        scored.sort(key=lambda x: x[0], reverse=True)
        return scored[0][1]

    def open(self, app: App) -> None:
        if not valid_app_path(app.path) or not any(a.path == app.path for a in self.apps()):
            raise ConnectorError("forbidden", "That app is no longer in the allowlist.")
        if app.args:
            self._launch(app.path, app.args)
        else:
            self._launch(app.path)

    def close(self, app: App) -> int:
        if not valid_app_path(app.path) or not any(a.path == app.path for a in self.apps()):
            raise ConnectorError("forbidden", "That app is no longer in the allowlist.")
        n = self._closer(app.path)
        if not n:
            raise ConnectorError("not_found", f"{app.name} isn't open.")
        return n

    def _save(self, items: list[dict[str, Any]]) -> None:
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(items, indent=2), "utf-8")
        tmp.replace(self.file)

    def add(self, name: str, exe: str, args: list[str] | None = None) -> dict[str, Any]:
        clean = str(name or "").strip()[:40]
        if not clean:
            raise ValueError("Give the app a name.")
        if not valid_app_path(exe):
            raise ValueError("Use the full path to an existing .exe file.")
        if args is not None and not valid_args(args):
            raise ValueError("Launch options must be a short list of plain words.")
        entry: dict[str, Any] = {"name": clean, "path": exe, **({"args": list(args)} if args else {})}
        items = [a for a in self._custom() if _norm(a["name"]) != _norm(clean)] + [entry]
        self._save(items)
        return entry

    def remove(self, name: str) -> bool:
        items = self._custom()
        kept = [a for a in items if _norm(a["name"]) != _norm(name)]
        self._save(kept)
        return len(kept) != len(items)
