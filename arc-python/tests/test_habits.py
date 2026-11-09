"""Habits: names, frequency and day come from the user's words; every change is confirmed and undoable; streaks
count correctly for daily and weekly habits; the briefing lists only what's still open today."""

from __future__ import annotations

import json
import re
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from arc_agent import habits
from arc_agent.config import Settings
from arc_agent.pc_health import Snapshot
from arc_agent.service import VOICE_CONFIRMABLE, ArcService

from .fakes import ScriptedModel, fixture_router, free_port

NOW = datetime(2026, 11, 11, 9, 0, tzinfo=ZoneInfo("Asia/Kolkata")).timestamp()  # Wednesday


def router(text: str) -> dict:
    t = text.lower()
    if re.search(r"\b(track|start|new|add)\b.*\bhabit|\bhabit of\b|times a week", t):
        return {"tool": "habit.create", "text": text, "title": "IGNORED MODEL TITLE"}
    if re.search(r"\b(stop tracking|delete)\b", t):
        return {"tool": "habit.delete", "text": text}
    if re.search(r"\b(streak|habits)\b", t):
        return {"tool": "habit.status", "text": text}
    if re.search(r"^(i |did |meditated|worked)", t):
        return {"tool": "habit.done", "text": text}
    return fixture_router(text)


class ParsingTests(unittest.TestCase):
    def test_names_and_frequency(self) -> None:
        cases = {"track a habit of reading every day": ("reading", 7), "start a habit to go to the gym 4 times a week": ("go to the gym", 4),
                 "add meditation habit": ("meditation", 7), "track journaling twice a week": ("journaling", 2),
                 "new habit: practise DSA problems": ("practise DSA problems", 7), "track swimming weekly": ("swimming", 1)}
        for text, want in cases.items():
            self.assertEqual((habits.name_from(text), habits.per_week(text)), want, text)

    def test_matching_check_ins(self) -> None:
        self.assertTrue(habits.matches("I went to the gym", "go to the gym"))
        self.assertTrue(habits.matches("worked out this morning", "workout"))
        self.assertTrue(habits.matches("meditated for 10 minutes", "meditation"))
        self.assertTrue(habits.matches("read for 20 minutes", "reading"))
        self.assertFalse(habits.matches("had lunch", "go to the gym"))

    def test_streaks(self) -> None:
        daily = {"per_week": 7, "created": "2026-11-01"}
        self.assertEqual(habits.streak(daily, {"2026-11-09", "2026-11-10"}, "2026-11-11"), (2, "day"), "today not done yet still keeps the streak")
        self.assertEqual(habits.streak(daily, {"2026-11-09", "2026-11-10", "2026-11-11"}, "2026-11-11"), (3, "day"))
        self.assertEqual(habits.streak(daily, {"2026-11-08", "2026-11-10"}, "2026-11-11"), (1, "day"), "a gap breaks it")
        weekly = {"per_week": 2, "created": "2026-10-20"}
        done = {"2026-10-27", "2026-10-29", "2026-11-03", "2026-11-05", "2026-11-10"}  # two full weeks, one so far this week
        self.assertEqual(habits.streak(weekly, done, "2026-11-11"), (2, "week"))
        self.assertEqual(habits.streak(weekly, done | {"2026-11-11"}, "2026-11-11"), (3, "week"), "this week counts once met")


class HabitAgentTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        self.svc = ArcService(Settings(data_dir=self.data, port=free_port()), model=ScriptedModel(router), protect_secrets=False, now=lambda: NOW)
        self.addCleanup(self.svc.stop)
        self.agent = self.svc.agent
        self.agent.pc_reader = lambda *a, **k: Snapshot()

    def confirm(self, out: dict) -> dict:
        self.assertIn("proposal", out, out)
        return self.svc.approvals.confirm(out["proposal"]["id"])

    def test_create_check_off_undo(self) -> None:
        out = self.agent.handle("track a habit of going to the gym 4 times a week")
        self.assertEqual(out["proposal"]["summary"], "Track a habit: going to the gym, 4 times a week.")
        self.assertEqual(self.agent.habits.read()["habits"], [], "nothing before approval")
        self.confirm(out)
        self.assertIn("already track", self.agent.handle("track a habit of gym 3 times a week")["reply"])
        out = self.agent.handle("I went to the gym")
        self.assertEqual(out["tool"], "habit.done")
        self.assertIn("Check off going to the gym for today (2026-11-11).", out["proposal"]["summary"])
        r = self.confirm(out)
        self.assertIn("going to the gym: 1 of 4 this week", r["reply"])
        self.assertIn("already checked off for today", self.agent.handle("I went to the gym")["reply"])
        self.agent.undo(r["receipt_id"])
        self.assertEqual(self.agent.habits.read()["log"][self.agent.habits.read()["habits"][0]["id"]], [])
        self.confirm(self.agent.handle("I went to the gym yesterday"))
        h = self.agent.habits.read()
        self.assertEqual(h["log"][h["habits"][0]["id"]], ["2026-11-10"])

    def test_unknown_or_ambiguous_habit_asks(self) -> None:
        self.assertIn("not tracking any habits", self.agent.handle("I meditated")["reply"])
        self.confirm(self.agent.handle("track a habit of reading every day"))
        self.assertIn("already track", self.agent.handle("track a habit of morning reading twice a week")["reply"], "same habit, other words")
        self.confirm(self.agent.handle("track a habit of reading news twice a week"))
        r = self.agent.handle("I did my reading")
        self.assertIn("Which one", r["reply"])
        self.assertNotIn("proposal", r)
        r = self.agent.handle("I went swimming")
        self.assertIn("Which habit? You track: reading, reading news.", r["reply"])
        self.assertIn("What habit should I track", self.agent.handle("start a new habit")["reply"])

    def test_status_briefing_and_delete_with_history(self) -> None:
        self.confirm(self.agent.handle("track a habit of reading every day"))
        self.confirm(self.agent.handle("track a habit of gym 3 times a week"))
        reading = self.agent.habits.read()["habits"][0]["id"]
        for day in ("2026-11-09", "2026-11-10"):
            self.agent.habits.mark(reading, day)
        s = self.agent.handle("how are my habits")["reply"]
        self.assertEqual(s, "Habits: reading: not yet today, 2-day streak; gym: 0 of 3 this week. Still open today: reading, gym (0 of 3 this week).")
        self.assertIn("Habits for today: reading (2-day streak), gym (0 of 3 this week).", self.agent._briefing()["reply"])
        self.assertEqual(self.agent.handle("what's my reading streak")["reply"], "Habits: reading: not yet today, 2-day streak.")
        r = self.confirm(self.agent.handle("stop tracking reading"))
        self.assertEqual([h["name"] for h in self.agent.habits.read()["habits"]], ["gym"])
        self.agent.undo(r["receipt_id"])
        d = self.agent.habits.read()
        self.assertEqual(d["log"][reading], ["2026-11-09", "2026-11-10"], "undo brings the history back")

    def test_offline_voice_and_damaged_file(self) -> None:
        self.agent.habits.add("reading", 7, "2026-11-01")
        self.svc.agent.model.state = "offline"
        r = self.agent.handle("how are my habits?")
        self.assertEqual(r["tool"], "habit.status")
        self.assertIn("habit.done", VOICE_CONFIRMABLE)
        self.assertNotIn("habit.delete", VOICE_CONFIRMABLE)
        self.assertNotIn("habit.create", VOICE_CONFIRMABLE)
        (self.data / "habits.json").write_text(json.dumps({"habits": [{"id": "x", "name": "ok", "per_week": 7}, {"id": "y", "name": "bad", "per_week": 99}, 3],
                                                         "log": {"x": ["2026-11-10", "not a date", 5], "y": ["2026-11-10"]}}), "utf-8")
        d = self.agent.habits.read()
        self.assertEqual(([h["id"] for h in d["habits"]], d["log"]), (["x"], {"x": ["2026-11-10"]}))
        (self.data / "habits.json").write_text("{broken", "utf-8")
        self.assertEqual(self.agent.habits.read()["habits"], [])

    def test_spending_ignores_durations(self) -> None:
        from arc_agent import money

        self.assertIsNone(money.parse_amount("I spent 2 hours reading"))
        self.assertEqual(money.parse_amount("paid 300 for 3 people"), 300)


if __name__ == "__main__":
    unittest.main()
