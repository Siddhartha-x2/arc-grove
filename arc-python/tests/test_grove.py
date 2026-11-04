"""Grove connector and agent flows against a fake Grove connector API:
read tasks, propose a confirmed update, conflicts, revoked keys, Grove down,
and ARC without Grove at all."""

from __future__ import annotations

import tempfile
import unittest
import uuid
from pathlib import Path

from arc_agent.agent import Agent
from arc_agent.approvals import ApprovalQueue
from arc_agent.connectors import ConnectorError, ConnectorRegistry
from arc_agent.connectors.grove import GroveConnector, valid_grove_url
from arc_agent.memory import MemoryStore
from arc_agent.sessions import SessionStore

from .fakes import SYNTHETIC_TASKS, TOKEN, FakeGrove, ScriptedModel, free_port


def router(text: str) -> dict[str, str]:
    t = text.lower()
    if "tasks" in t:
        return {"tool": "grove.list_tasks"}
    if t.startswith("move"):
        return {"tool": "grove.reschedule_task", "task_query": text, "due": "2026-11-05"}
    if t.startswith("remember"):
        return {"tool": "memory.remember", "text": text[9:], "kind": "goal"}
    if t.startswith("echo"):
        return {"tool": "system.echo", "text": text[5:]}
    if t.startswith("bad"):
        return {"tool": "system.echo", "text": "x" * 500}
    if t.startswith("unknown"):
        return {"tool": "grove.delete_everything"}
    return {"tool": "chat"}


class GroveConnectorTests(unittest.TestCase):
    def setUp(self) -> None:
        self.grove = FakeGrove(SYNTHETIC_TASKS)
        self.addCleanup(self.grove.close)
        self.conn = GroveConnector(self.grove.origin + "/", TOKEN)

    def test_url_and_key_validation(self) -> None:
        self.assertTrue(valid_grove_url("https://grove.example"))
        self.assertTrue(valid_grove_url("http://localhost:3000/"))
        for bad in ("http://grove.example", "https://u:p@grove.example", "https://grove.example/api", "ftp://localhost"):
            self.assertFalse(valid_grove_url(bad), bad)
        with self.assertRaises(ValueError):
            GroveConnector(self.grove.origin, "not-a-grove-key")

    def test_read_and_typed_update_and_undo(self) -> None:
        tl = self.conn.list_tasks()
        self.assertEqual((tl.revision, len(tl.tasks)), (1, 3))
        java = tl.tasks[0]
        op = self.conn.update_task(java, {"due": "2026-11-05"})
        self.assertEqual(self.grove.tasks[0]["due"], "2026-11-05")
        self.conn.undo(op)
        self.assertEqual(self.grove.tasks[0]["due"], "2026-11-04")
        with self.assertRaises(ConnectorError) as e:
            self.conn.update_task(java, {"subject": "x"})
        self.assertEqual(e.exception.code, "invalid")

    def test_stale_proposal_is_refused(self) -> None:
        java = self.conn.list_tasks().tasks[0]
        self.grove.tasks[0]["title"] = "Edited in Grove meanwhile"
        with self.assertRaises(ConnectorError) as e:
            self.conn.update_task(java, {"due": "2026-11-05"})
        self.assertEqual(e.exception.code, "conflict")
        self.assertEqual(self.grove.tasks[0]["due"], "2026-11-04")

    def test_revoked_key_and_grove_down(self) -> None:
        self.grove.token = "gv1.replaced"
        self.assertEqual(self.conn.status()["state"], "unauthorized")
        self.grove.down = True
        self.assertEqual(self.conn.status()["state"], "unavailable")
        gone = GroveConnector(f"http://127.0.0.1:{free_port()}", TOKEN, timeout=2)
        self.assertEqual(gone.status()["state"], "unavailable")


class AgentTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.memory = MemoryStore(self.dir / "m.sqlite3", str(uuid.uuid4()))
        self.addCleanup(self.memory.close)
        self.connectors = ConnectorRegistry()
        self.approvals = ApprovalQueue(self.dir)
        self.model = ScriptedModel(router)
        self.agent = Agent(self.model, self.memory, self.connectors, self.approvals, SessionStore())

    def connect(self) -> FakeGrove:
        grove = FakeGrove(SYNTHETIC_TASKS)
        self.addCleanup(grove.close)
        self.connectors.connect(GroveConnector(grove.origin, TOKEN))
        return grove

    def test_without_grove_everything_else_works(self) -> None:
        self.assertIn("Echo: hello", self.agent.handle("echo hello")["reply"])
        self.assertIn("not connected", self.agent.handle("what are my tasks?")["reply"])
        self.assertIn("grove: not-connected", self.agent.handle("/status")["reply"])
        self.assertEqual(self.agent.handle("how are you")["reply"], "Hello from the scripted model.")

    def test_read_tasks_and_confirmed_reschedule(self) -> None:
        grove = self.connect()
        r = self.agent.handle("what are my tasks?")
        self.assertIn("2 unfinished", r["reply"])
        self.assertNotIn("finished essay", r["reply"])
        r = self.agent.handle("move my java assignment to tomorrow")
        self.assertIn("Nothing has changed yet", r["reply"])
        self.assertEqual(grove.tasks[0]["due"], "2026-11-04", "nothing changes before confirm")
        self.assertEqual(r["proposal"]["preview"]["after"], {"due": "2026-11-05"})
        done = self.approvals.confirm(r["proposal"]["id"])
        self.assertIn("now due 2026-11-05", done["reply"])
        self.assertEqual(grove.tasks[0]["due"], "2026-11-05")
        self.assertTrue(self.approvals.confirm(r["proposal"]["id"])["failed"], "single use")

    def test_reject_changes_nothing(self) -> None:
        grove = self.connect()
        r = self.agent.handle("move my java assignment to tomorrow")
        self.approvals.reject(r["proposal"]["id"])
        self.assertEqual(grove.tasks[0]["due"], "2026-11-04")

    def test_grove_goes_down_between_propose_and_confirm(self) -> None:
        grove = self.connect()
        r = self.agent.handle("move my java assignment to tomorrow")
        grove.down = True
        out = self.approvals.confirm(r["proposal"]["id"])
        self.assertTrue(out["failed"])
        self.assertIn("unavailable", out["reply"])
        self.assertIn("unavailable", self.agent.handle("what are my tasks?")["reply"])
        self.assertIn("Echo: still here", self.agent.handle("echo still here")["reply"])

    def test_ambiguous_and_missing_tasks(self) -> None:
        self.connect()
        self.assertIn("couldn't find", self.agent.handle("move the chemistry lab")["reply"])
        self.assertIn("More than one", self.agent.handle("move synthetic")["reply"])

    def test_malformed_and_unknown_tool_calls(self) -> None:
        r = self.agent.handle("bad call")
        self.assertIn("couldn't run that safely", r["reply"])
        r = self.agent.handle("unknown tool")
        self.assertIn("couldn't run that safely", r["reply"])
        self.assertEqual(self.approvals.pending(), [])

    def test_memory_needs_confirmation_and_model_down(self) -> None:
        r = self.agent.handle("remember finish the synthetic portfolio")
        self.assertEqual(self.memory.list(), [])
        self.approvals.confirm(r["proposal"]["id"])
        self.assertEqual([m.text for m in self.memory.list()], ["finish the synthetic portfolio"])
        self.model.state = "offline"
        self.assertIn("model is unavailable", self.agent.handle("anything")["reply"])
        self.assertIn("synthetic portfolio", self.agent.handle("/memory")["reply"])


if __name__ == "__main__":
    unittest.main()
