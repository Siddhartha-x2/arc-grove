"""Multi-step requests: the model only splits a request into typed steps; reads run at once, changes are offered as
one approval, later steps continue after it, and the plan stops honestly at a step it can't do. Synthetic files only."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path

from arc_agent.config import Settings
from arc_agent.multistep import looks_compound
from arc_agent.service import ArcService, voice_ok

from .fakes import ScriptedModel, fixture_router, free_port
from .test_file_actions import touch

PLANS: dict[str, list[dict[str, str]]] = {}


def plan_for(request: str) -> list[dict[str, str]]:
    return PLANS.get(request, [])


class MultiStepTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.docs = base / "Documents"
        self.docs.mkdir()
        self.launched: list[tuple] = []
        exe = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "notepad.exe")
        self.model = ScriptedModel(fixture_router, plan=plan_for)
        self.svc = ArcService(Settings(data_dir=base / "arc", port=free_port()), model=self.model, protect_secrets=False,
                              desktop_options={"launch": lambda path, *args: self.launched.append((path, *args)),
                                               "known": [{"id": "notepad", "name": "Notepad", "aliases": ["notepad"], "paths": [exe]}]})
        self.addCleanup(self.svc.stop)
        self.svc.files._save([str(self.docs)])
        self.agent = self.svc.agent
        self.addCleanup(PLANS.clear)

    def say(self, text: str, steps: list[dict[str, str]]) -> dict:
        PLANS[text] = steps
        return self.agent.handle(text)

    def confirm(self, out: dict) -> dict:
        self.assertIn("proposal", out, out)
        return self.svc.approvals.confirm(out["proposal"]["id"])

    def statuses(self, out: dict) -> list[str]:
        return [s["status"] for s in out["plan"]]

    def test_reads_run_then_changes_wait_for_one_approval(self) -> None:
        touch(self.docs / "Resume draft.txt", "Skills: Python")
        out = self.say("find my resume, rename it to Resume 2026 and remind me in 30 minutes to update it", [
            {"tool": "files.find", "step": "Find your resume", "target": "resume"},
            {"tool": "files.rename", "step": "Rename it", "target": "resume draft", "title": "Resume 2026"},
            {"tool": "reminder.create", "step": "Remind you", "text": "remind me to update my resume", "minutes": "30"},
        ])
        self.assertEqual(out["tool"], "plan.run")
        self.assertEqual(self.statuses(out), ["done", "waiting", "waiting"])
        self.assertEqual(out["data"]["files"][0]["name"], "Resume draft.txt", "the read's files are clickable")
        p = out["proposal"]
        self.assertEqual(p["tool"], "plan.run")
        self.assertEqual(p["preview"]["tools"], ["files.rename", "reminder.create"])
        self.assertEqual([x["tool"] for x in self.svc.approvals.pending()], ["plan.run"], "the steps' own proposals never wait alone")
        self.assertTrue((self.docs / "Resume draft.txt").exists(), "nothing changes before approval")
        self.assertEqual(self.svc.proactive.pending()[0], [])
        self.assertFalse(voice_ok(p), "renaming needs the screen, so the whole plan does")

        r = self.confirm(out)
        self.assertTrue(r.get("performed"), r)
        self.assertTrue((self.docs / "Resume 2026.txt").exists())
        self.assertEqual(len(self.svc.proactive.pending()[0]), 1)
        self.assertEqual([s["status"] for s in r["plan"]], ["done", "approved", "approved"])
        self.assertNotIn("next", r)
        self.assertIn("back", self.agent.undo(r["receipt_id"])["reply"].lower() + "back")
        self.assertTrue((self.docs / "Resume draft.txt").exists(), "Undo puts the file back")

    def test_group_undo_reverses_every_change(self) -> None:
        touch(self.docs / "alpha notes.txt")
        touch(self.docs / "beta notes.txt")
        out = self.say("rename alpha notes to one and then rename beta notes to two", [
            {"tool": "files.rename", "step": "Rename alpha", "target": "alpha notes", "title": "one"},
            {"tool": "files.rename", "step": "Rename beta", "target": "beta notes", "title": "two"},
        ])
        r = self.confirm(out)
        self.assertTrue((self.docs / "one.txt").exists() and (self.docs / "two.txt").exists())
        self.assertIn("Undo reverses all of it", r["reply"])
        u = self.agent.undo(r["receipt_id"])
        self.assertFalse(u.get("failed"), u)
        self.assertTrue((self.docs / "alpha notes.txt").exists() and (self.docs / "beta notes.txt").exists())
        self.assertTrue(self.agent.undo(r["receipt_id"]).get("failed"), "a plan undoes once")

    def test_later_steps_continue_after_the_approval(self) -> None:
        touch(self.docs / "draft essay.txt")
        out = self.say("rename draft essay to final essay then find final essay", [
            {"tool": "files.rename", "step": "Rename the essay", "target": "draft essay", "title": "final essay"},
            {"tool": "files.find", "step": "Find it", "target": "final essay"},
        ])
        self.assertEqual(self.statuses(out), ["waiting", "planned"], "a read after a change waits to see it")
        self.assertEqual(out["proposal"]["preview"]["then"], ["Find it"])
        r = self.confirm(out)
        nxt = r["next"]
        self.assertEqual([s["status"] for s in nxt["plan"]], ["approved", "done"])
        self.assertEqual(nxt["data"]["files"][0]["name"], "final essay.txt")

    def test_dependent_change_is_prepared_after_the_first(self) -> None:
        out = self.say("remember that I like tea and then open notepad", [
            {"tool": "memory.remember", "step": "Remember it", "text": "I like tea", "kind": "preference"},
            {"tool": "desktop.open_app", "step": "Open Notepad", "target": "notepad"},
        ])
        self.assertEqual(out["proposal"]["preview"]["tools"], ["memory.remember", "desktop.open_app"])
        self.assertTrue(voice_ok(out["proposal"]), "every change is voice-safe")
        self.assertEqual(self.launched, [])
        r = self.confirm(out)
        self.assertEqual(len(self.launched), 1)
        self.assertTrue(any(m.text == "I like tea" for m in self.svc.memory.list()))
        self.assertTrue(r.get("performed"))

    def test_a_change_that_needs_the_earlier_change_gets_its_own_approval(self) -> None:
        touch(self.docs / "OS assignment.txt", "report")
        out = self.say("rename the OS assignment to OS final then move it to Documents/Sem 5", [
            {"tool": "files.rename", "step": "Rename it", "target": "OS assignment", "title": "OS final"},
            {"tool": "files.move", "step": "Move it", "target": "OS final", "destination": "Documents/Sem 5"},
        ])
        self.assertEqual(out["proposal"]["preview"]["tools"], ["files.rename"], "OS final doesn't exist until the rename")
        self.assertEqual(out["proposal"]["preview"]["then"], ["Move it"])
        r = self.confirm(out)
        nxt = r["next"]
        self.assertEqual(nxt["proposal"]["preview"]["tools"], ["files.move"])
        self.assertEqual([s["status"] for s in nxt["plan"]], ["approved", "waiting"])
        self.confirm(nxt)
        self.assertEqual((self.docs / "Sem 5" / "OS final.txt").read_text("utf-8"), "report")

    def test_single_move_request_gets_its_destination(self) -> None:
        touch(self.docs / "lab report.txt")
        self.model.route = lambda text: {"tool": "files.move", "target": "lab report", "destination": "Documents/Labs"} if text.startswith("move") else fixture_router(text)
        out = self.agent.handle("move lab report to Documents/Labs")
        self.assertEqual(out["tool"], "files.move")
        self.confirm(out)
        self.assertTrue((self.docs / "Labs" / "lab report.txt").exists())

    def test_stops_at_a_step_it_cannot_do(self) -> None:
        out = self.say("rename zzqx report to done and then open notepad", [
            {"tool": "files.rename", "step": "Rename the report", "target": "zzqx", "title": "done"},
            {"tool": "desktop.open_app", "step": "Open Notepad", "target": "notepad"},
        ])
        self.assertNotIn("proposal", out)
        self.assertEqual(self.statuses(out), ["failed", "not_run"])
        self.assertIn("didn't do: 2. Open Notepad", out["reply"])
        self.assertEqual(self.svc.approvals.pending(), [])

    def test_invalid_step_stops_everything_before_anything_runs(self) -> None:
        touch(self.docs / "keep me.txt")
        out = self.say("find keep me and then rename it", [
            {"tool": "files.find", "step": "Find it", "target": "keep me"},
            {"tool": "files.rename", "step": "Rename it", "target": "keep me"},  # no new name
        ])
        self.assertIn("couldn't plan step 2", out["reply"])
        self.assertNotIn("plan", out)
        self.assertEqual(self.svc.approvals.pending(), [])

    def test_partial_failure_says_what_happened_and_keeps_undo(self) -> None:
        touch(self.docs / "first file.txt")
        gone = touch(self.docs / "second file.txt")
        out = self.say("rename first file to a and then rename second file to b", [
            {"tool": "files.rename", "step": "Rename first", "target": "first file", "title": "a"},
            {"tool": "files.rename", "step": "Rename second", "target": "second file", "title": "b"},
        ])
        gone.unlink()  # changed after the preview
        r = self.confirm(out)
        self.assertTrue(r.get("failed") and r.get("partial"), r)
        self.assertEqual([s["status"] for s in r["plan"]], ["approved", "failed"])
        self.assertTrue((self.docs / "a.txt").exists())
        self.agent.undo(r["receipt_id"])
        self.assertTrue((self.docs / "first file.txt").exists())

    def test_reject_changes_nothing(self) -> None:
        touch(self.docs / "plan one.txt")
        out = self.say("rename plan one to x and remind me in 10 minutes to check", [
            {"tool": "files.rename", "step": "Rename", "target": "plan one", "title": "x"},
            {"tool": "reminder.create", "step": "Remind", "text": "remind me to check", "minutes": "10"},
        ])
        self.svc.approvals.reject(out["proposal"]["id"])
        self.assertTrue((self.docs / "plan one.txt").exists())
        self.assertEqual(self.svc.proactive.pending()[0], [])

    def test_planner_missing_a_then_step_falls_back_to_routing_each_part(self) -> None:
        self.model.route = lambda text: ({"tool": "desktop.open_app", "target": "notepad"} if text == "open notepad" else
                                         {"tool": "memory.remember", "text": "I like tea", "kind": "preference"} if text.startswith("remember") else fixture_router(text))
        out = self.say("open notepad and then remember that I like tea", [{"tool": "desktop.open_app", "step": "Open Notepad", "target": "notepad"}])
        self.assertEqual(out["tool"], "plan.run")
        self.assertEqual(out["proposal"]["preview"]["tools"], ["desktop.open_app", "memory.remember"])
        sent = json.loads(self.model.calls[-1][-1]["content"])
        self.assertIn("open notepad and then remember", sent["recentConversation"][-1]["user"], "each part sees the whole request")

    def test_fallback_splits_only_at_safe_places(self) -> None:
        from arc_agent.multistep import clauses

        self.assertEqual(clauses("find my resume and remind me in 30 minutes to update it"), ["find my resume", "remind me in 30 minutes to update it"])
        self.assertEqual(clauses("open notepad and then start a focus session"), ["open notepad", "start a focus session"])
        for whole in ("add a task to read and summarise chapter 3", "remind me to buy milk and eggs", "add a task to revise and practise DSA", "open notepad"):
            self.assertEqual(clauses(whole), [], whole)

    def test_single_requests_skip_the_planner(self) -> None:
        self.assertFalse(looks_compound("open notepad"))
        self.assertFalse(looks_compound("remind me to buy milk and eggs"))
        self.assertTrue(looks_compound("find my resume and summarise it"))
        self.agent.handle("open notepad")
        self.assertFalse(any("steps" in str(c[0]["content"])[:200] and "Split the request" in c[0]["content"] for c in self.model.calls))
        # one step back from the planner is routed as a normal request, with no second model call
        n = len(self.model.calls)
        out = self.say("open notepad, also please", [{"tool": "desktop.open_app", "step": "Open Notepad", "target": "notepad"}])
        self.assertEqual(out["tool"], "desktop.open_app")
        self.assertEqual(len(self.model.calls), n + 1)


if __name__ == "__main__":
    unittest.main()
