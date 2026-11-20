"""Spending log: amounts come from the user's words (never the model), every change is confirmed and undoable,
summaries add up by period and category, and the budget shows in the briefing only when it's nearly used."""

from __future__ import annotations

import json
import re
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from arc_agent import money
from arc_agent.config import Settings
from arc_agent.service import VOICE_CONFIRMABLE, ArcService

from .fakes import ScriptedModel, fixture_router, free_port

NOW = datetime(2026, 11, 9, 12, 0, tzinfo=ZoneInfo("Asia/Kolkata")).timestamp()  # a Monday


def router(text: str) -> dict:
    t = text.lower()
    if re.search(r"\b(spent|paid)\b", t) and not t.startswith("how much"):
        return {"tool": "money.add", "text": text, "minutes": "999"}  # junk fields from the model are ignored
    if "budget" in t:
        return {"tool": "money.budget", "text": text}
    if re.search(r"\b(delete|remove)\b", t):
        return {"tool": "money.remove", "text": text}
    if "how much" in t or "spending" in t:
        return {"tool": "money.summary", "text": text}
    return fixture_router(text)


class ParserTests(unittest.TestCase):
    def test_amounts_from_the_users_words(self) -> None:
        cases = {"spent 250 on lunch": 250, "paid ₹80 for an auto": 80, "1200 on groceries yesterday": 1200, "I spent 1.5k on shoes": 1500,
                 "spent 250 on lunch for 2 people": 250, "Rs. 2,499 netflix": 2499, "bought a book for 450": 450, "paid 12,50,000 rent": 1250000,
                 "I paid 60 rupees for chai": 60, "spent 99.50 on snacks": 99.5}
        for text, want in cases.items():
            self.assertEqual(money.parse_amount(text), want, text)
        for text in ("spent money on stuff", "spent 0 on lunch", "paid 99999999 for a yacht", "spent 3 or 4 hundred on 2 things"):
            self.assertIsNone(money.parse_amount(text), text)
        self.assertIsNone(money.parse_amount("lunch at 13:30 on 2026-11-08"), "times and dates are not amounts")

    def test_category_note_and_format(self) -> None:
        self.assertEqual((money.category_of("paid 80 for an auto"), money.note_of("paid 80 for an auto")), ("transport", "auto"))
        self.assertEqual(money.note_of("spent 250 on lunch for 2 people"), "lunch")
        self.assertEqual(money.note_of("spent 1500 on shoes at Myntra"), "shoes at Myntra")
        self.assertEqual(money.category_of("700 on a random thing"), "other")
        self.assertEqual(money.money(123456.5), "₹1,23,456.50")
        self.assertEqual(money.money(1234, "$"), "$1,234")

    def test_periods(self) -> None:
        self.assertEqual(money.period_of("this week", "2026-11-12"), ("This week", "2026-11-09", "2026-11-12"))
        self.assertEqual(money.period_of("last week", "2026-11-12"), ("Last week", "2026-11-02", "2026-11-08"))
        self.assertEqual(money.period_of("last month", "2026-03-05"), ("Last month", "2026-02-01", "2026-02-28"))
        self.assertEqual(money.period_of("how much", "2026-11-09"), ("This month", "2026-11-01", "2026-11-09"))


class MoneyAgentTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        self.model = ScriptedModel(router)
        self.svc = ArcService(Settings(data_dir=self.data, port=free_port()), model=self.model, protect_secrets=False, now=lambda: NOW)
        self.addCleanup(self.svc.stop)
        self.agent = self.svc.agent
        self.agent.pc_reader = lambda *a, **k: __import__("arc_agent.pc_health", fromlist=["Snapshot"]).Snapshot()

    def confirm(self, out: dict) -> dict:
        self.assertIn("proposal", out, out)
        return self.svc.approvals.confirm(out["proposal"]["id"])

    def entries(self) -> list[dict]:
        return self.agent.money.read()["entries"]

    def test_log_needs_approval_and_undo_removes_it(self) -> None:
        out = self.agent.handle("I spent 250 on lunch")
        self.assertEqual(out["tool"], "money.add")
        self.assertIn("Log ₹250 on lunch (Food, Nov 9)", out["proposal"]["summary"])
        self.assertEqual(self.entries(), [], "nothing is saved before approval")
        r = self.confirm(out)
        self.assertEqual([(e["amount"], e["note"], e["category"], e["day"]) for e in self.entries()], [(250, "lunch", "food", "2026-11-09")])
        self.assertIn("Removed ₹250 on lunch", self.agent.undo(r["receipt_id"])["reply"])
        self.assertEqual(self.entries(), [])
        self.assertTrue(self.agent.undo(r["receipt_id"]).get("failed"), "undo works once")

    def test_rejected_and_unclear_change_nothing(self) -> None:
        out = self.agent.handle("I spent 300 on a movie")
        self.svc.approvals.reject(out["proposal"]["id"])
        self.assertEqual(self.entries(), [])
        r = self.agent.handle("I spent some money on stuff")
        self.assertIn("How much was it", r["reply"])
        self.assertNotIn("proposal", r)

    def test_yesterday_and_summary_by_period_and_category(self) -> None:
        for t in ("spent 250 on lunch", "paid 80 for an auto", "spent 1200 on groceries yesterday", "paid 450 for dinner"):
            self.confirm(self.agent.handle(t))
        self.agent.money.add(999, "old shoes", "shopping", "2026-10-20")  # last month
        self.assertEqual(sorted(e["day"] for e in self.entries())[1], "2026-11-08")
        s = self.agent.handle("how much did I spend this month")["reply"]
        self.assertIn("This month: ₹1,980 across 4 expenses.", s)
        self.assertIn("Groceries ₹1,200, Food ₹700, Transport ₹80.", s)
        self.assertIn("Biggest: ₹1,200 on groceries (Nov 8).", s)
        self.assertIn("Today: ₹780 across 3 expenses.", self.agent.handle("how much did I spend today")["reply"])
        self.assertIn("This month on food: ₹700 across 2 expenses.", self.agent.handle("how much did I spend on food this month")["reply"])
        self.assertIn("Last month: ₹999 across 1 expense.", self.agent.handle("how much did I spend last month")["reply"])
        self.assertIn("Last week: ₹1,200 across 1 expense.", self.agent.handle("how much did I spend last week")["reply"], "Sunday Nov 8 is last week")
        self.assertIn("nothing logged", self.agent.handle("how much did I spend yesterday on transport")["reply"])

    def test_budget_set_shown_and_undone(self) -> None:
        self.confirm(self.agent.handle("spent 8500 on rent"))
        out = self.agent.handle("set my monthly budget to 10000")
        self.assertIn("Set your monthly budget to ₹10,000.", out["proposal"]["summary"])
        r = self.confirm(out)
        self.assertIn("₹8,500 of ₹10,000 this month (85%), ₹1,500 left for 21 days", r["reply"])
        self.assertIn("Budget: ₹8,500 of ₹10,000", self.agent._briefing()["reply"], "briefing warns from 80% used")
        self.agent.undo(r["receipt_id"])
        self.assertIsNone(self.agent.money.read()["budget"])
        self.assertNotIn("Budget:", self.agent._briefing()["reply"])
        self.confirm(self.agent.handle("set my budget to 50000"))
        self.assertNotIn("Budget:", self.agent._briefing()["reply"], "under 80% the briefing stays quiet")
        self.confirm(self.agent.handle("remove my budget"))
        self.assertIsNone(self.agent.money.read()["budget"])
        self.assertIn("no budget", self.agent.handle("remove my budget")["reply"])

    def test_remove_by_words_or_last_and_undo_restores(self) -> None:
        for t in ("spent 250 on lunch", "paid 80 for an auto", "paid 450 for dinner"):
            self.confirm(self.agent.handle(t))
        out = self.agent.handle("delete the auto expense")
        self.assertIn("Delete ₹80 on auto", out["proposal"]["summary"])
        r = self.confirm(out)
        self.assertEqual([e["note"] for e in self.entries()], ["lunch", "dinner"])
        self.agent.undo(r["receipt_id"])
        self.assertEqual(sorted(e["note"] for e in self.entries()), ["auto", "dinner", "lunch"])
        self.assertIn("Delete ₹450 on dinner", self.agent.handle("remove my last expense")["proposal"]["summary"])
        self.assertIn("couldn't find", self.agent.handle("delete the flight expense")["reply"])

    def test_offline_summary_and_voice_rules(self) -> None:
        self.agent.money.add(250, "lunch", "food", "2026-11-09")
        self.model.state = "offline"
        r = self.agent.handle("how much did I spend this week?")
        self.assertEqual(r["tool"], "money.summary", "not the weekly review")
        self.assertIn("This week: ₹250", r["reply"])
        self.assertIn("money.add", VOICE_CONFIRMABLE)
        self.assertNotIn("money.remove", VOICE_CONFIRMABLE)
        self.assertNotIn("money.budget", VOICE_CONFIRMABLE)

    def test_several_expenses_in_one_request_are_one_approval_and_one_undo(self) -> None:
        out = self.agent.handle("I spent 250 on lunch and 80 on an auto")
        self.assertEqual(out["proposal"]["summary"], "Log ₹250 on lunch (Food, Nov 9) and ₹80 on auto (Transport, Nov 9).")
        self.assertEqual(out["proposal"]["preview"]["total"], 330)
        r = self.confirm(out)
        self.assertEqual(sorted(e["amount"] for e in self.entries()), [80, 250])
        self.assertIn("Removed ₹250 on lunch, ₹80 on auto.", self.agent.undo(r["receipt_id"])["reply"])
        self.assertEqual(self.entries(), [])
        r = self.agent.handle("I spent 250 on lunch and paid for an auto")
        self.assertIn("How much was it", r["reply"], "a second spend with no amount is asked about, not merged")
        self.assertNotIn("proposal", r)

    def test_planned_steps_only_log_amounts_the_user_said(self) -> None:
        ok = self.agent.plans.build("log 250 for lunch then remind me at 18:00 to pay rent", [
            {"tool": "money.add", "step": "Log lunch", "text": "spent 250 on lunch"},
            {"tool": "reminder.create", "step": "Remind", "text": "pay rent", "time": "18:00"}])
        self.assertNotIsInstance(ok, str, ok)
        bad = self.agent.plans.build("log lunch then remind me at 18:00 to pay rent", [
            {"tool": "money.add", "step": "Log lunch", "text": "spent 900 on lunch"},
            {"tool": "reminder.create", "step": "Remind", "text": "pay rent", "time": "18:00"}])
        self.assertIn("that amount isn't one you said", bad)
        bad = self.agent.plans.build("set a budget then remind me at 18:00", [
            {"tool": "money.budget", "step": "Budget", "text": "set my budget to 5000"},
            {"tool": "reminder.create", "step": "Remind", "text": "check", "time": "18:00"}])
        self.assertIn("that amount isn't one you said", bad)

    def test_damaged_file_is_safe(self) -> None:
        (self.data / "money.json").write_text(json.dumps({"budget": "lots", "currency": "<script>", "entries": [{"amount": "x"}, 5, {"amount": 10, "day": "2026-11-09", "note": "tea"}]}), "utf-8")
        d = self.agent.money.read()
        self.assertEqual((d["budget"], d["currency"], len(d["entries"])), (None, "₹", 1))
        (self.data / "money.json").write_text("not json", "utf-8")
        self.assertEqual(self.agent.money.read()["entries"], [])


if __name__ == "__main__":
    unittest.main()
