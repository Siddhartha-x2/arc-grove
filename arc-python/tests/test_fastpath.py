"""Fast routes: unambiguous read-only requests skip the model's routing call; everything else (actions, anything
longer or less clear) still goes to the model. A fast route can never reach a tool that changes something."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from arc_agent import fastpath
from arc_agent.config import Settings
from arc_agent.service import ArcService

from .fakes import ScriptedModel, fixture_router, free_port


class RuleTests(unittest.TestCase):
    def test_fast_requests(self) -> None:
        cases = {
            "what time is it?": "util.answer", "Hey ARC, what's the time": "util.answer", "what's the date today": "util.answer",
            "what day is it": "util.answer", "what tasks do I have?": "grove.list_tasks", "show me my to-dos": "grove.list_tasks",
            "what's the weather like today?": "weather.today", "will it rain today": "weather.today", "any news today": "news.headlines",
            "how are my habits going": "habit.status", "what are my reminders": "reminder.list", "how's my laptop doing?": "pc.status",
            "how much did I spend this week?": "money.summary", "brief me": "briefing.today", "what's my plan for today?": "briefing.today",
            "thanks a lot": "chat", "hi arc": "chat", "how are you doing today?": "chat", "ARC, please what time is it": "util.answer",
        }
        for text, tool in cases.items():
            self.assertEqual(fastpath.route(text), tool, text)

    def test_everything_else_goes_to_the_model(self) -> None:
        for text in ("what time is my exam?", "remind me what time it is in an hour", "delete my tasks", "what tasks do I have and remind me at 6",
                     "show my tasks for Java", "is it time to go", "open the weather app", "what's the news about the election in detail",
                     "how much did I spend on food this week", "thanks, now delete the Java task", "hi, move my DBMS task to friday",
                     "what's the time in London", "time to study", "my tasks are too many, help me plan", "what did I spend yesterday on lunch",
                     "x" * 100):
            self.assertIsNone(fastpath.route(text), text)

    def test_util_only_when_it_really_computes(self) -> None:
        self.assertIsNone(fastpath.route("what time is it", computes=lambda _: False), "no exact answer: ask the model instead")

    def test_targets_are_read_only(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        svc = ArcService(Settings(data_dir=Path(tmp.name), port=free_port()), model=ScriptedModel(fixture_router), protect_secrets=False)
        self.addCleanup(svc.stop)
        for tool in fastpath.READ_ONLY:
            self.assertEqual(svc.agent.tools.get(tool).effect, "read", tool)


class AgentTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.routed: list[str] = []

        def router(text: str) -> dict:
            self.routed.append(text)
            return fixture_router(text)

        self.model = ScriptedModel(router)
        self.svc = ArcService(Settings(data_dir=Path(tmp.name), port=free_port()), model=self.model, protect_secrets=False)
        self.addCleanup(self.svc.stop)
        self.agent = self.svc.agent

    def test_fast_requests_skip_routing_and_actions_do_not(self) -> None:
        out = self.agent.handle("what time is it?")
        self.assertEqual(out["tool"], "util.answer")
        self.assertRegex(out["reply"], r"\d")
        self.assertEqual(self.routed, [], "no routing call")
        out = self.agent.handle("how are my habits?")
        self.assertEqual(out["tool"], "habit.status")
        self.assertEqual(self.routed, [])
        self.agent.handle("remind me at 18:00 to call mom")
        self.assertEqual(self.routed, ["remind me at 18:00 to call mom"], "actions still go through the model and approval")

    def test_fast_routes_are_audited(self) -> None:
        self.agent.handle("what tasks do I have?")
        self.assertIn('"fast_route"', self.svc.approvals.audit_file.read_text("utf-8"))


if __name__ == "__main__":
    unittest.main()
