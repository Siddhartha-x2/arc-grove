"""Real-hardware checks against the already-loaded Qwen3.5 9B in LM Studio
(127.0.0.1:1235). Opt-in with ARC_REAL_MODEL=1; never loads or downloads a
model. Results are reported separately from the fixture suite."""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import time
import unittest
import uuid
from pathlib import Path

from arc_agent.agent import Agent
from arc_agent.approvals import ApprovalQueue
from arc_agent.connectors import ConnectorRegistry
from arc_agent.connectors.desktop import DesktopConnector
from arc_agent.connectors.files import FilesConnector
from arc_agent.connectors.github import GithubConnector
from arc_agent.connectors.google_calendar import CalendarConnector
from arc_agent.connectors.grove import GroveConnector
from arc_agent.secrets import SecretStore
from arc_agent.llm import LMStudioProvider, ModelError
from arc_agent.memory import MemoryStore
from arc_agent.sessions import SessionStore

from .fakes import SYNTHETIC_TASKS, TOKEN, FakeGrove

REAL = os.environ.get("ARC_REAL_MODEL") == "1"


@unittest.skipUnless(REAL, "set ARC_REAL_MODEL=1 to use the real local Qwen")
class RealQwenTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.model = LMStudioProvider(int(os.environ.get("ARC_LM_PORT", "1235")), os.environ.get("ARC_LM_API_KEY", ""), timeout=90)
        st = cls.model.status()
        if st.state != "ready":
            raise unittest.SkipTest(f"Qwen3.5 9B is {st.state} in LM Studio")
        cls.timings: dict[str, float] = {}

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.memory = MemoryStore(self.dir / "m.sqlite3", str(uuid.uuid4()))
        self.addCleanup(self.memory.close)
        self.grove = FakeGrove(SYNTHETIC_TASKS)
        self.addCleanup(self.grove.close)
        self.connectors = ConnectorRegistry()
        self.connectors.connect(GroveConnector(self.grove.origin, TOKEN))
        self.approvals = ApprovalQueue(self.dir)
        self._p4_connectors()
        from arc_agent.preferences import PreferenceStore

        prefs = PreferenceStore(self.dir)  # the real service always passes its settings store
        self.agent = Agent(self.model, self.memory, self.connectors, self.approvals, SessionStore(), prefs=prefs.get, set_prefs=prefs.set)

    def _p4_connectors(self) -> None:
        # Stage P4 connectors with fakes: nothing launches, no network, temp files only.
        repo = Path(__file__).resolve().parents[1]  # arc/python (ignored work/ folder)
        (repo / "work").mkdir(exist_ok=True)
        shared = Path(tempfile.mkdtemp(prefix="arc-py-qwen-", dir=repo / "work"))
        self.addCleanup(shutil.rmtree, shared, True)
        (shared / "project-plan.md").write_text("# Synthetic portfolio plan\n- Finish the API by Friday\n- Write the README\n")
        files = FilesConnector(self.dir)
        files.allow(str(shared))
        self.launched: list[str] = []
        notepad = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "notepad.exe")
        desktop = DesktopConnector(self.dir, launch=self.launched.append, known=[{"id": "notepad", "name": "Notepad", "aliases": ["notepad"], "paths": [notepad]}])
        commits = json.dumps([{"sha": "abcdef1", "commit": {"message": "Synthetic commit", "author": {"date": "2026-11-04T10:00:00Z"}}}]).encode()
        github = GithubConnector(self.dir, SecretStore(self.dir, protect=False), lambda m, u, h, b, t: (200, {}, commits if u.split("?")[0].endswith("/commits") else b"[]"))
        github.add("synthetic/demo")
        calendar = CalendarConnector(reader=lambda d, z: [{"id": "e1", "title": "Synthetic seminar", "start": f"{d}T10:30:00+05:30", "end": f"{d}T11:30:00+05:30", "all_day": False, "busy": True}])
        for c in (files, desktop, github, calendar):
            self.connectors.connect(c)

    def timed(self, name: str, text: str) -> dict:
        t = time.perf_counter()
        r = self.agent.handle(text)
        self.timings[name] = round(time.perf_counter() - t, 2)
        print(f"\n  [{name}] {self.timings[name]}s tool={r.get('tool')} reply={r.get('reply', '')[:120]!r}")
        return r

    def test_plain_reply(self) -> None:
        r = self.timed("chat", "Say hello in one short sentence.")
        self.assertEqual(r.get("tool"), "chat")
        self.assertTrue(r["reply"])

    def test_structured_routing_echo(self) -> None:
        r = self.timed("echo", "Use the echo test tool to repeat: synthetic ping 42")
        self.assertEqual(r.get("tool"), "system.echo")
        self.assertIn("42", r["reply"])

    def test_reads_grove_tasks(self) -> None:
        r = self.timed("grove.list", "What tasks do I have in Grove?")
        self.assertEqual(r.get("tool"), "grove.list_tasks")
        self.assertIn("Synthetic Java assignment", r["reply"])

    def test_proposes_reschedule_needing_confirmation(self) -> None:
        r = self.timed("grove.reschedule", "Move my Java assignment to tomorrow")
        self.assertEqual(r.get("tool"), "grove.reschedule_task")
        self.assertIn("proposal", r, r)
        self.assertEqual(self.grove.tasks[0]["due"], "2026-11-04", "nothing changes before confirm")
        out = self.approvals.confirm(r["proposal"]["id"])
        self.assertNotIn("failed", out, out)
        self.assertEqual(self.grove.tasks[0]["due"], r["proposal"]["preview"]["after"]["due"])

    def test_remember_needs_confirmation(self) -> None:
        r = self.timed("memory.remember", "Remember that my synthetic demo is on Friday")
        self.assertEqual(r.get("tool"), "memory.remember")
        self.assertEqual(self.memory.list(), [])
        self.approvals.confirm(r["proposal"]["id"])
        self.assertEqual(len(self.memory.list()), 1)

    def test_briefing_routes_and_picks_from_candidates(self) -> None:
        r = self.timed("briefing.today", "What's my plan today?")
        self.assertEqual(r.get("tool"), "briefing.today")
        self.assertIn("Next: Synthetic", r["reply"])
        self.assertEqual(self.grove.days, {}, "briefing writes nothing before confirm")

    @unittest.skipUnless(sys.platform == "win32", "Windows app paths")
    def test_open_app_needs_confirmation(self) -> None:
        r = self.timed("desktop.open_app", "Open Notepad")
        self.assertEqual(r.get("tool"), "desktop.open_app")
        self.assertIn("proposal", r)
        self.assertEqual(self.launched, [], "nothing launches before confirm")

    def test_files_find_and_summarize(self) -> None:
        r = self.timed("files.find", "Find my project plan file")
        self.assertEqual(r.get("tool"), "files.find")
        self.assertIn("project-plan.md", r["reply"])
        r = self.timed("files.summarize", "Summarize my project plan")
        self.assertEqual(r.get("tool"), "files.summarize")
        self.assertIn("project-plan.md", r["reply"])

    def test_github_and_calendar(self) -> None:
        r = self.timed("github.recent_activity", "What did I commit on GitHub this week?")
        self.assertEqual(r.get("tool"), "github.recent_activity")
        self.assertIn("synthetic/demo: 1 commit", r["reply"])
        r = self.timed("calendar.list_events", "What's on my Google Calendar today?")
        self.assertEqual(r.get("tool"), "calendar.list_events")
        self.assertIn("Synthetic seminar", r["reply"])

    # ---- P8: real Qwen routes the personal-intelligence requests ------------------------------------
    def test_p8_plan_and_follow_up(self) -> None:
        r = self.timed("plan.next", "ARC, what should I work on today?")
        self.assertEqual(r.get("tool"), "plan.next", r.get("reply"))
        self.assertTrue(r["data"]["steps"], r)
        hour = self.agent.handle("What if I only have one hour?", r["session_id"])
        self.assertEqual(hour.get("tool"), "plan.next")
        self.assertEqual(hour["data"]["budget"], 60)
        r = self.timed("plan.next (multi-step)", "Check my Grove tasks and suggest the best way to finish the important ones")
        self.assertEqual(r.get("tool"), "plan.next", r.get("reply"))

    def test_p8_goal_plan_is_a_labeled_suggestion(self) -> None:
        r = self.timed("plan.goal", "I want to improve my backend development skills")
        self.assertEqual(r.get("tool"), "plan.goal", r.get("reply"))
        self.assertIn("my suggestion, not saved", r["reply"])
        self.assertTrue(r["data"]["milestones"], r)
        self.assertEqual(self.memory.list(), [], "nothing saved without approval")

    def test_p8_reviews_and_corrections(self) -> None:
        r = self.timed("review.behind", "What am I falling behind on?")
        self.assertEqual(r.get("tool"), "review.behind", r.get("reply"))
        r = self.timed("review.projects", "Summarize my active projects")
        self.assertEqual(r.get("tool"), "review.projects", r.get("reply"))
        self.memory.add("commitment", "My synthetic demo is on Friday")
        r = self.timed("memory.correct", "Actually, my synthetic demo is on Monday, not Friday")
        self.assertEqual(r.get("tool"), "memory.correct", r.get("reply"))
        self.assertEqual(r["proposal"]["preview"]["before"], "My synthetic demo is on Friday")

    # ---- personal-assistant features ------------------------------------------------------------------
    def test_assistant_features_route(self) -> None:
        r = self.timed("reminder.create", "Remind me to stretch in 20 minutes")
        self.assertEqual(r.get("tool"), "reminder.create", r.get("reply"))
        self.assertIn("stretch", r["proposal"]["preview"]["text"].lower())
        r = self.timed("watch.create", "Tell me whenever one of my tasks becomes overdue")
        self.assertEqual(r.get("tool"), "watch.create", r.get("reply"))
        self.assertEqual(r["proposal"]["preview"]["watch"], "overdue")
        r = self.timed("routine.create", "Create a routine called study setup: open Notepad, block 45 minutes for DSA")
        self.assertEqual(r.get("tool"), "routine.create", r.get("reply"))
        r = self.timed("review.evening", "Let's wrap up my day")
        self.assertEqual(r.get("tool"), "review.evening", r.get("reply"))
        r = self.timed("review.week", "How did my week go and what's coming up?")
        self.assertEqual(r.get("tool"), "review.week", r.get("reply"))
        r = self.timed("screen.describe", "What's on my screen right now?")
        self.assertEqual(r.get("tool"), "screen.describe", r.get("reply"))
        self.assertIn("Screen reading is off", r["reply"], "off by default: nothing was captured")
        r = self.timed("chat + memory offer", "I usually study best late in the evening")
        self.assertEqual(r.get("proposal", {}).get("tool"), "memory.remember", r)

    def test_daily_tools_route(self) -> None:
        r = self.timed("util.answer (percent)", "What's 18% of 3500?")
        self.assertEqual(r.get("tool"), "util.answer", r.get("reply"))
        self.assertIn("630", r["reply"])
        r = self.timed("util.answer (world time)", "What time is it in Tokyo right now?")
        self.assertEqual(r.get("tool"), "util.answer", r.get("reply"))
        self.assertIn("Asia/Tokyo", r["reply"])
        r = self.timed("media.control", "Pause the music")
        self.assertEqual(r.get("tool"), "media.control", r.get("reply"))
        self.assertEqual(r["proposal"]["preview"]["media"], "play_pause")
        r = self.timed("focus.start", "Start a 30 minute focus session on DSA")
        self.assertEqual(r.get("tool"), "focus.start", r.get("reply"))
        self.assertEqual(r["proposal"]["preview"]["minutes"], 30)
        r = self.timed("rhythm.set", "Send me my briefing every morning at 8 am")
        self.assertEqual(r.get("tool"), "rhythm.set", r.get("reply"))
        self.assertEqual(r["proposal"]["preview"].get("briefing_time"), "08:00")

    def test_timeout_is_reported(self) -> None:
        tiny = LMStudioProvider(int(os.environ.get("ARC_LM_PORT", "1235")), os.environ.get("ARC_LM_API_KEY", ""), timeout=0.01)
        with self.assertRaises(ModelError) as e:
            tiny.complete([{"role": "user", "content": "Write a long essay."}], max_tokens=200)
        self.assertEqual(e.exception.code, "timeout")


if __name__ == "__main__":
    unittest.main()
