"""Cutover readiness check:  python -m arc_agent.cli doctor [--json]

Read-only. It never starts or stops anything, never opens the microphone, never changes startup, and never
prints keys or tokens. It reports where ARC's data really is, whether one ARC owns it, whether the model,
Grove and voice runtime are reachable, and whether anything would make Python ARC unsafe as the primary agent
(a second agent, "Hey Arc" left on, a damaged memory file).
"""

from __future__ import annotations

import json
import os
import socket
import sqlite3
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

from .config import RESERVED_PORTS, Settings
from .instance import lock_holder

OK, WARN, FAIL, INFO = "ok", "warn", "fail", "info"
REPO = Path(__file__).resolve().parents[3]  # repo root (arc/python/arc_agent/doctor.py)


def _listening(port: int, timeout: float = 0.5) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=timeout):
            return True
    except OSError:
        return False


def _get(url: str, headers: dict[str, str] | None = None, timeout: float = 4.0) -> dict[str, Any] | None:
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=timeout) as r:
            data = json.loads(r.read(2_000_000) or b"{}")
            return data if isinstance(data, dict) else None
    except (OSError, ValueError, urllib.error.URLError):
        return None


def real_location(data_dir: Path) -> Path | None:
    """Where the data folder really is. Microsoft Store Python silently redirects writes under %LOCALAPPDATA%
    into its own package folder; realpath of a file inside reveals it."""
    for name in ("profile.json", "memory.sqlite3", "arc.lock"):
        f = data_dir / name
        if f.exists():
            return Path(os.path.realpath(f)).parent
    return None


def check(settings: Settings, listening: Callable[[int], bool] = _listening, lm_get: Callable[[str], dict[str, Any] | None] = _get) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []

    def add(name: str, status: str, detail: str) -> None:
        out.append({"check": name, "status": status, "detail": detail})

    data = settings.data_dir
    store_python = "WindowsApps" in sys.executable or "PythonSoftwareFoundation" in sys.executable
    local = os.environ.get("LOCALAPPDATA", "")
    risky = store_python and bool(local) and os.path.normcase(os.path.abspath(data)).startswith(os.path.normcase(local))
    add("python", WARN if risky else OK,
        f"Python {sys.version.split()[0]}" + ("" if not store_python else
        " from the Microsoft Store: it redirects ARC's %LOCALAPPDATA% data into its app package" if risky else
        " from the Microsoft Store (fine: ARC's data folder is outside %LOCALAPPDATA%)"))

    # ---- data folder -----------------------------------------------------------
    if not data.exists():
        add("data folder", INFO, f"{data} does not exist yet (ARC creates it on first start)")
    else:
        real = real_location(data)
        if real and os.path.normcase(str(real)) != os.path.normcase(os.path.abspath(data)):
            add("data folder", WARN, f"configured {data}, but the files really are in {real}. "
                "Resetting or uninstalling that Python deletes them, and backups of the configured path miss them. "
                "Use a folder outside %LOCALAPPDATA% (the default is %USERPROFILE%\\ARC).")
        else:
            add("data folder", OK, str(data))

    from .config import legacy_data_dir, stranded_data

    old = legacy_data_dir()
    if stranded_data(data):
        add("old data folder", FAIL, f"ARC's data is still only in {old}: copy it to {data} (docs/ARC_P7_CUTOVER.md, section 2)")
    elif (old / "profile.json").exists() and os.path.normcase(os.path.abspath(old)) != os.path.normcase(os.path.abspath(data)):
        add("old data folder", INFO, f"an older copy remains at {real_location(old) or old} (kept as a backup; not used)")

    # ---- one ARC ---------------------------------------------------------------
    holder = lock_holder(data) if data.exists() else None
    try:
        control = json.loads((data / "control.json").read_text("utf-8"))
    except (OSError, ValueError):
        control = None
    status, alive = None, False
    if control and isinstance(control.get("port"), int):
        auth = {"Authorization": f"Bearer {control.get('token', '')}"}
        # Status checks every connector, so an offline one (e.g. a stopped local Grove) can make it slow: wait longer,
        # and use the instant health check to tell "slow" from "not answering".
        status = _get(f"http://127.0.0.1:{control['port']}/v1/status", auth, timeout=20.0)
        alive = status is not None or _get(f"http://127.0.0.1:{control['port']}/v1/health", auth, timeout=4.0) is not None
    if holder and status:
        add("ARC service", OK, f"running (pid {holder if holder > 0 else '?'}) on 127.0.0.1:{control['port']}")  # type: ignore[index]
    elif status:
        add("ARC service", WARN, f"answers on {control['port']} but holds no instance lock (an older ARC build: restart it)")  # type: ignore[index]
    elif holder and alive:
        add("ARC service", WARN, f"running (pid {holder}), but its status check timed out: a connector may be offline and slow to fail")
    elif holder:
        add("ARC service", FAIL, f"pid {holder} holds the data folder but doesn't answer. Stop that process, then start ARC again.")
    else:
        if listening(settings.port):
            add("ARC service", FAIL, f"not running, and something else is using port {settings.port}")
        else:
            add("ARC service", INFO, f"not running (port {settings.port} is free)")
        if control:
            add("control file", INFO, "left over from a stopped ARC; the next start replaces it")

    # ---- other local services ----------------------------------------------------
    for port, name in RESERVED_PORTS.items():
        on = listening(port)
        if port == 43190:
            add("Node ARC", WARN if on and status else INFO,
                ("running on 43190 alongside Python ARC: two agents could act on the same request. Use one at a time."
                 if on and status else "running on 43190 (the rollback runtime)" if on else "not running (kept as the rollback runtime)"))
        else:
            add(name, INFO, "running, left alone" if on else "not running")
    node = REPO / "arc" / "node" / "service.mjs"
    add("rollback runtime", OK if node.is_file() else FAIL, f"Node ARC {'present' if node.is_file() else 'missing'} at {node.parent}")

    # ---- model -------------------------------------------------------------------------
    if status:
        m = status.get("model") or {}
        add("model", OK if m.get("state") == "ready" else WARN, f"{m.get('name') or 'local model'}: {m.get('state')}")
    else:
        models = lm_get(f"http://127.0.0.1:{settings.lm_port}/v1/models")
        names = [str(x.get("id")) for x in (models or {}).get("data", []) if isinstance(x, dict)][:5]
        add("model", OK if names else WARN, f"LM Studio on {settings.lm_port}: {', '.join(names)}" if names else f"LM Studio isn't answering on {settings.lm_port}; ARC still runs, without chat")

    # ---- memory search by meaning (lists LM Studio's models only; nothing is loaded) ----------
    if not settings.embedding_model:
        add("memory search", INFO, "by words only (ARC_EMBED_MODEL is off)")
    else:
        listed = lm_get(f"http://127.0.0.1:{settings.lm_port}/v1/models")
        ids = [str(x.get("id")) for x in (listed or {}).get("data", []) if isinstance(x, dict)]
        if settings.embedding_model in ids:
            add("memory search", OK, f"by words and meaning ({settings.embedding_model}, in LM Studio; loaded on first use)")
        else:
            add("memory search", WARN if listed else INFO,
                f"by words only: {settings.embedding_model} isn't in LM Studio" if listed else "by words only while LM Studio isn't answering")

    # ---- connectors ------------------------------------------------------------------
    if status:
        for key, c in sorted((status.get("connectors") or {}).items()):
            state = c.get("state", "?") if isinstance(c, dict) else "?"
            add(f"connector {key}", OK if state in ("connected", "ready") else INFO, state)
        pending = status.get("pending") or []
        add("pending changes", INFO, f"{len(pending)} waiting for approval" if pending else "none")

    # ---- memory (read-only, counts only) --------------------------------------------
    db = data / "memory.sqlite3"
    if db.exists():
        try:
            con = sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True, timeout=2)
            try:
                quick = con.execute("PRAGMA quick_check").fetchone()[0]
                tables = [r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")]
                row = con.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone() if "meta" in tables else None
                version = row[0] if row else "?"
                count = con.execute("SELECT COUNT(*) FROM memories").fetchone()[0] if "memories" in tables else None
            finally:
                con.close()
            add("memory", OK if quick == "ok" else FAIL, f"integrity {quick}, schema v{version}" + (f", {count} records" if count is not None else ""))
        except sqlite3.Error as e:
            add("memory", FAIL, f"can't read the memory file: {e.__class__.__name__}")
    else:
        add("memory", INFO, "no memory file yet")

    # ---- voice (nothing is opened) ------------------------------------------------------
    from .voice.whisper import find_runtime_dir, load_runtime

    rt = load_runtime(find_runtime_dir())
    add("speech recognition", OK if rt else WARN, "whisper.cpp runtime found" if rt else "whisper.cpp runtime not found (voice turns will fail; text still works)")
    try:
        cfg = json.loads((data / "assistant.json").read_text("utf-8"))
    except (OSError, ValueError):
        cfg = {}
    add("Hey Arc", WARN if cfg.get("wake_word") else OK,
        "listening for “Hey Arc” is ON (the microphone stays open)" if cfg.get("wake_word") else "off: the microphone opens only when you start a conversation")

    # ---- the window is optional ---------------------------------------------------------
    from .service import window_available

    add("window", OK, "a window design is installed (optional)" if window_available() else "none installed; not needed (tray, voice and CLI work without it)")

    # ---- startup (read-only listing) ----------------------------------------------------
    startup = Path(os.environ.get("APPDATA", "")) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"
    names = [p.name for p in startup.glob("*")] if startup.is_dir() else []
    arc_items = [n for n in names if "arc" in n.lower() and "grove" not in n.lower()]
    add("startup", INFO, f"ARC startup items: {', '.join(arc_items)}" if arc_items else "Python ARC is not in Windows startup (adding it needs the owner's approval)")
    return out


def main(settings: Settings, as_json: bool = False) -> int:
    results = check(settings)
    if as_json:
        print(json.dumps(results, indent=2))
    else:
        mark = {OK: "OK  ", WARN: "WARN", FAIL: "FAIL", INFO: "    "}
        for r in results:
            print(f"{mark[r['status']]}  {r['check']}: {r['detail']}")
        fails = sum(r["status"] == FAIL for r in results)
        warns = sum(r["status"] == WARN for r in results)
        print(f"\n{'Not ready' if fails else 'Ready'}: {fails} problem(s), {warns} warning(s).")
    return 1 if any(r["status"] == FAIL for r in results) else 0
