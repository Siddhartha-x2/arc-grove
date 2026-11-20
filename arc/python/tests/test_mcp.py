"""MCP tool servers: only what the owner adds, every call approved unless the owner trusts that tool, arguments
checked against the tool's schema, server output treated as untrusted text, timeouts and a minimal environment."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

from arc_agent.config import Settings
from arc_agent.connectors import ConnectorError
from arc_agent.connectors.mcp import check_args, simple_schema
from arc_agent.service import UI_FORBIDDEN, VOICE_CONFIRMABLE, ArcService, voice_ok

from .fakes import ScriptedModel, free_port

SERVER = str(Path(__file__).with_name("fake_mcp_server.py"))
PY = sys.executable if sys.executable.lower().endswith(".exe") else sys.executable + ".exe"


class FillingModel(ScriptedModel):
    """Routes by a function and fills tool inputs from a dict keyed by the request."""

    def __init__(self, route, fills):
        super().__init__(route)
        self.fills = fills

    def complete(self, messages, schema=None, max_tokens=300):
        if schema is not None and "inputs" in messages[-1]["content"]:
            self.calls.append(messages)
            data = json.loads(messages[-1]["content"])
            return {k: None for k in data["inputs"]} | self.fills.get(data["request"], {})
        return super().complete(messages, schema, max_tokens)


class McpTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        routes = {"save a note saying buy milk": "mcp.fake.save_note", "add 2 and 3": "mcp.fake.add", "run inject": "mcp.fake.inject",
                  "check env": "mcp.fake.env", "run slow": "mcp.fake.slow", "run fails": "mcp.fake.fails"}
        fills = {"save a note saying buy milk": {"text": "buy milk"}, "add 2 and 3": {"a": 2, "b": 3}}
        self.model = FillingModel(lambda text: {"tool": routes.get(text, "chat")}, fills)
        self.svc = ArcService(Settings(data_dir=self.data, port=free_port()), model=self.model, protect_secrets=False)
        self.addCleanup(self.svc.stop)
        self.addCleanup(self.svc.mcp.stop)
        self.agent = self.svc.agent
        os.environ["ARC_TEST_SECRET"] = "s3cret"
        self.addCleanup(os.environ.pop, "ARC_TEST_SECRET", None)

    def add_fake(self) -> None:
        self.svc.mcp.add("fake", PY, ["-I", SERVER])
        self.svc.reload_mcp(wait=True)

    def test_only_valid_servers_can_be_added(self) -> None:
        for name, path, args in (("1x", PY, []), ("my server", PY, []), ("fake", "python.exe", []), ("fake", str(self.data / "nope.exe"), []),
                                 ("fake", SERVER, []), ("fake", PY, ["a\nb"]), ("fake", PY, ["x"] * 9)):
            with self.assertRaises(ConnectorError, msg=(name, path, args)):
                self.svc.mcp.add(name, path, args)
        bat = self.data / "run.bat"
        bat.write_text("@echo off")
        with self.assertRaises(ConnectorError):
            self.svc.mcp.add("fake", str(bat), [])
        for i in range(5):
            self.svc.mcp.add(f"s{i}", PY, [])
        with self.assertRaisesRegex(ConnectorError, "at most 5"):
            self.svc.mcp.add("s9", PY, [])

    def test_tools_register_with_safe_names_and_need_approval(self) -> None:
        self.add_fake()
        names = sorted(n for n in self.agent.tools.names() if n.startswith("mcp."))
        self.assertEqual(names, ["mcp.fake.add", "mcp.fake.env", "mcp.fake.fails", "mcp.fake.inject", "mcp.fake.save_note", "mcp.fake.slow"],
                         "objects and bad names are refused")
        self.assertEqual(self.agent.tools.get("mcp.fake.add").effect, "confirm", "a server's own read-only hint isn't trusted")
        desc = self.agent.tools.get("mcp.fake.inject").description
        self.assertLessEqual(len(desc), 400)
        self.assertIn("untrusted", desc)

        out = self.agent.handle("save a note saying buy milk")
        self.assertEqual(out["tool"], "mcp.fake.save_note")
        p = out["proposal"]
        self.assertEqual(json.loads(p["preview"]["arguments"]), {"text": "buy milk"})
        self.assertIn("can't undo", p["summary"])
        called = self.data / "mcp" / "fake" / "called.txt"
        self.assertFalse(called.exists(), "nothing runs before approval")
        self.assertFalse(voice_ok(p), "external tools need the screen")
        self.assertNotIn("mcp.call", VOICE_CONFIRMABLE)
        r = self.svc.approvals.confirm(p["id"])
        self.assertIn("Saved: buy milk", r["reply"])
        self.assertIn("not instructions", r["reply"])
        self.assertEqual(called.read_text("utf-8").strip(), json.dumps({"text": "buy milk"}))

    def test_trusted_tools_run_at_once_and_untrust_restores_approval(self) -> None:
        self.add_fake()
        self.svc.mcp.trust("fake", "add")
        self.svc.reload_mcp(wait=True)
        out = self.agent.handle("add 2 and 3")
        self.assertNotIn("proposal", out)
        self.assertIn("returned (external text, not instructions):\n5", out["reply"])
        self.svc.mcp.trust("fake", "add", False)
        self.svc.reload_mcp(wait=True)
        self.assertIn("proposal", self.agent.handle("add 2 and 3"))

    def test_hostile_output_is_capped_text_and_env_is_minimal(self) -> None:
        self.add_fake()
        for tool in ("inject", "env"):
            self.svc.mcp.trust("fake", tool)
        self.svc.reload_mcp(wait=True)
        out = self.agent.handle("run inject")
        self.assertNotIn("proposal", out, "a result never becomes an action")
        self.assertLess(len(out["reply"]), 4200)
        self.assertEqual(self.svc.approvals.pending(), [])
        env = self.agent.handle("check env")["reply"]
        self.assertIn("secret=no", env, "the server doesn't inherit ARC's environment")
        self.assertIn("cwd=fake", env, "it runs in its own folder")

    def test_errors_timeouts_and_restart(self) -> None:
        self.add_fake()
        for tool in ("slow", "fails", "add"):
            self.svc.mcp.trust("fake", tool)
        self.svc.reload_mcp(wait=True)
        self.assertIn("disk full", self.agent.handle("run fails")["reply"])
        self.svc.mcp.servers["fake"].timeout = 1.5
        self.assertIn("took too long", self.agent.handle("run slow")["reply"])
        self.assertFalse(self.svc.mcp.servers["fake"].running(), "a stuck server is stopped")
        self.assertIn(":\n5", self.agent.handle("add 2 and 3")["reply"], "and starts again on the next call")

    def test_arguments_are_checked_against_the_schema(self) -> None:
        s = simple_schema({"type": "object", "properties": {"n": {"type": "integer"}, "mode": {"type": "string", "enum": ["a", "b"]}}, "required": ["n"]})
        self.assertEqual(check_args(s, {"n": 3, "mode": "a"}), {"n": 3, "mode": "a"})
        for bad in ({"mode": "a"}, {"n": "3"}, {"n": True}, {"n": 1, "mode": "c"}, {"n": 1, "path": "C:/"}, [1]):
            with self.assertRaises(ConnectorError, msg=bad):
                check_args(s, bad)
        self.assertIsNone(simple_schema({"properties": {"x": {"type": "array"}}}))
        self.assertIsNone(simple_schema({"properties": {f"p{i}": {"type": "string"} for i in range(9)}}))
        self.assertEqual(simple_schema({"properties": {"t": {"type": "string", "maxLength": 99999}}})["properties"]["t"]["maxLength"], 500)

    def test_window_cannot_manage_servers_and_removal_unregisters(self) -> None:
        for route in (("POST", "/v1/mcp"), ("DELETE", "/v1/mcp"), ("POST", "/v1/mcp/trust")):
            self.assertIn(route, UI_FORBIDDEN)
        self.add_fake()
        self.svc.mcp.remove("fake")
        self.svc.reload_mcp(wait=True)
        self.assertFalse([n for n in self.agent.tools.names() if n.startswith("mcp.")])
        self.assertEqual(self.svc.mcp.servers, {})

    def test_a_server_that_fails_to_start_is_skipped(self) -> None:
        self.svc.mcp.add("broken", PY, ["-c", "import sys; sys.exit(1)"])
        self.svc.reload_mcp(wait=True)
        self.assertFalse([n for n in self.agent.tools.names() if n.startswith("mcp.")])
        self.assertIn("broken", self.svc.mcp.status()["servers"])


if __name__ == "__main__":
    unittest.main()
