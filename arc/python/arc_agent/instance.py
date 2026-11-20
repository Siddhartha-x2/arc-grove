"""One ARC per data folder, and one owner per port.

Two ARC services sharing a data folder would share memory, keys and the audit log, and could both act on the
same request. The lock is an OS file lock on `arc.lock`, so it is released by the OS when the process dies: a
crash never leaves ARC unable to start again.

On Windows, Python's HTTPServer sets SO_REUSEADDR, which lets a second process bind a port that is already in
use. ExclusiveServer binds with SO_EXCLUSIVEADDRUSE instead, so a second ARC on the same port is refused.
"""

from __future__ import annotations

import os
import socket
import sys
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import IO


class AlreadyRunning(RuntimeError):
    pass


class InstanceLock:
    def __init__(self, data_dir: Path, name: str = "arc.lock") -> None:
        self.path = data_dir / name
        self._f: IO[bytes] | None = None

    def acquire(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        f = open(self.path, "a+b")
        try:
            if sys.platform == "win32":
                import msvcrt

                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            f.close()
            raise AlreadyRunning(f"Another ARC is already using {self.path.parent}. Stop it first (tray menu: Quit ARC, or `python -m arc_agent.cli shutdown`).") from None
        # The pid is informational only (`doctor` shows it); byte 0 holds the lock.
        f.seek(16)
        f.truncate()
        f.write(str(os.getpid()).encode())
        f.flush()
        self._f = f

    def release(self) -> None:
        f, self._f = self._f, None
        if not f:
            return
        try:
            if sys.platform == "win32":
                import msvcrt

                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        except OSError:
            pass
        f.close()

    @property
    def held(self) -> bool:
        return self._f is not None


def _try_lock(f: IO[bytes]) -> bool:
    try:
        if sys.platform == "win32":
            import msvcrt

            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)
        return True
    except OSError:
        return False


def lock_holder(data_dir: Path) -> int | None:
    """The pid of the ARC holding this data folder, or None if no ARC holds it. Writes nothing."""
    path = data_dir / "arc.lock"
    try:
        f = open(path, "rb")
    except OSError:
        return None
    with f:
        if _try_lock(f):
            return None
        try:
            f.seek(16)  # skip byte 0: Windows refuses reads of a locked range
            raw = f.read(32).strip()
        except OSError:
            raw = b""
    return int(raw) if raw.isdigit() else -1


class ExclusiveServer(ThreadingHTTPServer):
    allow_reuse_address = False

    def server_bind(self) -> None:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)  # type: ignore[attr-defined]
        super().server_bind()
