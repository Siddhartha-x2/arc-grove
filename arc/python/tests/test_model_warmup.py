"""ARC gets Qwen ready itself after sign-in (opt-in), the way Grove's old startup did, and never does more."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

from arc_agent.assistant.app import AssistantConfig
from arc_agent.model_warmup import CONTEXT, MODEL, warm_model


class FakeStudio:
    def __init__(self, state: str) -> None:
        self.state, self.calls = state, []

    def status(self) -> str:
        return self.state

    def run(self, lms: str, args: list[str]) -> int:
        self.calls.append(args[:2])
        if args[:2] == ["server", "start"]:
            self.state = "unloaded"
        if args[0] == "load":
            self.state = "ready"
        return 0


class WarmupTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.lms = os.path.join(tmp.name, "lms.exe")
        Path(self.lms).write_bytes(b"")
        self.waits: list[float] = []

    def warm(self, studio: FakeStudio, lms: str | None = None) -> str:
        return warm_model(studio.status, lms or self.lms, run=studio.run, wait=self.waits.append)

    def test_already_ready_does_nothing(self) -> None:
        s = FakeStudio("ready")
        self.assertEqual(self.warm(s), "ready")
        self.assertEqual((s.calls, self.waits), ([], []))

    def test_starts_the_server_on_loopback_then_loads_qwen(self) -> None:
        s = FakeStudio("offline")
        calls: list[list[str]] = []
        s_run = s.run
        s.run = lambda lms, args: (calls.append(args), s_run(lms, args))[1]  # type: ignore[method-assign]
        self.assertEqual(self.warm(s), "ready")
        self.assertEqual(calls[0], ["server", "start", "--port", "1235", "--bind", "127.0.0.1"])
        self.assertEqual(calls[1], ["load", MODEL, "--identifier", MODEL, "--context-length", str(CONTEXT), "--yes"])
        self.assertEqual(self.waits[0], 15.0, "gives LM Studio a moment to start on its own first")

    def test_never_unloads_downloads_or_retries_forever(self) -> None:
        s = FakeStudio("error")
        self.assertEqual(self.warm(s), "error")
        self.assertEqual(s.calls, [])
        stuck = FakeStudio("offline")
        stuck.run = lambda lms, args: (stuck.calls.append(args[:2]), 0)[1]  # type: ignore[method-assign]
        self.assertEqual(self.warm(stuck), "offline")
        self.assertEqual(stuck.calls, [["server", "start"]], "one attempt per sign-in")

    def test_missing_lms_is_skipped_safely(self) -> None:
        s = FakeStudio("offline")
        self.assertEqual(self.warm(s, lms=r"C:\nowhere\lms.exe"), "skipped")
        self.assertEqual(self.warm(s, lms="lms.exe"), "skipped", "only an absolute path to lms.exe")
        self.assertEqual(s.calls, [])

    def test_off_by_default(self) -> None:
        self.assertFalse(AssistantConfig().start_model)


if __name__ == "__main__":
    unittest.main()
