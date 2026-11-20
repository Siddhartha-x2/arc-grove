"""P7 cutover checks. None of these switch anything over: the real cutover stays the owner's approval gate.

  python -m arc_agent.cutover preflight [--backup] [--node-memory FILE]
  python -m arc_agent.cutover verify
  python -m arc_agent.cutover rollback-check
  python -m arc_agent.cutover rollback-plan
  python -m arc_agent.cutover startup [status | install --yes | remove --yes]   (owner-approved cutover step)

preflight       readiness (`doctor`) + one active agent + a verified memory backup (`--backup` writes one into
                the data folder's backups/) + a dry run of the Node ARC memory migration (counts only)
verify          after a cutover: Python ARC answers, round-trips a harmless request, memory is intact, Node ARC
                is not running alongside it, and no change is waiting unseen
rollback-check  starts Node ARC from this checkout in a throwaway folder on a free port, checks it answers, and
                stops it: the rollback runtime works, and real data and ports are never touched
rollback-plan   prints the exact rollback steps
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any

from . import doctor
from .config import Settings
from .migrate import backup, dry_run

REPO = Path(__file__).resolve().parents[3]  # repo root (arc/python/arc_agent/cutover.py)
NODE_ARC = REPO / "arc" / "node"
PY_ROOT = Path(__file__).resolve().parents[1]  # arc/python
NODE_DATA = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "ARC"
GATE = [
    "Approve migrating the real Node ARC memory (run `python -m arc_agent.migrate dry-run`, review, then apply --yes).",
    "Connect Python ARC to Grove with its own key, and revoke Node ARC's key in Grove -> Settings -> Connect ARC.",
    "Windows startup: the owner runs `python -m arc_agent.cutover startup install --yes` (check with `startup status`).",
    "Stop using Node ARC; keep `arc/` until a week of daily use passes.",
]


def _row(check: str, status: str, detail: str) -> dict[str, str]:
    return {"check": check, "status": status, "detail": detail}


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _api(data_dir: Path, method: str, path: str, body: dict | None = None) -> dict[str, Any] | None:
    try:
        c = json.loads((data_dir / "control.json").read_text("utf-8"))
        req = urllib.request.Request(f"http://127.0.0.1:{c['port']}{path}", json.dumps(body).encode() if body is not None else None,
                                     {"Authorization": f"Bearer {c['token']}", "Content-Type": "application/json"}, method=method)
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read())
    except (OSError, ValueError, KeyError):
        return None


def preflight(settings: Settings, make_backup: bool = False, node_memory: Path | None = None) -> list[dict[str, str]]:
    rows = [r for r in doctor.check(settings) if r["status"] in ("fail", "warn")]
    if not rows:
        rows.append(_row("doctor", "ok", "no problems or warnings"))
    node_on = doctor._listening(43190)
    py_on = _api(settings.data_dir, "GET", "/v1/health") is not None
    rows.append(_row("one active agent", "fail" if node_on and py_on else "ok",
                     "Node ARC and Python ARC are both running" if node_on and py_on else
                     f"Python ARC {'running' if py_on else 'stopped'}, Node ARC {'running' if node_on else 'stopped'}"))
    if make_backup:
        try:
            b = backup(settings.data_dir)
            rows.append(_row("backup", "ok", f"verified memory backup: {b}" if b else "no memory file yet (nothing to back up)"))
        except Exception as e:  # report, never half-claim
            rows.append(_row("backup", "fail", f"backup failed: {e.__class__.__name__}"))
    else:
        found = sorted((settings.data_dir / "backups").glob("memory-*.sqlite3")) if (settings.data_dir / "backups").is_dir() else []
        rows.append(_row("backup", "ok" if found else "warn", f"latest: {found[-1].name}" if found else "no memory backup yet (run with --backup)"))
    src = node_memory or (NODE_DATA / "memory.json")
    if src.is_file():
        try:
            report = dry_run(src, "node-arc:owner", settings.data_dir)
            summary = next((l for l in report.splitlines() if l.startswith("Would import")), report.splitlines()[0])
            rows.append(_row("Node memory dry run", "ok", summary))
        except Exception as e:
            rows.append(_row("Node memory dry run", "fail", f"{e.__class__.__name__}: {e}"))
    else:
        rows.append(_row("Node memory dry run", "info", f"no Node ARC memory at {src} (nothing to migrate)"))
    node = shutil.which("node")
    rows.append(_row("rollback runtime", "ok" if node and (NODE_ARC / "service.mjs").is_file() else "fail",
                     "Node and arc/service.mjs present (prove it with `rollback-check`)" if node else "Node.js not found on PATH"))
    return rows


def verify(settings: Settings) -> list[dict[str, str]]:
    rows = []
    health = _api(settings.data_dir, "GET", "/v1/health")
    rows.append(_row("Python ARC answers", "ok" if health else "fail", "health ok" if health else "no answer on its control port"))
    if health:
        echo = _api(settings.data_dir, "POST", "/v1/message", {"text": "/echo cutover check"}) or {}
        rows.append(_row("round trip", "ok" if echo.get("reply") == "Echo: cutover check" else "fail", str(echo.get("reply", "no reply"))[:80]))
        st = _api(settings.data_dir, "GET", "/v1/status") or {}
        pending = len(st.get("pending") or [])
        rows.append(_row("pending changes", "warn" if pending else "ok", f"{pending} waiting for your approval" if pending else "none"))
        grove = (st.get("connectors") or {}).get("grove", {}).get("state", "?")
        rows.append(_row("Grove connector", "ok" if grove == "connected" else "info", grove))
    rows.append(_row("Node ARC stopped", "warn" if doctor._listening(43190) else "ok",
                     "Node ARC is still running: stop it so only one agent acts" if doctor._listening(43190) else "not running"))
    mem = next((r for r in doctor.check(settings) if r["check"] == "memory"), None)
    if mem:
        rows.append(_row("memory", mem["status"], mem["detail"]))
    return rows


def rollback_check(timeout: float = 30.0) -> list[dict[str, str]]:
    node = shutil.which("node")
    if not node:
        return [_row("Node ARC starts", "fail", "Node.js not found on PATH")]
    port = _free_port()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        env = {**os.environ, "ARC_PORT": str(port), "ARC_LM_PORT": str(_free_port())}
        proc = subprocess.Popen([node, str(NODE_ARC / "service.mjs"), "--data-dir", tmp], cwd=str(REPO), env=env,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        try:
            deadline = time.monotonic() + timeout
            line = ""
            while time.monotonic() < deadline and "ARC is running" not in line:
                line = proc.stdout.readline() if proc.stdout else ""
                if not line and proc.poll() is not None:
                    break
            ok = f"127.0.0.1:{port}" in line
            control = json.loads((Path(tmp) / "control.json").read_text("utf-8")) if ok else {}
            answered = False
            if control:
                req = urllib.request.Request(f"http://127.0.0.1:{port}/v1/status", headers={"Authorization": f"Bearer {control.get('token', '')}"})
                try:
                    with urllib.request.urlopen(req, timeout=10) as r:
                        answered = r.status == 200
                except OSError:
                    answered = False
        finally:
            proc.terminate()
            try:
                proc.wait(10)
            except subprocess.TimeoutExpired:
                proc.kill()
            if proc.stdout:
                proc.stdout.close()
    return [_row("Node ARC starts", "ok" if ok else "fail", f"started on a throwaway port {port}" if ok else "did not report it was running"),
            _row("Node ARC answers", "ok" if answered else "fail", "status answered, then stopped; real data untouched" if answered else "no status answer")]


# ---- Windows startup (the owner-approved cutover step) -----------------------------------------------
SHORTCUT = "ARC Assistant.lnk"
_PS_CREATE = r"""
$ErrorActionPreference = 'Stop'
$w = New-Object -ComObject WScript.Shell
$l = $w.CreateShortcut($env:ARC_LNK)
$l.TargetPath = $env:ARC_EXE
$l.Arguments = '-m arc_agent.assistant'
$l.WorkingDirectory = $env:ARC_CWD
$l.Description = 'ARC personal assistant (tray, Ctrl+Alt+A). Remove with: python -m arc_agent.cutover startup remove --yes'
$l.WindowStyle = 7
$l.Save()
"""
_PS_READ = r"""
$l = (New-Object -ComObject WScript.Shell).CreateShortcut($env:ARC_LNK)
Write-Output $l.TargetPath
Write-Output $l.Arguments
Write-Output $l.WorkingDirectory
"""


def startup_folder() -> Path:
    return Path(os.environ.get("APPDATA", str(Path.home()))) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"


def _pythonw() -> str:
    exe = Path(sys.executable)
    for cand in (exe.with_name("pythonw.exe"), Path(shutil.which("pythonw") or "")):
        if cand.name and cand.is_file():
            return str(cand)
    raise ValueError("pythonw.exe was not found next to this Python.")


def _ps(script: str, env: dict[str, str]) -> str:
    r = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script], env={**os.environ, **env},
                       capture_output=True, text=True, timeout=60)
    if r.returncode:
        raise ValueError(f"PowerShell failed: {r.stderr.strip()[:200]}")
    return r.stdout


def startup_status(folder: Path | None = None) -> dict[str, str] | None:
    lnk = (folder or startup_folder()) / SHORTCUT
    if not lnk.is_file():
        return None
    target, args, cwd = (_ps(_PS_READ, {"ARC_LNK": str(lnk)}).splitlines() + ["", "", ""])[:3]
    return {"shortcut": str(lnk), "target": target, "arguments": args, "working_directory": cwd}


def startup_install(folder: Path | None = None) -> tuple[str, dict[str, str]]:
    """Add one shortcut that starts the ARC tray at sign-in. Idempotent; never touches other startup items."""
    folder = folder or startup_folder()
    want = {"target": _pythonw(), "arguments": "-m arc_agent.assistant", "working_directory": str(PY_ROOT)}
    have = startup_status(folder)
    if have and all(os.path.normcase(have[k]) == os.path.normcase(v) for k, v in want.items()):
        return "already-installed", have
    if have and "arc_agent.assistant" not in have["arguments"]:
        raise ValueError(f"{have['shortcut']} exists and isn't ARC's. Nothing was changed.")
    folder.mkdir(parents=True, exist_ok=True)
    _ps(_PS_CREATE, {"ARC_LNK": str(folder / SHORTCUT), "ARC_EXE": want["target"], "ARC_CWD": want["working_directory"]})
    return "installed", startup_status(folder) or {}


def startup_remove(folder: Path | None = None) -> str:
    have = startup_status(folder)
    if not have:
        return "not-installed"
    if "arc_agent.assistant" not in have["arguments"]:
        raise ValueError(f"{have['shortcut']} isn't ARC's shortcut. Nothing was removed.")
    Path(have["shortcut"]).unlink()
    return "removed"


ROLLBACK = """Rollback to Node ARC (Python ARC's data is never changed by this):
1. Stop Python ARC: tray menu -> Quit ARC, or `python -m arc_agent.cli shutdown`.
2. Start Node ARC: `npm run arc:start` (port 43190, data in %LOCALAPPDATA%\\ARC). Voice: `npm run arc:voice`.
3. Grove: issue a key for Node ARC in Grove -> Settings -> Connect ARC, run `node arc/cli.mjs connect-grove <grove-url>`
   (key on stdin), and revoke Python ARC's key there.
4. Remove Python ARC from Windows startup: `python -m arc_agent.cutover startup remove --yes` (deletes only
   "ARC Assistant.lnk"; Grove's startup companion is never touched).
5. To return to Python ARC later, reverse 1–4; its data folder is as you left it."""


def _print(rows: list[dict[str, str]]) -> int:
    mark = {"ok": "OK  ", "warn": "WARN", "fail": "FAIL", "info": "    "}
    for r in rows:
        print(f"{mark.get(r['status'], '    ')}  {r['check']}: {r['detail']}")
    fails = sum(r["status"] == "fail" for r in rows)
    return 1 if fails else 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="arc-cutover", description="P7 cutover checks (they never switch anything over), and the owner-approved startup entry.")
    ap.add_argument("cmd", choices=["preflight", "verify", "rollback-check", "rollback-plan", "startup"])
    ap.add_argument("action", nargs="?", choices=["status", "install", "remove"], default="status")
    ap.add_argument("--yes", action="store_true")
    ap.add_argument("--startup-folder")
    ap.add_argument("--data-dir")
    ap.add_argument("--backup", action="store_true")
    ap.add_argument("--node-memory")
    a = ap.parse_args(argv)
    settings = Settings.from_env(data_dir=a.data_dir)
    if a.cmd == "rollback-plan":
        print(ROLLBACK)
        return 0
    if a.cmd == "startup":
        folder = Path(a.startup_folder) if a.startup_folder else None
        try:
            if a.action == "status":
                st = startup_status(folder)
                print(f"Python ARC starts at sign-in: {st['shortcut']} -> {st['target']} {st['arguments']}" if st else "Python ARC is not in Windows startup.")
                return 0
            if not a.yes:
                print(f"startup {a.action} changes Windows startup. Repeat with --yes.", file=sys.stderr)
                return 2
            if a.action == "install":
                state, st = startup_install(folder)
                print(f"{'Already in' if state == 'already-installed' else 'Added to'} Windows startup: {st.get('shortcut')} -> {st.get('target')} {st.get('arguments')}")
            else:
                print({"removed": "Removed ARC from Windows startup.", "not-installed": "ARC was not in Windows startup."}[startup_remove(folder)])
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            print(f"startup {a.action} failed: {e}", file=sys.stderr)
            return 1
        return 0
    rows = {"preflight": lambda: preflight(settings, a.backup, Path(a.node_memory) if a.node_memory else None),
            "verify": lambda: verify(settings), "rollback-check": rollback_check}[a.cmd]()
    code = _print(rows)
    if a.cmd == "preflight":
        print("\n" + ("Preflight passed." if code == 0 else "Preflight found problems: fix them before any cutover."))
        print("Final authorization gate (owner):")
        for g in GATE:
            print(f"  - {g}")
    return code


if __name__ == "__main__":
    raise SystemExit(main())
