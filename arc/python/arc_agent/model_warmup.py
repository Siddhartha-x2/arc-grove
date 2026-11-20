"""Get Qwen ready in LM Studio after sign-in, so ARC doesn't depend on Grove's old startup to do it.

Opt-in (assistant.json "start_model", or `python -m arc_agent.cli model-autostart on`). It mirrors what Grove's
startup did, and nothing more:
- wait a little after sign-in (LM Studio may be starting on its own),
- if LM Studio's local server is off, start it on 127.0.0.1:1235 only,
- if no model is loaded, load Qwen with the usual context length.
It never downloads, unloads or replaces a model, never binds beyond 127.0.0.1, runs `lms` directly (no shell), and
tries once per sign-in. If anything fails, ARC simply reports the model as offline, as it does today.
"""

from __future__ import annotations

import os
import subprocess
import time
from pathlib import Path
from typing import Callable

MODEL = "qwen/qwen3.5-9b"
CONTEXT = 16384
PORT = 1235


def default_lms() -> str:
    return str(Path.home() / ".lmstudio" / "bin" / "lms.exe")


def valid_lms(path: str) -> bool:
    return bool(path) and os.path.isabs(path) and os.path.basename(path).lower() == "lms.exe" and os.path.isfile(path)


def run_lms(lms: str, args: list[str], timeout: float = 180.0) -> int:
    env = {k: v for k, v in os.environ.items() if k not in ("LMS_SERVER_HOST", "GROVE_LM_API_KEY")}
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        return subprocess.run([lms, *args], shell=False, env=env, timeout=timeout, creationflags=flags,
                              stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode
    except (OSError, subprocess.TimeoutExpired):
        return -1


def warm_model(status: Callable[[], str], lms: str, run: Callable[[str, list[str]], int] = run_lms,
               wait: Callable[[float], None] = time.sleep, settle_s: float = 15.0, log: Callable[[str], None] = lambda _: None) -> str:
    """One attempt to get the model ready. Returns the final state: ready, unloaded, offline, error or skipped."""
    state = status()
    if state == "ready":
        return state
    if not valid_lms(lms):
        log("model warm-up skipped: lms.exe not found")
        return "skipped"
    wait(settle_s)
    state = status()
    if state == "offline":
        log("starting LM Studio's local server")
        run(lms, ["server", "start", "--port", str(PORT), "--bind", "127.0.0.1"])
        for _ in range(12):
            state = status()
            if state != "offline":
                break
            wait(5.0)
    if state == "unloaded":
        log("loading Qwen")
        run(lms, ["load", MODEL, "--identifier", MODEL, "--context-length", str(CONTEXT), "--yes"])
        state = status()
    log(f"model warm-up finished: {state}")
    return state
