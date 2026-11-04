"""Stage P2: the full Grove connector v1 in Python against a fake Grove that
applies Grove's rules (scopes, revision, expected state, safe Undo). Mirrors
the Node checks in scripts/check-arc-grove-connector.mjs."""

from __future__ import annotations

import tempfile
import unittest
import uuid
from pathlib import Path

from arc_agent.agent import Agent, clock, parse_time
from arc_agent.approvals import ApprovalQueue
from arc_agent.config import Settings
from arc_agent.connectors import ConnectorRegistry
from arc_agent.connectors.grove import GroveConnector
from arc_agent.memory import MemoryStore
from arc_agent.service import ArcService
from arc_agent.sessions import SessionStore

from .fakes import SYNTHETIC_TASKS, TOKEN, FakeGrove, ScriptedModel, fixture_router, free_port
from .test_service import call


class FullGroveTests(unittest.TestCase):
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
        self.agent = Agent(ScriptedModel(fixture_router), self.memory, self.connectors, self.approvals, SessionStore())
        self.today = self.agent._today()

    def say(self, text: str) -> dict:
        return self.agent.handle(text)

    def confirm(self, r: dict) -> dict:
        self.assertIn("proposal", r, r)
        return self.approvals.confirm(r["proposal"]["id"])

    def task(self, tid: str) -> dict | None:
        return next((t for t in self.grove.tasks if t["id"] == tid), None)

    def blocks(self) -> list[dict]:
        return self.grove.days.get(self.today, [])

    def test_time_helpers(self) -> None:
        self.assertEqual((parse_time("18:00"), parse_time("6pm"), parse_time("24:00")), (1080, None, None))
        self.assertEqual(clock(1230), "20:30")

    def test_reschedule_confirm_undo(self) -> None:
        r = self.say("move my portfolio research task to 2026-11-12")
        self.assertEqual(self.task("t-portfolio")["due"], "2026-11-07", "proposal changes nothing")
        r = self.confirm(r)
        self.assertIn("now due 2026-11-12", r["reply"])
        self.assertEqual(self.task("t-portfolio")["due"], "2026-11-12")
        self.assertIn("Undone", self.agent.undo(r["receipt_id"])["reply"])
        self.assertEqual(self.task("t-portfolio")["due"], "2026-11-07")
        self.assertTrue(self.agent.undo(r["receipt_id"])["failed"], "a receipt undoes once")

    def test_reject_and_priority(self) -> None:
        r = self.say("set my portfolio research task priority to high")
        self.approvals.reject(r["proposal"]["id"])
        self.assertEqual(self.task("t-portfolio")["priority"], "low")
        self.confirm(self.say("set my portfolio research task priority to high"))
        self.assertEqual(self.task("t-portfolio")["priority"], "high")
        self.assertIn("already high", self.say("set my portfolio research task priority to high")["reply"])

    def test_create_then_undo(self) -> None:
        r = self.confirm(self.say("add a task called Synthetic DSA graph practice due 2026-11-12"))
        created = next(t for t in self.grove.tasks if t["title"] == "Synthetic DSA graph practice")
        self.assertEqual((created["due"], created["priority"], created["done"]), ("2026-11-12", "medium", False))
        self.agent.undo(r["receipt_id"])
        self.assertFalse(any(t["title"] == "Synthetic DSA graph practice" for t in self.grove.tasks))

    def test_complete_then_undo(self) -> None:
        r = self.confirm(self.say("mark my java assignment complete"))
        self.assertTrue(self.task("t-java")["done"])
        self.agent.undo(r["receipt_id"])
        self.assertFalse(self.task("t-java")["done"])

    def test_clock_schedule_move_overlap_remove_undo(self) -> None:
        self.confirm(self.say("schedule my portfolio research task at 6 PM"))
        b = [x for x in self.blocks() if x.get("taskId") == "t-portfolio"]
        self.assertEqual((len(b), b[0]["s"], b[0]["e"]), (1, 18, 19))
        self.assertIn("18:00–19:00 Synthetic portfolio research", self.say("/schedule")["reply"])
        r = self.say("schedule my portfolio research task at 20:00 for 30 minutes")
        self.assertIn("Move", r["reply"])
        self.confirm(r)
        b = [x for x in self.blocks() if x.get("taskId") == "t-portfolio"]
        self.assertEqual((len(b), b[0]["s"], b[0]["e"]), (1, 20, 20.5), "moved, not duplicated")
        clash = self.say("schedule my java assignment at 20:15")
        self.assertNotIn("proposal", clash)
        self.assertIn("overlaps", clash["reply"])
        removed = self.confirm(self.say("remove portfolio research from my clock"))
        self.assertFalse(any(x.get("taskId") == "t-portfolio" for x in self.blocks()))
        self.agent.undo(removed["receipt_id"])
        self.assertTrue(any(x.get("taskId") == "t-portfolio" for x in self.blocks()))
        self.assertIn("What time", self.agent._grove_block("java", "", "", "6pm", "")["reply"])

    def test_stale_block_proposal_refused(self) -> None:
        self.confirm(self.say("schedule my portfolio research task at 6 PM"))
        move = self.say("schedule my portfolio research task at 20:00")
        remove = self.say("remove portfolio research from my clock")
        self.blocks()[0]["e"] = 18.5  # edited in Grove after both proposals
        for r in (move, remove):
            out = self.confirm(r)
            self.assertTrue(out["failed"], out)
            self.assertIn("changed", out["reply"])
        self.assertEqual((self.blocks()[0]["s"], self.blocks()[0]["e"]), (18, 18.5), "Grove's edit kept")

    def test_focus(self) -> None:
        self.assertIn("25 focus minutes across 1 session", self.say("how much focus did I record this week?")["reply"])

    def test_stale_proposal_and_unsafe_undo(self) -> None:
        r = self.say("move my portfolio research task to 2026-11-12")
        self.task("t-portfolio")["title"] = "Synthetic portfolio research (edited in Grove)"
        out = self.confirm(r)
        self.assertTrue(out["failed"])
        self.assertIn("changed", out["reply"])
        r = self.confirm(self.say("move my portfolio research to 2026-11-12"))
        self.task("t-portfolio")["priority"] = "medium"
        u = self.agent.undo(r["receipt_id"])
        self.assertTrue(u["failed"])
        self.assertRegex(u["reply"], "not safe|changed")
        self.assertEqual(self.task("t-portfolio")["priority"], "medium", "newer Grove edits kept")

    def test_permissions(self) -> None:
        self.grove.scopes.discard("tasks:delete")
        r = self.confirm(self.say("delete my java assignment"))
        self.assertTrue(r["failed"])
        self.assertIn("tasks:delete", r["reply"])
        self.assertIsNotNone(self.task("t-java"))
        self.grove.scopes.add("tasks:delete")
        r = self.confirm(self.say("delete my java assignment"))
        self.assertIsNone(self.task("t-java"))
        self.agent.undo(r["receipt_id"])
        self.assertIsNotNone(self.task("t-java"), "Undo restores the deleted task")
        self.grove.scopes = {"tasks:read"}
        r = self.confirm(self.say("set my java assignment priority to low"))
        self.assertIn("tasks:write", r["reply"])
        self.assertIn("schedule:read", self.say("/schedule")["reply"])
        self.assertIn("focus:read", self.say("/focus")["reply"])

    def test_grove_down_and_disconnected(self) -> None:
        r = self.say("mark my java assignment complete")
        self.grove.down = True
        self.assertTrue(self.confirm(r)["failed"])
        self.assertIn("unavailable", self.say("/schedule")["reply"])
        self.connectors.disconnect("grove")
        self.assertIn("not connected", self.say("/focus")["reply"])
        self.assertIn("Echo: ok", self.say("echo ok")["reply"])


class ServiceUndoTests(unittest.TestCase):
    def test_undo_over_http(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        grove = FakeGrove(SYNTHETIC_TASKS)
        self.addCleanup(grove.close)
        port = free_port()
        svc = ArcService(Settings(data_dir=Path(tmp.name), port=port), model=ScriptedModel(fixture_router), protect_secrets=False)
        svc.start()
        self.addCleanup(svc.stop)
        svc.connect_grove(grove.origin, TOKEN)
        t = svc.control_token
        r = call(port, "POST", "/v1/message", t, {"text": "mark my java assignment complete"})[1]
        done = call(port, "POST", f"/v1/proposals/{r['proposal']['id']}/confirm", t, {})[1]
        self.assertTrue(grove.tasks[0]["done"])
        self.assertIn("Undone", call(port, "POST", f"/v1/undo/{done['receipt_id']}", t, {})[1]["reply"])
        self.assertFalse(grove.tasks[0]["done"])
        self.assertIn("no undoable", call(port, "POST", "/v1/undo/not-a-receipt", t, {})[1]["reply"])


if __name__ == "__main__":
    unittest.main()
