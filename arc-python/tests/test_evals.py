"""The quality-check harness: scores routing and planning without running any tool, and saves each run."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from arc_agent import evals

from .fakes import ScriptedModel


class EvalTests(unittest.TestCase):
    def test_scores_and_saves_without_running_anything(self) -> None:
        today = "2026-11-08"
        table = {c.text: c for c in evals.cases(today)}

        def route(text: str) -> dict:
            c = table[text]
            return {"tool": c.tools[0] if c.tools[0] != "plan" else "chat"}

        def plan(text: str) -> list:
            return [{"tool": t, "step": t} for t in table[text].steps or ()]

        model = ScriptedModel(route, plan=plan)
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
            out = evals.run(model=model, out_dir=Path(d))
            saved = list(Path(d).glob("*.json"))
            self.assertEqual(len(saved), 1)
            self.assertEqual(json.loads(saved[0].read_text("utf-8"))["total"], len(table))
        self.assertEqual(out["total"], len(table))
        no_fields = sum(1 for c in table.values() if not c.fields)
        self.assertGreaterEqual(out["passed"], no_fields, "tool-only cases pass; field cases pass only when ARC itself fills the field")
        self.assertLess(out["passed"], out["total"])
        failed = [r for r in out["results"] if not r["ok"]]
        self.assertTrue(all(r["fields"] and not all(r["fields"].values()) for r in failed))

    def test_offline_model_is_reported(self) -> None:
        out = evals.run(model=ScriptedModel(state="offline"))
        self.assertIn("offline", out["error"])


if __name__ == "__main__":
    unittest.main()
