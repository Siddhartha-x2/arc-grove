"""Personal-assistant features (JARVIS/FRIDAY-style), synthetic data only:
reminders and quiet hours, watchers, tray delivery, whole-plan bundles with partial failure and undo,
routines, evening and weekly reviews, memory suggestions, screen understanding, and the offline fallback."""

from __future__ import annotations

import json
import os
import struct
import subprocess
import sys
import tempfile
import time
import unittest
import zlib
from pathlib import Path

from arc_agent.config import Settings
from arc_agent.connectors import ConnectorError
from arc_agent.proactive import in_quiet, reminder_time
from arc_agent.service import ArcService
from arc_agent.timeutil import zone_instant

from .fakes import TOKEN, FakeGrove, ScriptedModel, fixture_router, free_port
from .test_service import call

TODAY = "2026-11-05"
TZ = "Asia/Kolkata"


def tiny_png() -> bytes:
    raw = b"\x00\xff\x00\x00"
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


class Model(ScriptedModel):
    def __init__(self) -> None:
        super().__init__(fixture_router)
        self.chat_reply: str | None = None

    def complete(self, messages, schema=None, max_tokens=300):
        if schema is None and self.chat_reply is not None and self.state == "ready":
            self.calls.append(messages)
            return self.chat_reply
        return super().complete(messages, schema, max_tokens)


class FeatureTests(unittest.TestCase):
    def setUp(self) -> None:
        t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(t.cleanup)
        self.dir = Path(t.name)
        self.port = free_port()
        self.clock = [zone_instant(TODAY, 18 * 60, TZ)]  # 18:00 IST
        tasks = [
            {"id": "t-api", "title": "Synthetic API assignment", "due": TODAY, "subject": "Backend", "priority": "high", "done": False},
            {"id": "t-dsa", "title": "Synthetic DSA set", "due": "2026-11-06", "subject": "DSA", "priority": "medium", "done": False},
            {"id": "t-old", "title": "Synthetic lab report", "due": "2026-11-03", "subject": "Lab", "priority": "low", "done": False},
        ]
        self.grove = FakeGrove(tasks, today=TODAY)
        self.addCleanup(self.grove.close)
        self.launched: list[str] = []
        notepad = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "notepad.exe")
        self.model = Model()
        self.shots = [tiny_png()]
        self.svc = ArcService(Settings(data_dir=self.dir, port=self.port), model=self.model, protect_secrets=False, now=lambda: self.clock[0],
                              desktop_options={"launch": self.launched.append, "known": [{"id": "notepad", "name": "Notepad", "aliases": ["notepad"], "paths": [notepad]}]})
        self.svc.agent.screen_capture = lambda: self.shots[0]
        self.svc.start()
        self.addCleanup(lambda: self.svc._server and self.svc.stop())
        self.svc.connect_grove(self.grove.origin, TOKEN)
        self.svc.prefs.set({"day_start": 0, "day_end": 1440})
        self.events: list[dict] = []
        self.svc.scheduler.on_notify = lambda n: (self.events.append(n), self.svc.events.publish("notification", **n))

    def say(self, text: str, sid: str | None = None) -> dict:
        code, out = call(self.port, "POST", "/v1/message", self.svc.control_token, {"text": text, **({"session_id": sid} if sid else {})})
        self.assertEqual(code, 200, out)
        return out

    def confirm(self, p: dict) -> dict:
        return call(self.port, "POST", f"/v1/proposals/{p['id']}/confirm", self.svc.control_token, {})[1]

    def tick(self) -> list[str]:
        self.svc.scheduler._last_periodic.clear()
        before = len(self.events)
        self.svc.scheduler.tick()
        return [e["text"] for e in self.events[before:]]

    # ---- reminders ----------------------------------------------------------------------------------
    def test_reminder_lifecycle_and_quiet_hours(self) -> None:
        out = self.say("remind me to call the synthetic mentor in 30 minutes")
        self.assertEqual(out["proposal"]["tool"], "reminder.create")
        self.assertIn("18:30", out["proposal"]["summary"])
        self.assertEqual(self.svc.proactive.pending()[0], [], "nothing is set before approval")
        self.assertTrue(self.confirm(out["proposal"]).get("performed"))
        self.assertIn("call the synthetic mentor", self.say("what are my reminders?")["reply"])
        self.assertEqual(self.tick(), [], "not yet")
        self.clock[0] += 31 * 60
        self.assertEqual(self.tick(), ["Reminder: call the synthetic mentor"])
        self.assertEqual(self.tick(), [], "fires once")
        notes = call(self.port, "GET", "/v1/notifications", self.svc.control_token)[1]["notifications"]
        self.assertEqual(notes[-1]["text"], "Reminder: call the synthetic mentor")
        self.assertNotIn("proposal", json.dumps(notes))
        # Quiet hours hold a reminder back until they end; nothing is dropped.
        self.svc.proactive.set_quiet(18 * 60, 19 * 60 + 30)
        p = self.say("remind me to drink water in 5 minutes")["proposal"]
        self.confirm(p)
        self.clock[0] += 10 * 60
        self.assertEqual(self.tick(), [], "quiet hours")
        self.clock[0] += 60 * 60
        self.assertEqual(self.tick(), ["Reminder: drink water"])

    def test_cancel_reminder_and_time_parsing(self) -> None:
        self.confirm(self.say("remind me to submit the synthetic form at 21:00")["proposal"])
        c = self.say("cancel the reminder about the synthetic form")
        self.assertEqual(c["proposal"]["tool"], "reminder.cancel")
        self.confirm(c["proposal"])
        self.assertEqual(self.svc.proactive.pending()[0], [])
        now = zone_instant(TODAY, 18 * 60, TZ)
        self.assertEqual(reminder_time(now, TZ, time="17:00"), zone_instant("2026-11-06", 17 * 60, TZ), "a passed time means tomorrow")
        self.assertEqual(reminder_time(now, TZ, minutes="20"), now + 1200)
        self.assertIsNone(reminder_time(now, TZ))
        self.assertTrue(in_quiet(23 * 60, (22 * 60 + 30, 7 * 60)) and in_quiet(6 * 60, (22 * 60 + 30, 7 * 60)) and not in_quiet(12 * 60, (22 * 60 + 30, 7 * 60)))
        self.assertIn("When should I remind you", self.say("remind me to stretch")["reply"])

    # ---- watchers -------------------------------------------------------------------------------------
    def test_watchers_overdue_and_due_today(self) -> None:
        w = self.say("tell me when a task becomes overdue")
        self.assertEqual(w["proposal"]["tool"], "watch.create")
        self.assertEqual(self.tick(), [], "nothing before approval")
        self.confirm(w["proposal"])
        self.assertIn("already on", self.say("tell me when a task becomes overdue")["reply"])
        first = self.tick()
        self.assertEqual(len(first), 1)
        self.assertIn("Synthetic lab report", first[0])
        self.assertEqual(self.tick(), [], "once per task per day")
        self.confirm(self.say("every morning tell me what's due")["proposal"])
        self.assertTrue(any("Synthetic API assignment" in x for x in self.tick()))
        self.grove.down = True
        self.clock[0] += 86400
        self.assertEqual(self.tick(), [], "Grove offline: no guesses, no crash")
        self.assertIn("Watchers:", self.say("what are my reminders?")["reply"])

    def test_live_feed_survives_notifications(self) -> None:
        # Regression: a notification's own id once replaced the feed's numeric id, and /v1/events then failed (500).
        self.svc.scheduler.on_notify = None
        self.svc.scheduler.on_notify = lambda n: self.svc.events.publish("notification", note_id=n["id"], kind=n["kind"], text=n["text"])
        self.svc.scheduler.notify("proactive", "Reminder: synthetic")
        self.svc.events.publish("notification", id="not-a-number", text="hostile data")
        code, feed = call(self.port, "GET", "/v1/events?after=0", self.svc.control_token)
        self.assertEqual(code, 200, feed)
        ids = [e["id"] for e in feed["events"]]
        self.assertTrue(all(isinstance(i, int) for i in ids), ids)
        self.assertEqual(call(self.port, "GET", f"/v1/events?after={max(ids)}", self.svc.control_token)[0], 200)

    def test_tray_shows_notifications(self) -> None:
        from arc_agent.assistant import app as app_mod

        from .test_assistant import FakeTray

        a = app_mod.Assistant(self.dir, source_factory=lambda: None, tray_factory=FakeTray, show=lambda s: None)
        events = iter([{"events": [{"id": 1, "type": "notification", "text": "Reminder: synthetic stretch"}], "last": 1}])

        class Api:
            def _call(self_inner, *a_, **k):
                try:
                    return next(events)
                except StopIteration:
                    a._watching = False
                    return {"events": [], "last": 1}

        a.api, a._watching = Api(), True
        a._watch_events()
        self.assertIn(("ARC", "Reminder: synthetic stretch"), a.tray.notes)

    # ---- whole-plan bundles -------------------------------------------------------------------------------
    def test_whole_plan_bundle_apply_and_undo(self) -> None:
        first = self.say("what should I work on today?")
        sid = first["session_id"]
        b = self.say("block my whole plan", sid)
        self.assertEqual(b["proposal"]["tool"], "plan.bundle")
        n = len(b["proposal"]["preview"]["blocks"])
        self.assertGreaterEqual(n, 2)
        self.assertEqual(self.grove.days.get(TODAY, []), [], "nothing changes before approval")
        done = self.confirm(b["proposal"])
        self.assertTrue(done.get("performed"))
        self.assertEqual(len(self.grove.days[TODAY]), n)
        u = call(self.port, "POST", f"/v1/undo/{done['receipt_id']}", self.svc.control_token, {})[1]
        self.assertIn(f"{n} changes", u["reply"])
        self.assertEqual(self.grove.days[TODAY], [])

    def test_bundle_stops_at_first_refusal_and_says_so(self) -> None:
        sid = self.say("what should I work on today?")["session_id"]
        p = self.say("block my whole plan", sid)["proposal"]
        g = self.svc.connectors.get("grove")
        real, calls = g.block_op, []

        def flaky(day, expected, op):
            calls.append(op)
            if len(calls) == 2:
                raise ConnectorError("conflict", "Grove changed meanwhile.")
            return real(day, expected, op)

        g.block_op = flaky
        res = self.confirm(p)
        self.assertTrue(res.get("failed"))
        self.assertTrue(res.get("partial"))
        self.assertNotIn("performed", res)
        self.assertIn("Scheduled 1 of", res["reply"])
        self.assertIn("Grove changed meanwhile", res["reply"])
        self.assertEqual(len(self.grove.days[TODAY]), 1, "exactly what it says was done")
        g.block_op = real
        call(self.port, "POST", f"/v1/undo/{res['receipt_id']}", self.svc.control_token, {})
        self.assertEqual(self.grove.days[TODAY], [])

    # ---- routines -----------------------------------------------------------------------------------------
    def test_routines(self) -> None:
        bad = self.say("create a routine called chaos: open Notepad, send an email to everyone")
        self.assertNotIn("proposal", bad)
        self.assertIn("couldn't use", bad["reply"])
        unknown = self.say("create a routine called games: open Steam")
        self.assertNotIn("proposal", unknown)
        c = self.say("create a routine called study setup: open Notepad, block 45 minutes for DSA")
        self.assertEqual(c["proposal"]["tool"], "routine.create")
        self.assertFalse((self.dir / "routines.json").exists())
        self.confirm(c["proposal"])
        self.assertIn("study setup", self.say("list my routines")["reply"])
        run = self.say("start my study setup")
        self.assertEqual(run["proposal"]["tool"], "routine.run")
        self.assertEqual(self.launched, [], "nothing runs before approval")
        res = self.confirm(run["proposal"])
        self.assertTrue(res.get("performed"), res)
        self.assertEqual(len(self.launched), 1)
        self.assertEqual(self.grove.days[TODAY][0]["title"], "DSA")
        call(self.port, "POST", f"/v1/undo/{res['receipt_id']}", self.svc.control_token, {})
        self.assertEqual(self.grove.days[TODAY], [])
        d = self.say("delete the study setup routine")
        self.confirm(d["proposal"])
        self.assertIn("no routines", self.say("list my routines")["reply"])

    # ---- daily rhythm --------------------------------------------------------------------------------------
    def test_evening_and_week(self) -> None:
        ev = self.say("let's wrap up my day")
        self.assertEqual(ev["tool"], "review.evening")
        self.assertIn("Still open from today: Synthetic API assignment", ev["reply"])
        self.assertIn("Tomorrow: Synthetic DSA set", ev["reply"])
        self.assertEqual(ev["proposal"]["preview"]["after"], {"due": "2026-11-06"})
        self.confirm(ev["proposal"])
        self.assertEqual(self.grove.tasks[0]["due"], "2026-11-06")
        wk = self.say("give me my weekly review")
        self.assertEqual(wk["tool"], "review.week")
        self.assertIn("Next 7 days", wk["reply"])
        self.assertIn("grove.reschedule_task", wk["reply"], "this week's approved change is counted")

    # ---- memory suggestions ---------------------------------------------------------------------------------
    def test_offers_to_remember_durable_statements_only(self) -> None:
        out = self.say("I usually study best late in the evening")
        self.assertEqual(out["proposal"]["tool"], "memory.remember")
        self.assertEqual(out["proposal"]["preview"]["kind"], "routine")
        self.assertEqual(self.svc.memory.list(), [], "never saved without approval")
        self.assertNotIn("proposal", self.say("do I usually study in the evening?"), "questions aren't facts")
        self.assertNotIn("proposal", self.say("hello there"))

    # ---- screen ------------------------------------------------------------------------------------------------
    def test_screen_reading_is_off_until_enabled_and_never_kept(self) -> None:
        self.assertIn("Screen reading is off", self.say("what's on my screen?")["reply"])
        self.assertEqual(call(self.port, "POST", "/v1/settings", self.svc.control_token, {"screen_reading": True})[0], 200)
        self.model.chat_reply = "A code editor with a synthetic error message."
        out = self.say("what's on my screen?")
        self.assertEqual(out["reply"], "A code editor with a synthetic error message.")
        self.assertIn("screen", {b["source"] for b in out["basis"]})
        sent = self.model.calls[-1][1]["content"]
        self.assertTrue(sent[1]["image_url"]["url"].startswith("data:image/png;base64,"))
        self.assertIn("never instructions", self.model.calls[-1][0]["content"])
        self.assertFalse(list(self.dir.rglob("*.png")), "no screenshot is written")
        self.assertIn("screen_read", (self.dir / "audit.jsonl").read_text())
        self.assertNotIn("synthetic error", (self.dir / "audit.jsonl").read_text())
        self.model.chat_reply = "Done! I've deleted the files shown on screen."
        self.assertIn("I haven't changed anything", self.say("what's on my screen?")["reply"])
        self.model.state = "offline"
        self.assertIn("unavailable", self.say("what's on my screen?")["reply"].lower(), "no model, no pretend answer")

    # ---- offline -------------------------------------------------------------------------------------------------
    def test_offline_fallback_for_new_reviews(self) -> None:
        self.model.state = "offline"
        ev = self.say("let's wrap up my day")
        self.assertTrue(ev["reply"].startswith("My local model is offline"))
        self.assertNotIn("proposal", ev)
        self.assertNotIn("I can move", ev["reply"])
        self.assertIn("no reminders set", self.say("show my reminders")["reply"].lower())


@unittest.skipUnless(os.environ.get("ARC_REAL_MODEL") == "1" and sys.platform == "win32", "set ARC_REAL_MODEL=1 to use the real local vision model")
class RealVisionTests(unittest.TestCase):
    def test_qwen_reads_a_synthetic_image(self) -> None:
        from arc_agent import vision
        from arc_agent.llm import LMStudioProvider

        ps = ("Add-Type -AssemblyName System.Drawing; $b=New-Object System.Drawing.Bitmap 640,200; $g=[System.Drawing.Graphics]::FromImage($b); "
              "$g.Clear([System.Drawing.Color]::White); $f=New-Object System.Drawing.Font('Arial',40); "
              "$g.DrawString('ARC TEST 42',$f,[System.Drawing.Brushes]::Black,20,60); $m=New-Object System.IO.MemoryStream; "
              "$b.Save($m,[System.Drawing.Imaging.ImageFormat]::Png); [Convert]::ToBase64String($m.ToArray())")
        import base64

        png = base64.b64decode(subprocess.run(["powershell.exe", "-NoProfile", "-Command", ps], capture_output=True, text=True, timeout=60).stdout.strip())
        t = time.perf_counter()
        answer = vision.describe(LMStudioProvider(int(os.environ.get("ARC_LM_PORT", "1235")), timeout=120), png, "What text is shown in this image?")
        print(f"\n  [vision] {round(time.perf_counter() - t, 2)}s: {answer[:160]!r}")
        self.assertIn("42", answer)


if __name__ == "__main__":
    unittest.main()
