"""Laptop health: read-only status in plain words, warnings only for things worth acting on, a briefing line only
when something's wrong, and a real reading of this PC."""

from __future__ import annotations

import sys
import tempfile
import time
import unittest
from pathlib import Path

from arc_agent import pc_health
from arc_agent.config import Settings
from arc_agent.pc_health import Snapshot, describe, health_line, warnings
from arc_agent.service import ArcService

from .fakes import ScriptedModel, fixture_router, free_port

HEALTHY = Snapshot(cpu_pct=12.0, mem_used_gb=9.5, mem_total_gb=16.0, disk_free_gb=210.0, disk_total_gb=476.0, battery_pct=80, plugged=True,
                   uptime_h=5.5, online=True, top_cpu=[("Chrome", 6.2), ("VS Code", 2.0)], top_mem=[("Chrome", 2.4), ("LM Studio", 1.1)])


class PcHealthTests(unittest.TestCase):
    def test_describe_in_plain_words(self) -> None:
        t = describe(HEALTHY)
        self.assertIn("CPU 12%; memory 9.5 of 16 GB used; 210 GB free of 476 GB on the system drive; battery 80% (charging); on for 5.5 hours; internet OK.", t)
        self.assertIn("Using the most CPU: Chrome (6.2%), VS Code (2%).", t)
        self.assertIn("Using the most memory: Chrome (2.4 GB), LM Studio (1.1 GB).", t)
        self.assertIn("Nothing needs attention.", t)
        self.assertEqual(describe(Snapshot()), "I couldn't read this PC's status.\nNothing needs attention.")

    def test_warnings_only_for_real_problems(self) -> None:
        self.assertEqual(warnings(HEALTHY), [])
        self.assertIsNone(health_line(HEALTHY))
        bad = Snapshot(mem_used_gb=15.0, mem_total_gb=16.0, disk_free_gb=6.0, disk_total_gb=476.0, battery_pct=15, plugged=False, uptime_h=24 * 9, online=False)
        self.assertEqual(warnings(bad), ["only 6 GB free on your system drive", "battery at 15% and not charging", "memory almost full (15 of 16 GB)",
                                         "not restarted for 9 days", "no internet connection"])
        self.assertEqual(warnings(Snapshot(battery_pct=15, plugged=True)), [], "low battery while charging is fine")
        self.assertEqual(warnings(Snapshot(disk_free_gb=30.0, disk_total_gb=2000.0)), ["only 30 GB free on your system drive"], "under 8% free counts too")

    def test_labels_hide_folders_and_use_friendly_names(self) -> None:
        self.assertEqual(pc_health._label("msedge.exe"), "Microsoft Edge")
        self.assertEqual(pc_health._label("SomeTool.exe"), "SomeTool")
        self.assertEqual(pc_health._label("llama-server.exe"), "LM Studio model (Qwen)")


class PcHealthAgentTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.model = ScriptedModel(lambda text: {"tool": "pc.status"} if "laptop" in text else fixture_router(text))
        self.svc = ArcService(Settings(data_dir=Path(tmp.name), port=free_port()), model=self.model, protect_secrets=False)
        self.addCleanup(self.svc.stop)
        self.agent = self.svc.agent
        self.snap = HEALTHY
        self.agent.pc_reader = lambda *a, **k: self.snap

    def test_tool_and_offline_answer(self) -> None:
        out = self.agent.handle("how's my laptop doing")
        self.assertEqual(out["tool"], "pc.status")
        self.assertIn("CPU 12%", out["reply"])
        self.assertNotIn("proposal", out, "read-only")
        self.model.state = "offline"
        r = self.agent.handle("why is my pc so slow")
        self.assertEqual(r["tool"], "pc.status")
        r = self.agent.handle("what do you remember about me")
        self.assertEqual(r["tool"], "memory.recall", "ARC's memory isn't confused with RAM")

    def test_briefing_mentions_the_laptop_only_when_something_is_wrong(self) -> None:
        self.assertNotIn("Laptop:", self.agent._briefing()["reply"])
        self.snap = Snapshot(disk_free_gb=4.0, disk_total_gb=476.0)
        self.assertIn("Laptop: only 4 GB free on your system drive.", self.agent._briefing()["reply"])


@unittest.skipUnless(sys.platform == "win32", "reads Windows")
class RealPcTests(unittest.TestCase):
    def test_real_reading_is_quick_and_complete(self) -> None:
        t = time.perf_counter()
        s = pc_health.read(0.3, online=lambda: True)
        self.assertLess(time.perf_counter() - t, 5)
        for f in ("cpu_pct", "mem_used_gb", "mem_total_gb", "disk_free_gb", "disk_total_gb", "uptime_h"):
            self.assertIsNotNone(getattr(s, f), f)
        self.assertTrue(0 <= s.cpu_pct <= 100)
        self.assertLessEqual(s.mem_used_gb, s.mem_total_gb)
        self.assertTrue(all("\\" not in n and "/" not in n for n, _ in s.top_mem), "app names only, no folders")


if __name__ == "__main__":
    unittest.main()
