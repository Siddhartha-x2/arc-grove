"""python -m arc_agent.assistant [--data-dir DIR]

Starts ARC's tray icon and shortcut (and the ARC service if it isn't running).
Nothing listens until you start a conversation or turn on "Hey Arc" in the tray."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from ..config import Settings


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="arc-assistant", description="ARC tray, shortcut and hands-free voice.")
    p.add_argument("--data-dir")
    a = p.parse_args(argv)
    if sys.platform != "win32":
        print("The ARC assistant needs Windows.", file=sys.stderr)
        return 1
    from .app import Assistant

    data_dir = Path(a.data_dir) if a.data_dir else Settings.from_env().data_dir
    Assistant(data_dir).run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
