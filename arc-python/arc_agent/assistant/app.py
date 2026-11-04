"""The ARC assistant process: tray + shortcut + hands-free conversation.

Voice features are opt-in: the microphone opens only for a conversation you
start (tray, shortcut) or while "Hey Arc" listening is switched on in the tray.
Quitting, muting or a crash closes the microphone (Windows releases the device
with the process). Destructive changes are approved only in a visible dialog."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
import urllib.request
from dataclasses import asdict, dataclass, fields
from pathlib import Path
from typing import Any, Callable

from ..voice.conversation import Conversation, ConversationSettings
from ..voice.session import ArcApi
from ..voice.vad import VadSettings

STATE_LABELS = {
    "idle": "Idle (microphone off)", "wake": "Listening for \u201cHey Arc\u201d", "active": "In a conversation",
    "recording": "Hearing you", "processing": "Thinking", "speaking": "Speaking", "muted": "Microphone muted",
    "error": "Problem (see message)", "offline": "ARC service not running",
}


@dataclass
class AssistantConfig:
    wake_word: bool = False  # opt-in; off by default
    hotkey: str = "ctrl+alt+a"
    inactivity_s: float = 20.0
    silence_ms: int = 800
    sensitivity: float = 0.5
    voice: str = ""  # e.g. "Zira"; empty = the first installed English voice
    rate: int = -1  # -10 (slow) .. 10 (fast)
    speak: bool = True
    start_service: bool = True  # start the ARC service if it isn't running

    @classmethod
    def load(cls, path: Path) -> "AssistantConfig":
        try:
            raw = json.loads(path.read_text("utf-8"))
        except (OSError, ValueError):
            raw = {}
        known = {f.name for f in fields(cls)}
        cfg = cls(**{k: v for k, v in raw.items() if k in known})
        cfg.inactivity_s = float(min(300, max(5, cfg.inactivity_s)))
        cfg.silence_ms = int(min(3000, max(300, cfg.silence_ms)))
        cfg.sensitivity = float(min(1, max(0, cfg.sensitivity)))
        cfg.rate = int(min(10, max(-10, cfg.rate)))
        return cfg

    def save(self, path: Path) -> None:
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(asdict(self), indent=2), "utf-8")
        tmp.replace(path)


def service_api(data_dir: Path) -> ArcApi | None:
    try:
        control = json.loads((data_dir / "control.json").read_text("utf-8"))
        api = ArcApi(control["port"], control["token"])
        req = urllib.request.Request(f"{api.base}/v1/health", headers={"Authorization": f"Bearer {api.token}"})
        with urllib.request.urlopen(req, timeout=3) as r:
            return api if r.status == 200 else None
    except (OSError, ValueError, KeyError):
        return None


def start_service(data_dir: Path, wait_s: float = 20.0) -> ArcApi | None:
    """Start `python -m arc_agent` in the background (no window) and wait for it."""
    exe = Path(sys.executable)
    if exe.name.lower() == "pythonw.exe":
        exe = exe.with_name("python.exe")
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    subprocess.Popen([str(exe), "-m", "arc_agent", "--data-dir", str(data_dir)], creationflags=flags, close_fds=True,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     cwd=str(Path(__file__).resolve().parents[2]))
    deadline = time.monotonic() + wait_s
    while time.monotonic() < deadline:
        api = service_api(data_dir)
        if api:
            return api
        time.sleep(0.3)
    return None


class Assistant:
    def __init__(self, data_dir: Path, source_factory: Callable[[], Any] | None = None, tray_factory: Callable[..., Any] | None = None,
                 show: Callable[[str], None] = lambda line: print(line, flush=True)) -> None:
        self.data_dir = data_dir
        self.config_path = data_dir / "assistant.json"
        if not self.config_path.exists():
            data_dir.mkdir(parents=True, exist_ok=True)
            AssistantConfig().save(self.config_path)
        self.config = AssistantConfig.load(self.config_path)
        self.show = show
        if source_factory is None:
            from ..voice.mic import MicStream

            source_factory = MicStream
        self.source_factory = source_factory
        self.api: ArcApi | None = None
        self.started_service = False
        self.conversation: Conversation | None = None
        if tray_factory is None:
            from .tray import Tray

            tray_factory = Tray
        self.tray = tray_factory("ARC", self.menu, on_hotkey=self.hotkey, hotkey=self.config.hotkey, on_click=self.hotkey)

    # ---- lifecycle -----------------------------------------------------------
    def connect(self) -> bool:
        self.api = service_api(self.data_dir)
        if not self.api and self.config.start_service:
            self.show("Starting the ARC service...")
            self.api = start_service(self.data_dir)
            self.started_service = self.api is not None
        if not self.api:
            self.tray.set_state("offline")
            self.tray.notify("ARC is not running", "Start it with: python -m arc_agent")
            return False
        self.conversation = Conversation(
            self.api, self.source_factory,
            ConversationSettings(wake_word=self.config.wake_word, inactivity_s=self.config.inactivity_s,
                                 vad=VadSettings(sensitivity=self.config.sensitivity, silence_ms=self.config.silence_ms),
                                 speak_options={k: v for k, v in (("voice", self.config.voice), ("rate", self.config.rate)) if v not in ("", None)},
                                 speak=self.config.speak),
            on_state=self._on_state, on_line=self.show, on_pending=self._on_pending,
        )
        self.conversation.start()
        return True

    def _on_state(self, state: str) -> None:
        self.tray.set_state(state, STATE_LABELS.get(state, state))

    def _on_pending(self, proposal: dict) -> None:
        if not proposal.get("voice_ok", True):
            self.tray.notify("ARC needs your approval", proposal["summary"] + " Right-click the ARC icon → Review pending change.")

    def run(self) -> None:
        threading.Thread(target=self.connect, daemon=True).start()
        self.tray.run()  # blocks until Quit
        self.shutdown()

    def shutdown(self) -> None:
        if self.conversation:
            self.conversation.close()  # closes the microphone
            self.conversation = None
        if self.started_service and self.api:
            self.api._json("POST", "/v1/shutdown")

    # ---- controls ---------------------------------------------------------------
    def hotkey(self) -> None:
        c = self.conversation
        if not c:
            return self.tray.notify("ARC is not running", "Use Restart ARC in the tray menu.")
        if c.state == "speaking":
            c.stop_speaking()
        elif c.state in ("active", "recording"):
            c.go_to_sleep()
        else:
            c.start_conversation()

    def toggle_wake(self) -> None:
        self.config.wake_word = not self.config.wake_word
        self.config.save(self.config_path)
        if self.conversation:
            self.conversation.set_wake_word(self.config.wake_word)
        self.show("Listening for \u201cHey Arc\u201d is on." if self.config.wake_word else "\u201cHey Arc\u201d listening is off; the microphone is closed until you start a conversation.")

    def toggle_mute(self) -> None:
        if self.conversation:
            self.conversation.set_muted(not self.conversation.muted)

    def review_pending(self) -> None:
        c = self.conversation
        if not c or not c.pending:
            return
        p = c.pending

        def ask() -> None:
            ok = self.tray.confirm_dialog("ARC wants to make a change", p["summary"] + "\n\nApprove this change?")
            if c.pending is not p:
                return  # it was replaced or cancelled meanwhile
            c.pending = None
            r = self.api.confirm(p["id"]) if ok else self.api.reject(p["id"])  # type: ignore[union-attr]
            self.show(f"ARC: {r.get('reply', '')}")
            self.tray.notify("ARC", r.get("reply", ""))

        self.tray.call(ask)

    def restart(self) -> None:
        if self.conversation:
            self.conversation.close()
            self.conversation = None
        self.config = AssistantConfig.load(self.config_path)
        threading.Thread(target=self.connect, daemon=True).start()

    def open_settings(self) -> None:
        notepad = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "notepad.exe")
        subprocess.Popen([notepad, str(self.config_path)], shell=False)
        self.show("Edit the settings, save, then choose Restart ARC.")

    def quit(self) -> None:
        self.tray.stop()

    def menu(self) -> list[tuple[str, Callable[[], None] | None, dict]]:
        c = self.conversation
        state = c.state if c else "offline"
        talking = bool(c and c.state in ("active", "recording", "processing", "speaking"))
        return [
            (f"ARC: {STATE_LABELS.get(state, state)}", None, {}),
            ("-", None, {}),
            ("End conversation" if talking else f"Start conversation ({self.config.hotkey})", self.hotkey if c else None, {}),
            ("Listen for \u201cHey Arc\u201d", self.toggle_wake if c else None, {"checked": self.config.wake_word}),
            ("Mute microphone", self.toggle_mute if c else None, {"checked": bool(c and c.muted)}),
            ("Stop speaking", (c.stop_speaking if c else None), {}),
            ("Replay last reply", (c.replay if c and c.last_spoken else None), {}),
            ("Review pending change\u2026", self.review_pending if c and c.pending else None, {}),
            ("-", None, {}),
            ("Restart ARC", self.restart, {}),
            ("Open settings", self.open_settings, {}),
            ("Quit ARC", self.quit, {}),
        ]
