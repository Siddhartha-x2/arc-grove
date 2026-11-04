"""Memory migration with synthetic records only: format/compatibility checks,
dry run, identity mapping, atomic apply, duplicate refusal, rollback and
cross-profile isolation. The source file is never modified."""

from __future__ import annotations

import hashlib
import json
import tempfile
import unittest
import uuid
from pathlib import Path

from arc_agent.memory import MemoryStore
from arc_agent.migrate import dry_run
from arc_agent.migration import MigrationLedger, apply_migration, plan_migration, rollback_migration

NODE_ARC = {
    "version": 1,
    "records": [
        {"id": "n1", "kind": "goal", "text": "Synthetic goal: ship the demo", "status": "confirmed", "share": True},
        {"id": "n2", "kind": "preference", "text": "Synthetic preference: mornings", "status": "confirmed", "share": False},
        {"id": "n3", "kind": "goal", "text": "Synthetic pending idea", "status": "pending"},
        {"id": "n4", "kind": "weird", "text": "Synthetic unknown kind", "status": "confirmed"},
        {"id": "n5", "kind": "goal", "text": "x" * 300, "status": "confirmed"},
        {"id": "n6", "kind": "goal", "text": "synthetic goal:  SHIP the demo", "status": "confirmed"},
        {"id": "n7", "kind": "milestone", "text": "Synthetic milestone reached", "status": "confirmed"},
    ],
}
GROVE_EXPORT = {
    "exportedAt": "2026-11-04T00:00:00Z",
    "memory": {
        "version": 1,
        "records": [
            {"id": "g1", "kind": "project", "text": "Synthetic Grove project", "status": "confirmed", "share": True},
            {"id": "g2", "kind": "context", "text": "Synthetic private Grove note", "status": "confirmed"},
            {"id": "g3", "kind": "goal", "text": "Example record", "status": "confirmed", "source": {"kind": "synthetic"}},
        ],
    },
}


class MigrationTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.store = MemoryStore(self.dir / "m.sqlite3", str(uuid.uuid4()))
        self.addCleanup(self.store.close)
        self.ledger = MigrationLedger(self.dir)
        self.source = self.dir / "node-memory.json"
        self.source.write_text(json.dumps(NODE_ARC))

    def raw(self) -> str:
        return self.source.read_text()

    def test_dry_run_reports_and_writes_nothing(self) -> None:
        before = hashlib.sha256(self.source.read_bytes()).hexdigest()
        plan = plan_migration(self.raw(), "node-arc:synthetic", self.store)
        self.assertEqual(plan.source_format, "node-arc")
        self.assertEqual([i["text"] for i in plan.items], ["Synthetic goal: ship the demo", "Synthetic preference: mornings", "Synthetic milestone reached"])
        self.assertEqual([i["kind"] for i in plan.items], ["goal", "preference", "project"])
        self.assertEqual([i["share"] for i in plan.items], [True, False, True])
        reasons = " | ".join(s["reason"] for s in plan.skipped)
        for r in ("not confirmed", "unknown kind", "too long", "repeated"):
            self.assertIn(r, reasons)
        self.assertEqual(self.store.list(), [])
        self.assertFalse((self.dir / "migrations.json").exists())
        self.assertEqual(hashlib.sha256(self.source.read_bytes()).hexdigest(), before)

    def test_grove_export_privacy_defaults(self) -> None:
        plan = plan_migration(json.dumps(GROVE_EXPORT), "grove:synthetic-account", self.store)
        self.assertEqual(plan.source_format, "grove-export")
        self.assertEqual([(i["text"], i["share"]) for i in plan.items], [("Synthetic Grove project", True), ("Synthetic private Grove note", False)])
        self.assertIn("synthetic example", plan.skipped[0]["reason"])

    def test_rejects_unknown_or_broken_files(self) -> None:
        for raw in ("not json", "[]", '{"version": 2, "records": []}', json.dumps({"version": 1, "records": [{}] * 1001})):
            with self.assertRaises(ValueError):
                plan_migration(raw, "node-arc:synthetic", self.store)
        with self.assertRaises(ValueError):
            plan_migration(self.raw(), "", self.store)

    def test_apply_duplicate_and_rollback(self) -> None:
        plan = plan_migration(self.raw(), "node-arc:synthetic", self.store)
        ids = apply_migration(plan, self.store, self.ledger)
        self.assertEqual(len(self.store.list()), 3)
        self.assertTrue(all(r.source_ref == f"migration:{plan.batch_id}" and r.source_kind == "migration" for r in self.store.list()))
        ledger = self.ledger.read()
        self.assertEqual(ledger["identities"], {"node-arc:synthetic": self.store.profile_id})
        self.assertNotIn("Synthetic goal", json.dumps(ledger), "the ledger holds ids, not memory text")
        # Re-running the same source is refused, and a fresh plan skips everything already there.
        with self.assertRaises(ValueError):
            apply_migration(plan_migration(self.raw(), "node-arc:synthetic", self.store), self.store, self.ledger)
        # A record the user edited after migrating survives rollback; the rest are removed.
        self.store.update(ids[0], text="Synthetic goal: ship the demo on Friday")
        user_record = self.store.add("goal", "Synthetic record the user added later")
        self.assertEqual(rollback_migration(plan.batch_id, self.store, self.ledger), {"removed": 2, "kept": 1})
        self.assertEqual({r.id for r in self.store.list()}, {ids[0], user_record.id})
        with self.assertRaises(ValueError):
            rollback_migration(plan.batch_id, self.store, self.ledger)
        self.assertEqual(json.loads(self.source.read_text()), NODE_ARC, "source untouched")

    def test_failed_apply_writes_nothing(self) -> None:
        plan = plan_migration(self.raw(), "node-arc:synthetic", self.store)
        plan.items.append({"kind": "goal", "text": "", "share": True, "source_id": "bad"})
        with self.assertRaises(ValueError):
            apply_migration(plan, self.store, self.ledger)
        self.assertEqual(self.store.list(), [])
        self.assertEqual(self.ledger.read()["batches"], {})

    def test_cross_profile_isolation(self) -> None:
        plan = plan_migration(self.raw(), "node-arc:synthetic", self.store)
        apply_migration(plan, self.store, self.ledger)
        other = MemoryStore(self.dir / "m.sqlite3", str(uuid.uuid4()))
        self.addCleanup(other.close)
        self.assertEqual(other.list(), [], "another profile sees none of the migrated records")
        with self.assertRaises(ValueError):  # plan made for profile A cannot be applied to B
            apply_migration(plan, other, self.ledger)
        p2 = plan_migration(self.raw(), "node-arc:synthetic", other)
        with self.assertRaises(ValueError):  # identity already mapped to profile A
            apply_migration(p2, other, self.ledger)
        with self.assertRaises(ValueError):  # B cannot roll back A's batch
            rollback_migration(plan.batch_id, other, self.ledger)
        self.assertEqual(len(self.store.list()), 3)


class DryRunCommandTests(unittest.TestCase):
    def test_writes_nothing(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        d = Path(tmp.name)
        src = d / "grove-arc-memory.json"
        src.write_text(json.dumps(GROVE_EXPORT))
        before = hashlib.sha256(src.read_bytes()).hexdigest()
        out = dry_run(src, "grove:synthetic", d / "no-arc-yet")
        self.assertIn("Would import 2 record(s); would skip 1. Nothing was written.", out)
        self.assertIn("+ [context, private] Synthetic private Grove note", out)
        self.assertIn("ARC has no memory yet", out)
        self.assertFalse((d / "no-arc-yet").exists(), "no ARC folder is created")
        self.assertEqual(hashlib.sha256(src.read_bytes()).hexdigest(), before)
        # With an existing ARC store: duplicates are found, and the real store is untouched.
        arc = d / "arc"
        arc.mkdir()
        (arc / "profile.json").write_text(json.dumps({"profile_id": str(uuid.uuid4()), "created_at": "x"}))
        store = MemoryStore(arc / "memory.sqlite3", json.loads((arc / "profile.json").read_text())["profile_id"])
        store.add("project", "Synthetic Grove project")
        store.close()
        snapshot = {p.name: p.read_bytes() for p in arc.iterdir()}
        out = dry_run(src, "grove:synthetic", arc)
        self.assertIn("1 existing record(s)", out)
        self.assertIn("already in ARC memory", out)
        self.assertEqual({p.name: p.read_bytes() for p in arc.iterdir()}, snapshot, "ARC data unchanged")


if __name__ == "__main__":
    unittest.main()
