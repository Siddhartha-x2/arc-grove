"""ARC voice client: a foreground console you start yourself.

  python -m arc_agent.voice_client [--data-dir DIR] [--no-speech] [--no-hotkey] [--shortcut ctrl+alt+a]

  Enter or Space, or the global shortcut (Ctrl+Alt+Space, else the first free
  fallback): start / stop talking, or interrupt ARC
  y / n: confirm or reject a proposed change     m: microphone on/off     q: quit

No startup entry, no tray and no always-on listening: the microphone opens only
while you are talking, and closing this window releases the shortcut."""

from __future__ import annotations

import argparse
import json
import sys
import threading
from pathlib import Path

from .config import Settings
from .voice.capture import SHORTCUTS, Recording, first_free_hotkey
from .voice.session import ArcApi, VoiceSession


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="arc-voice", description="Push-to-talk voice for a running ARC.")
    p.add_argument("--data-dir")
    p.add_argument("--no-speech", action="store_true")
    p.add_argument("--no-hotkey", action="store_true")
    p.add_argument("--shortcut", choices=sorted(SHORTCUTS), default="ctrl+alt+space")
    a = p.parse_args(argv)
    if sys.platform != "win32":
        print("ARC voice needs Windows.", file=sys.stderr)
        return 1
    import msvcrt  # Windows console keys, foreground only

    data_dir = Path(a.data_dir) if a.data_dir else Settings.from_env().data_dir
    try:
        control = json.loads((data_dir / "control.json").read_text("utf-8"))
    except (OSError, ValueError):
        print("ARC is not running. Start it with: python -m arc_agent", file=sys.stderr)
        return 1
    api = ArcApi(control["port"], control["token"])
    session = VoiceSession(
        api,
        recorder=lambda on_started: Recording(on_started=on_started),
        show=lambda line: print(line, flush=True),
        status=lambda s: sys.stdout.write(f"\x1b]0;ARC voice — {s}\x07"),
        speak=not a.no_speech,
    )
    hotkey = None
    if not a.no_hotkey:
        def find() -> None:
            nonlocal hotkey
            hotkey = first_free_hotkey(session.press, a.shortcut)
            print(f"Shortcut {hotkey.name} works from any app while this window is open." if hotkey
                  else "Every ARC shortcut is taken by another app. Use Enter in this window.", flush=True)
        threading.Thread(target=find, daemon=True).start()
    print("ARC voice. Enter/Space: talk or stop · y/n: confirm/reject · m: mic on/off · q: quit" + ("" if not a.no_speech else " · speech output off"), flush=True)

    # Show (and speak, when idle) briefings the scheduler produced while this window is open.
    stop = threading.Event()
    last = {"id": None}

    def notes(first: bool) -> None:
        r = api.notifications(last["id"])
        for n in r.get("notifications", []):
            last["id"] = n["id"]
            if first:
                continue  # don't replay older ones at startup
            print(f"ARC ({n['kind']}): {n['text']}", flush=True)
            if not a.no_speech and session.state == "idle":
                api.speak(n["text"])

    notes(True)
    threading.Thread(target=lambda: [notes(False) for _ in iter(lambda: stop.wait(30), True)], daemon=True).start()
    try:
        while True:
            k = msvcrt.getwch()
            if k in ("\x03", "q", "Q"):
                break
            if k in ("\r", "\n", " "):
                session.press()
            else:
                session.key(k.lower())
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
        session.close()
        if hotkey:
            hotkey.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
