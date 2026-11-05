"""Everyday features: exact answers, media keys, focus sessions, the daily rhythm (morning briefing and evening
wrap-up notifications), and opt-in spoken notifications. Synthetic data, fake media keys, no real speech."""

from __future__ import annotations

import os
import tempfile
import threading
import time
import unittest
from pathlib import Path

from arc_agent import local_tools
from arc_agent.config import Settings
from arc_agent.service import ArcService
from arc_agent.timeutil import zone_instant

from .fakes import TOKEN, FakeGrove, ScriptedModel, fixture_router, free_port
from .test_service import call

TODAY, TZ = "2026-11-05", "Asia/Kolkata"


class LocalToolsTests(unittest.TestCase):
    def test_exact_answers_and_refusals(self) -> None:
        now = zone_instant(TODAY, 18 * 60, TZ)
        a = lambda q: local_tools.answer(q, now, TZ, power=lambda: "Battery at 50%, plugged in.")  # noqa: E731
        self.assertEqual(a("what's 15% of 2400"), "15% of 2400 = 360.")
        self.assertEqual(a("(12.5 + 7) * 3"), "(12.5 + 7) * 3 = 58.5.")
        self.assertEqual(a("5 km in miles"), "5 km is 3.1069 miles.")
        self.assertEqual(a("30 c to f"), "30 °C is 86 °F.")
        self.assertIn("in Tokyo (Asia/Tokyo)", a("what time is it in Tokyo?"))
        self.assertEqual(a("how many days until 2026-12-25"), "50 days until Friday 25 December 2026.")
        self.assertEqual(a("days until Dec 25"), "50 days until Friday 25 December 2026.")
        self.assertEqual(a("what day is 2026-12-31"), "31 December 2026 is a Thursday.")
        self.assertEqual(a("how's my battery"), "Battery at 50%, plugged in.")
        for q in ("tell me a joke", "what's 1/0", "2**999999", "import os", "__import__('os')", "5 parsecs in miles"):
            self.assertIsNone(a(q), q)


class DailyTests(unittest.TestCase):
    def setUp(self) -> None:
        t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(t.cleanup)
        self.dir = Path(t.name)
        self.port = free_port()
        self.clock = [zone_instant(TODAY, 18 * 60, TZ)]
        self.grove = FakeGrove([{"id": "t-dsa", "title": "Synthetic DSA practice", "due": TODAY, "subject": "DSA", "priority": "high", "done": False}], today=TODAY)
        self.addCleanup(self.grove.close)
        self.model = ScriptedModel(fixture_router)
        self.pressed: list[tuple[str, int]] = []
        self.svc = ArcService(Settings(data_dir=self.dir, port=self.port), model=self.model, protect_secrets=False, now=lambda: self.clock[0])
        self.svc.agent.media = lambda k, n: self.pressed.append((k, n))
        self.svc.agent.battery = lambda: "Battery at 64%, on battery."
        self.svc.start()
        self.addCleanup(lambda: self.svc._server and self.svc.stop())
        self.svc.connect_grove(self.grove.origin, TOKEN)
        self.svc.prefs.set({"day_start": 0, "day_end": 1440})
        self.notes: list[str] = []
        self.svc.scheduler.on_notify = lambda n: self.notes.append(n["text"])

    def say(self, text: str) -> dict:
        code, out = call(self.port, "POST", "/v1/message", self.svc.control_token, {"text": text})
        self.assertEqual(code, 200, out)
        return out

    def confirm(self, p: dict) -> dict:
        return call(self.port, "POST", f"/v1/proposals/{p['id']}/confirm", self.svc.control_token, {})[1]

    def tick(self) -> list[str]:
        self.svc.scheduler._last_periodic.clear()
        before = len(self.notes)
        self.svc.scheduler.tick()
        return self.notes[before:]

    def test_quick_answers_are_exact_and_work_offline(self) -> None:
        self.assertEqual(self.say("what's 15% of 2400")["reply"], "15% of 2400 = 360.")
        self.assertIn("50 days", self.say("how many days until 2026-12-25")["reply"])
        self.assertEqual(self.say("how's my battery")["reply"], "Battery at 64%, on battery.")
        self.assertIn("won't guess", self.say("what's 1/0")["reply"])
        self.model.state = "offline"
        out = self.say("what's 2 + 2")
        self.assertTrue(out["reply"].startswith("My local model is offline"))
        self.assertIn("= 4.", out["reply"])

    def test_media_keys_need_approval(self) -> None:
        p = self.say("pause the music")["proposal"]
        self.assertEqual((p["tool"], p["preview"]["media"]), ("media.control", "play_pause"))
        self.assertEqual(self.pressed, [], "nothing pressed before approval")
        self.assertTrue(self.confirm(p).get("performed"))
        self.assertEqual(self.pressed, [("play_pause", 1)])
        self.confirm(self.say("turn the volume louder")["proposal"])
        self.assertEqual(self.pressed[-1], ("volume_up", 5))
        self.confirm(self.say("next song please")["proposal"])
        self.assertEqual(self.pressed[-1], ("next", 1))

    def test_focus_session(self) -> None:
        p = self.say("start a 25-minute focus on DSA practice")["proposal"]
        self.assertEqual(p["tool"], "focus.start")
        self.assertTrue(p["preview"]["clock_block"])
        self.assertEqual(self.grove.days.get(TODAY, []), [])
        res = self.confirm(p)
        self.assertTrue(res.get("performed"), res)
        block = self.grove.days[TODAY][0]
        self.assertEqual((block["s"], block["e"], block["title"]), (18.0, 18 + 25 / 60, "DSA practice"))
        self.assertIn("already running", self.say("start a 30-minute focus on reading")["reply"])
        self.clock[0] += 10 * 60
        self.assertEqual(self.tick(), [])
        self.clock[0] += 16 * 60
        self.assertEqual(self.tick(), ["Focus done: DSA practice. Take a short break."])
        self.assertIn("No focus session", self.say("stop focus")["reply"])
        call(self.port, "POST", f"/v1/undo/{res['receipt_id']}", self.svc.control_token, {})
        self.assertEqual(self.grove.days[TODAY], [])

    def test_focus_stop_and_busy_clock(self) -> None:
        self.grove.days[TODAY] = [{"id": "b1", "s": 18, "e": 19, "title": "Synthetic class", "color": 1}]
        p = self.say("start a 20-minute focus on reading")["proposal"]
        self.assertFalse(p["preview"]["clock_block"])
        self.assertIn("busy", p["summary"])
        self.confirm(p)
        self.confirm(self.say("stop focus")["proposal"])
        self.clock[0] += 30 * 60
        self.assertEqual(self.tick(), [], "a stopped session never pings")

    def test_daily_rhythm(self) -> None:
        p = self.say("brief me every morning at 08:00")["proposal"]
        self.assertEqual(p["tool"], "rhythm.set")
        self.assertIsNone(self.svc.prefs.get().briefing_time, "off until approved")
        self.confirm(p)
        self.assertEqual(self.svc.prefs.get().briefing_time, 480)
        self.confirm(self.say("wrap up every evening at 21:30")["proposal"])
        self.assertEqual(self.svc.prefs.get().wrapup_time, 1290)
        self.clock[0] = zone_instant(TODAY, 21 * 60 + 31, TZ)
        notes = self.tick()
        wrap = [n for n in notes if n.startswith("Wrapping up")]
        self.assertEqual(len(wrap), 1, notes)
        self.assertIn("Still open from today: Synthetic DSA practice", wrap[0])
        self.assertNotIn("Confirm or reject", wrap[0])
        self.assertEqual(self.svc.approvals.pending(), [], "a scheduled wrap-up leaves nothing waiting")
        self.confirm(self.say("turn off the morning briefing")["proposal"])
        self.assertIsNone(self.svc.prefs.get().briefing_time)


class SpokenNotificationTests(unittest.TestCase):
    def test_opt_in_and_never_over_a_conversation(self) -> None:
        from arc_agent.assistant import app as app_mod

        from .test_assistant import FakeTray

        t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(t.cleanup)
        a = app_mod.Assistant(Path(t.name), source_factory=lambda: None, tray_factory=FakeTray, show=lambda s: None)
        spoken: list[str] = []
        done = threading.Event()

        class Api:
            def speak(self_inner, text):
                spoken.append(text)
                done.set()

        a.api = Api()
        self.assertFalse(a.config.speak_notifications, "off by default")
        a._maybe_speak("Reminder: synthetic")
        time.sleep(0.2)
        self.assertEqual(spoken, [])
        self.assertIn("Speak notifications", [m[0] for m in a.menu()])
        a.toggle_speak_notifications()
        self.assertTrue(app_mod.AssistantConfig.load(a.config_path).speak_notifications, "saved")
        a._maybe_speak("Reminder: synthetic")
        done.wait(2)
        self.assertEqual(spoken, ["Reminder: synthetic"])
        a.conversation = type("C", (), {"muted": False, "state": "active"})()
        a._maybe_speak("Reminder: during a conversation")
        time.sleep(0.2)
        self.assertEqual(spoken, ["Reminder: synthetic"], "never talks over a conversation")


if __name__ == "__main__":
    unittest.main()
