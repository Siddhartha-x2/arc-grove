"""Windows assistant: tray (real Win32 icon, menu actions, state), global
shortcut (registration, conflict reporting, press), the assistant flow with an
on-screen approval for a destructive change, and starting/stopping the ARC
service process. No microphone (synthetic sources) and no speakers."""

from __future__ import annotations

import ctypes
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

from arc_agent.assistant.app import Assistant, AssistantConfig, service_api, start_service
from arc_agent.assistant.tray import parse_hotkey
from arc_agent.config import Settings
from arc_agent.service import ArcService
from arc_agent.voice.conversation import WavSource

from .fakes import SYNTHETIC_TASKS, TOKEN, FakeGrove, ScriptedModel, fixture_router, free_port
from .speech_synth import noise, synth_pcm
from .test_conversation import HAS_WHISPER

WIN = sys.platform == "win32"


class HotkeyParseTests(unittest.TestCase):
    def test_parse(self) -> None:
        self.assertEqual(parse_hotkey("ctrl+alt+a"), (0x3, 0x41))
        self.assertEqual(parse_hotkey("Ctrl+Shift+Space"), (0x6, 0x20))
        self.assertEqual(parse_hotkey("alt+f9"), (0x1, 0x78))
        for bad in ("a", "ctrl+", "hyper+a", "ctrl+alt+enter", ""):
            with self.assertRaises(ValueError, msg=bad):
                parse_hotkey(bad)


@unittest.skipUnless(WIN, "Windows tray")
class TrayTests(unittest.TestCase):
    def start_tray(self, **kw):
        from arc_agent.assistant.tray import Tray

        t = Tray("ARC test", **kw)
        th = threading.Thread(target=t.run, daemon=True)
        th.start()
        self.assertTrue(t.ready.wait(10))
        self.addCleanup(lambda: (t.stop(), th.join(5)))
        return t, th

    def test_icon_states_menu_and_shortcut_conflict(self) -> None:
        from arc_agent.assistant.tray import HOTKEY_ID, WM_HOTKEY, user32

        pressed, actions = [], []
        menu = lambda: [("Status", None, {}), ("-", None, {}), ("Do it", lambda: actions.append("do"), {}), ("Off", lambda: actions.append("x"), {"disabled": True})]  # noqa: E731
        a, _ = self.start_tray(menu=menu, on_hotkey=lambda: pressed.append(1), hotkey="ctrl+alt+shift+f11")
        self.assertTrue(a.hotkey_ok, "first registration succeeds")
        b, _ = self.start_tray(menu=menu, on_hotkey=lambda: pressed.append(2), hotkey="ctrl+alt+shift+f11")
        self.assertFalse(b.hotkey_ok, "a taken shortcut is reported, not overridden")
        for s in ("wake", "recording", "processing", "speaking", "muted", "error", "idle"):
            a.set_state(s, s)
            deadline = time.time() + 5  # repaints show only the latest state, so wait for each one under load
            while s not in a._icons and time.time() < deadline:
                time.sleep(0.02)
        self.assertEqual(len(a._icons), 7, "one icon per state")
        self.assertTrue(a.run_menu_item("Do it"))
        self.assertFalse(a.run_menu_item("Off"), "disabled items do nothing")
        self.assertFalse(a.run_menu_item("Status"))
        self.assertEqual(actions, ["do"])
        user32.PostMessageW(a.hwnd, WM_HOTKEY, HOTKEY_ID, 0)
        deadline = time.time() + 5
        while not pressed and time.time() < deadline:
            time.sleep(0.05)
        self.assertEqual(pressed, [1])
        ran = threading.Event()
        a.call(ran.set)
        self.assertTrue(ran.wait(5), "work can be handed to the tray thread")


class FakeTray:
    def __init__(self, title, menu, on_hotkey=None, hotkey=None, on_click=None):
        self.menu, self.states, self.notes, self.approve = menu, [], [], True

    def set_state(self, s, detail=""):
        self.states.append(s)

    def notify(self, title, text):
        self.notes.append((title, text))

    def call(self, fn):
        fn()

    def confirm_dialog(self, title, text):
        self.dialog = text
        return self.approve

    def run(self):
        pass

    def stop(self):
        pass


@unittest.skipUnless(WIN and HAS_WHISPER, "needs Windows speech and whisper.cpp")
class AssistantFlowTests(unittest.TestCase):
    def test_shortcut_conversation_and_on_screen_approval(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        d = Path(tmp.name)
        grove = FakeGrove(SYNTHETIC_TASKS)
        self.addCleanup(grove.close)
        from arc_agent.voice.windows_speech import WindowsSpeech

        svc = ArcService(Settings(data_dir=d, port=free_port()), model=ScriptedModel(fixture_router), protect_secrets=False, tts=WindowsSpeech(silent=True))
        svc.start()
        self.addCleanup(svc.stop)
        svc.connect_grove(grove.origin, TOKEN)
        pcm = noise(800) + synth_pcm("Delete my java assignment.") + noise(1300) + synth_pcm("Yes.") + noise(1500)
        lines: list[str] = []
        app = Assistant(d, source_factory=lambda: WavSource(pcm, realtime=True), tray_factory=FakeTray, show=lines.append)
        self.assertFalse(app.config.wake_word, "Hey Arc listening is off by default")
        self.assertTrue(app.connect())
        self.addCleanup(app.shutdown)
        self.assertEqual(app.conversation.state, "idle", "microphone closed until asked")
        app.hotkey()  # the shortcut starts a conversation
        app.conversation._thread.join(90)
        self.assertTrue(any("needs confirmation on screen" in line for line in lines), lines)
        self.assertEqual(len(grove.tasks), 3, "a spoken yes cannot delete")
        self.assertTrue(app.tray.notes and "approval" in app.tray.notes[0][0])
        review = next(item for item in app.menu() if item[0].startswith("Review pending change"))
        self.assertTrue(review[1], "Review pending change is enabled")
        app.review_pending()  # visible dialog approves
        self.assertIn("Delete Grove task", app.tray.dialog)
        self.assertEqual(len(grove.tasks), 2)
        self.assertIsNone(app.conversation.pending)
        cfg = AssistantConfig.load(d / "assistant.json")
        self.assertEqual((cfg.wake_word, cfg.hotkey), (False, "ctrl+alt+a"))
        app.toggle_wake()
        self.assertTrue(AssistantConfig.load(d / "assistant.json").wake_word)


@unittest.skipUnless(WIN, "Windows process flags")
class ServiceProcessTests(unittest.TestCase):
    def test_start_and_shutdown_service_process(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        d = Path(tmp.name)
        old = os.environ.get("ARC_PORT")
        os.environ["ARC_PORT"] = str(free_port())
        try:
            self.assertIsNone(service_api(d))
            api = start_service(d)
        finally:
            if old is None:
                os.environ.pop("ARC_PORT", None)
            else:
                os.environ["ARC_PORT"] = old
        self.assertIsNotNone(api, "the ARC service started in the background")
        self.assertEqual(api._json("POST", "/v1/shutdown"), {"stopping": True})
        deadline = time.time() + 15
        while (d / "control.json").exists() and time.time() < deadline:
            time.sleep(0.2)
        self.assertFalse((d / "control.json").exists(), "the service stopped cleanly")
        self.assertIsNone(service_api(d))


if __name__ == "__main__":
    unittest.main()
