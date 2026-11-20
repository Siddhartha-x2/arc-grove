"""python -m arc_agent.assistant [--data-dir DIR]

Starts ARC's tray icon and shortcut (and the ARC service if it isn't running).
Nothing listens until you start a conversation or turn on "Hey Arc" in the tray."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from ..config import Settings

TRAY_LOCK = "assistant.lock"


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="arc-assistant", description="ARC tray, shortcut and hands-free voice.")
    p.add_argument("--data-dir")
    a = p.parse_args(argv)
    if sys.platform != "win32":
        print("The ARC assistant needs Windows.", file=sys.stderr)
        return 1
    from ..instance import AlreadyRunning, InstanceLock
    from .app import Assistant

    data_dir = Path(a.data_dir) if a.data_dir else Settings.from_env().data_dir
    lock = InstanceLock(data_dir, TRAY_LOCK)  # one tray per data folder; the OS frees it if the tray dies
    try:
        lock.acquire()
    except AlreadyRunning:
        print("ARC's tray is already running; look for its icon in the taskbar tray.", file=sys.stderr)
        return 0
    try:
        Assistant(data_dir).run()
    finally:
        lock.release()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
