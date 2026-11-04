"""Spoken replies with Windows' built-in English voices (ported from
scripts/windows-speech.mjs). One bounded PowerShell child at a time, started
without a shell; the text goes in on stdin as JSON and is never interpolated
into code or logged. The child watches ARC's process and stops if ARC exits.
`silent=True` synthesises into memory without the speakers (tests)."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Callable

from . import VoiceError

SCRIPT = Path(__file__).with_name("windows_speech.ps1")


class WindowsSpeech:
    supported = sys.platform == "win32"

    def __init__(self, silent: bool = False, timeout: float = 120.0) -> None:
        self.silent, self.timeout = silent, timeout
        self._child: subprocess.Popen | None = None
        self._lock = threading.Lock()

    @property
    def busy(self) -> bool:
        return self._child is not None

    def speak(self, text: str, volume: float, cancel: threading.Event, on_event: Callable[[str], None] = lambda e: None, rate: int = -1, voice: str = "") -> None:
        if not self.supported:
            raise VoiceError("Windows voice needs Windows.")
        if cancel.is_set():
            raise VoiceError("Windows speech cancelled.")
        with self._lock:
            if self._child:
                raise VoiceError("Windows voice is already speaking. Stop it first.")
            env = {k: os.environ[k] for k in ("SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE") if k in os.environ}
            ps = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
            args = [ps, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", str(SCRIPT), "-OwnerPid", str(os.getpid())]
            if self.silent:
                args.append("-SilentTest")
            child = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, shell=False, env=env,
                                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            self._child = child
        state = {"started": False, "completed": False, "failure": None}

        def read() -> None:
            for raw in child.stdout:  # type: ignore[union-attr]
                line = raw.decode("utf-8", "replace").strip()
                if line == '{"event":"started"}' and not state["started"]:
                    state["started"] = True
                    on_event("started")
                elif line == '{"event":"completed"}' and state["started"]:
                    state["completed"] = True
                else:
                    state["failure"] = "Windows speech failed. Check installed voices and speakers."
                    child.kill()
                    return

        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        try:
            child.stdin.write(json.dumps({"text": text, "volume": round(volume * 100), "rate": int(rate), "voice": voice}).encode())  # type: ignore[union-attr]
            child.stdin.close()  # type: ignore[union-attr]
        except OSError:
            pass
        deadline = time.monotonic() + self.timeout
        try:
            while child.poll() is None:
                if cancel.is_set() or time.monotonic() > deadline:
                    child.kill()
                    child.wait(5)
                    raise VoiceError("Windows speech cancelled." if cancel.is_set() else "Windows speech timed out.")
                time.sleep(0.05)
            reader.join(5)
            if state["failure"] or child.returncode != 0 or not state["completed"]:
                raise VoiceError(state["failure"] or "Windows voice ended without completion.")
            on_event("completed")
        finally:
            if child.stdout:
                child.stdout.close()
            with self._lock:
                if self._child is child:
                    self._child = None

    def voices(self) -> list[str]:
        """Installed, enabled English voices (names only)."""
        if not self.supported:
            return []
        ps = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
        r = subprocess.run([ps, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT), "-OwnerPid", str(os.getpid())],
                           input=b'{"voices": true, "text": "x"}', capture_output=True, timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        out = []
        for line in r.stdout.decode("utf-8", "replace").splitlines():
            try:
                out.append(json.loads(line)["voice"])
            except (ValueError, KeyError, TypeError):
                pass
        return out

    def close(self) -> None:
        c = self._child
        if c and c.poll() is None:
            c.kill()
