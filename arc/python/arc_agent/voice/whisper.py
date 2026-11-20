"""Local speech-to-text with the existing CPU whisper.cpp install (ported from
scripts/local-speech.mjs + speech-worker.mjs). Audio goes stdin → RAM; no
upload, temp file, transcript log, network, shell, GPU, microphone access or
model download. The native process is placed in a Windows job object that
kills it if ARC exits, so a crash can't leave it running.

The runtime folder holds runtime.json (whisper-cli.exe + ggml-base.en-q5_1.bin)
and is found in this order: ARC_SPEECH_DIR, %LOCALAPPDATA%\\ARC\\speech, then,
during the migration, the Grove checkout's existing .local-speech folder."""

from __future__ import annotations

import ctypes
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

from . import VoiceError, validate_audio

EXE, MODEL = "whisper-cli.exe", "ggml-base.en-q5_1.bin"


def find_runtime_dir() -> Path | None:
    candidates = [os.environ.get("ARC_SPEECH_DIR", "")]
    if os.environ.get("LOCALAPPDATA"):
        candidates.append(os.path.join(os.environ["LOCALAPPDATA"], "ARC", "speech"))
    candidates.append(str(Path(__file__).resolve().parents[4] / "grove" / ".local-speech"))  # transition only: Grove's speech install
    for c in candidates:
        if c and (Path(c) / "runtime.json").is_file():
            return Path(c)
    return None


def _within(root: Path, file: str) -> bool:
    try:
        rel = os.path.relpath(os.path.realpath(file), os.path.realpath(root))
    except ValueError:  # another drive
        return False
    return not rel.startswith("..") and not os.path.isabs(rel)


def load_runtime(root: Path | None) -> dict[str, str] | None:
    if root is None:
        return None
    try:
        raw = json.loads((root / "runtime.json").read_text("utf-8-sig"))
        exe, model = raw["executable"], raw["model"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    for f, name in ((exe, EXE), (model, MODEL)):
        if not isinstance(f, str) or os.path.basename(f) != name or not _within(root, f) or not os.path.isfile(f):
            return None
    return {"executable": exe, "model": model}


class _KillOnClose:
    """A Windows job object that kills its processes when ARC's handle closes."""

    def __init__(self) -> None:
        self.handle = None
        if sys.platform != "win32":
            return
        k32 = ctypes.windll.kernel32  # type: ignore[attr-defined]

        class Limits(ctypes.Structure):
            _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64), ("LimitFlags", ctypes.c_uint32),
                        ("MinimumWorkingSetSize", ctypes.c_size_t), ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", ctypes.c_uint32),
                        ("Affinity", ctypes.c_size_t), ("PriorityClass", ctypes.c_uint32), ("SchedulingClass", ctypes.c_uint32)]

        class Extended(ctypes.Structure):
            _fields_ = [("Basic", Limits), ("Io", ctypes.c_uint64 * 6), ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                        ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]

        k32.CreateJobObjectW.restype = ctypes.c_void_p
        job = k32.CreateJobObjectW(None, None)
        info = Extended()
        info.Basic.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if job and k32.SetInformationJobObject(ctypes.c_void_p(job), 9, ctypes.byref(info), ctypes.sizeof(info)):
            self.handle = job

    def add(self, proc: subprocess.Popen) -> None:
        if self.handle:
            ctypes.windll.kernel32.AssignProcessToJobObject(ctypes.c_void_p(self.handle), ctypes.c_void_p(int(proc._handle)))  # type: ignore[attr-defined]


class WhisperEngine:
    def __init__(self, root: Path | None = None, threads: int = 4, timeout: float = 45.0) -> None:
        self.root = root if root is not None else find_runtime_dir()
        self.runtime = load_runtime(self.root)
        self.threads, self.timeout = threads, timeout
        self._busy = threading.Lock()
        self._job = _KillOnClose()

    def status(self) -> dict[str, Any]:
        return {"installed": bool(self.runtime), "busy": self._busy.locked(), "engine": "whisper.cpp", "model": "base.en Q5_1", "device": "CPU", "threads": self.threads}

    def transcribe(self, wav: bytes, cancel: threading.Event | None = None, prompt: str | None = None) -> dict[str, Any]:
        if not self.runtime:
            raise VoiceError("Local speech is not installed. Set ARC_SPEECH_DIR to your whisper.cpp folder. Text still works.")
        validate_audio(wav)
        if not self._busy.acquire(blocking=False):
            raise VoiceError("Another recording is being transcribed. Wait a moment and retry.")
        cancel = cancel or threading.Event()
        started = time.perf_counter()
        try:
            env = {k: os.environ[k] for k in ("SystemRoot", "WINDIR", "TEMP", "TMP", "PATH") if k in os.environ}
            # An output stem enables live stdout for stdin input on Windows; no
            # --output-* flag, so no file is written.
            args = [self.runtime["executable"], "-m", self.runtime["model"], "-f", "-", "-of", "arc-memory-only", "-ng",
                    "-t", str(self.threads), "-l", "en", "-np", "-nt", "-nf"]
            if prompt:
                args += ["--prompt", prompt[:200]]  # biases spelling, e.g. "Hey Arc."
            proc = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, shell=False, env=env,
                                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            self._job.add(proc)
            out: list[bytes] = []

            def pump() -> None:
                try:
                    proc.stdin.write(wav)  # type: ignore[union-attr]
                    proc.stdin.close()  # type: ignore[union-attr]
                except OSError:
                    pass
                out.append(proc.stdout.read(4001))  # type: ignore[union-attr]

            t = threading.Thread(target=pump, daemon=True)
            t.start()
            deadline = time.monotonic() + self.timeout
            while proc.poll() is None:
                if cancel.is_set() or time.monotonic() > deadline:
                    proc.kill()
                    proc.wait(5)
                    proc.stdout.close()  # type: ignore[union-attr]
                    raise VoiceError("Transcription cancelled." if cancel.is_set() else "Transcription timed out. Try a shorter recording.")
                time.sleep(0.05)
            t.join(5)
            proc.stdout.close()  # type: ignore[union-attr]
            text = b"".join(out).decode("utf-8", "replace").strip()
            if proc.returncode != 0:
                raise VoiceError("Local speech stopped. Retry or use text.")
            if len(text) > 4000:
                raise VoiceError("Transcription was too long. Try a shorter recording.")
            if not text or (text.startswith("[") and text.endswith("]")):
                raise VoiceError("No clear speech detected. Retry or type your request.")
            return {"text": text, "milliseconds": round((time.perf_counter() - started) * 1000)}
        finally:
            self._busy.release()
