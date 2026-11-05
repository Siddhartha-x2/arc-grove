"""Config, identity, memory (persistence, isolation, recovery), credentials,
tools, approvals, sessions and scheduler."""

from __future__ import annotations

import json
import sqlite3
import sys
import tempfile
import unittest
import uuid
from datetime import datetime, timezone
from pathlib import Path

from arc_agent.approvals import ApprovalQueue
from arc_agent.config import Settings
from arc_agent.identity import load_or_create_profile
from arc_agent.memory import MAX_RECORDS, MemoryStore, MemoryStoreError
from arc_agent.scheduler import Job, Scheduler, zone
from arc_agent.secrets import SecretStore
from arc_agent.sessions import SessionStore
from arc_agent.tools import Param, ToolError, ToolRegistry, ToolSpec


class Tmp(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.dir = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()


class ConfigTests(Tmp):
    def test_reserved_ports_are_refused(self) -> None:
        for port in (43177, 43190):
            with self.assertRaises(ValueError):
                Settings(data_dir=self.dir, port=port)
        self.assertEqual(Settings(data_dir=self.dir).port, 43191)
        with self.assertRaises(ValueError):
            Settings(data_dir=self.dir, model_timeout=0)

    def test_overrides(self) -> None:
        s = Settings.from_env(data_dir=str(self.dir), port=43555)
        self.assertEqual((s.data_dir, s.port, s.lm_port), (self.dir, 43555, 1235))


class IdentityTests(Tmp):
    def test_profile_is_stable_and_validated(self) -> None:
        a = load_or_create_profile(self.dir)
        self.assertEqual(load_or_create_profile(self.dir), a)
        (self.dir / "profile.json").write_text('{"profile_id": "not-a-uuid", "created_at": "x"}')
        with self.assertRaises(ValueError):
            load_or_create_profile(self.dir)


class MemoryTests(Tmp):
    def setUp(self) -> None:
        super().setUp()
        self.profile = str(uuid.uuid4())

    def store(self, profile: str | None = None) -> MemoryStore:
        return MemoryStore(self.dir / "memory.sqlite3", profile or self.profile)

    def test_persists_across_reopen(self) -> None:
        s = self.store()
        r = s.add("goal", "Finish the synthetic portfolio by Friday")
        s.close()
        s = self.store()
        self.assertEqual([x.text for x in s.list()], [r.text])
        self.assertEqual(s.get(r.id).source_kind, "user")
        s.close()

    def test_profiles_are_isolated(self) -> None:
        other = str(uuid.uuid4())
        a, b = self.store(), self.store(other)
        ra = a.add("preference", "Synthetic A likes mornings")
        b.add("preference", "Synthetic B likes evenings")
        self.assertEqual([r.text for r in a.list()], ["Synthetic A likes mornings"])
        self.assertIsNone(b.get(ra.id))
        self.assertFalse(b.remove(ra.id))
        with self.assertRaises(MemoryStoreError):
            b.update(ra.id, text="hijack")
        self.assertEqual(len(a.list()), 1)
        a.close()
        b.close()

    def test_validation_and_constraints(self) -> None:
        s = self.store()
        for kind, text in (("goal", ""), ("goal", "x" * 241), ("goal", "bad\x00text"), ("nonsense", "ok")):
            with self.assertRaises(MemoryStoreError):
                s.add(kind, text)
        with self.assertRaises(sqlite3.IntegrityError):  # the database itself refuses unconfirmed records
            s._db.execute("INSERT INTO memories (id, profile_id, kind, text, status, share, source_kind, source_ref, created_at, updated_at) "
                          "VALUES ('x',?,'goal','t','pending',1,'user','r','a','a')", (self.profile,))
        s.close()

    def test_relevant_uses_shared_records_only(self) -> None:
        s = self.store()
        s.add("goal", "Synthetic portfolio deadline Friday")
        s.add("context", "Private synthetic portfolio note", share=False)
        found = s.relevant("when is my portfolio due?")
        self.assertEqual([r.text for r in found], ["Synthetic portfolio deadline Friday"])
        self.assertEqual(s.relevant("unrelated words"), [])
        s.close()

    def test_add_many_is_all_or_nothing(self) -> None:
        s = self.store()
        with self.assertRaises(MemoryStoreError):
            s.add_many([("goal", "fine", True), ("goal", "", True)], "migration", "migration:x")
        self.assertEqual(s.list(), [])
        with self.assertRaises(MemoryStoreError):
            s.add_many([("goal", f"r{i}", True) for i in range(MAX_RECORDS + 1)], "migration", "migration:x")
        self.assertEqual(s.list(), [])
        s.close()

    def test_corrupt_store_is_set_aside(self) -> None:
        (self.dir / "memory.sqlite3").write_bytes(b"this is not a sqlite database" * 100)
        s = self.store()
        self.assertIsNotNone(s.recovered_from)
        self.assertTrue(s.recovered_from.exists())
        s.add("goal", "works after recovery")
        s.close()

    def test_newer_schema_is_refused(self) -> None:
        s = self.store()
        s._db.execute("UPDATE meta SET value='99' WHERE key='schema_version'")
        s.close()
        with self.assertRaises(MemoryStoreError):
            self.store()


class SecretTests(Tmp):
    def test_round_trip_and_names(self) -> None:
        s = SecretStore(self.dir, protect=False)
        s.set("grove", "gv1.synthetic")
        self.assertEqual(s.get("grove"), "gv1.synthetic")
        s.remove("grove")
        self.assertIsNone(s.get("grove"))
        with self.assertRaises(ValueError):
            s.set("../escape", "x")

    @unittest.skipUnless(sys.platform == "win32", "DPAPI is Windows-only")
    def test_dpapi_never_stores_plaintext(self) -> None:
        s = SecretStore(self.dir)
        s.set("grove", "gv1.synthetic-dpapi-value")
        raw = (self.dir / "credentials" / "grove.dpapi").read_bytes()
        self.assertNotIn(b"synthetic-dpapi-value", raw)
        self.assertEqual(s.get("grove"), "gv1.synthetic-dpapi-value")


class ToolTests(unittest.TestCase):
    def setUp(self) -> None:
        self.reg = ToolRegistry().register(
            ToolSpec("t.echo", "echo", "arc", "read", lambda text, mode="a": text, {"text": Param(str, 10, True), "mode": Param(str, 5, False, ("a", "b"))})
        )

    def test_malformed_calls_are_refused(self) -> None:
        self.assertEqual(self.reg.call("t.echo", {"text": "hi"}), "hi")
        bad = [
            ("t.missing", {}),
            ("t.echo", {}),
            ("t.echo", {"text": 5}),
            ("t.echo", {"text": "x" * 11}),
            ("t.echo", {"text": "hi", "id": "record-1"}),
            ("t.echo", {"text": "hi", "mode": "c"}),
            ("t.echo", "not a dict"),
        ]
        for name, args in bad:
            with self.assertRaises(ToolError, msg=f"{name} {args}"):
                self.reg.call(name, args)  # type: ignore[arg-type]
        with self.assertRaises(ToolError):
            self.reg.register(self.reg.get("t.echo"))


class ApprovalTests(Tmp):
    def test_confirm_is_single_use_and_audited_without_text(self) -> None:
        runs: list[int] = []
        q = ApprovalQueue(self.dir)
        p = q.propose("x", "Secret synthetic summary", {}, lambda: runs.append(1) or {"reply": "done"})
        self.assertEqual(q.confirm(p.id), {"reply": "done", "performed": True})  # "performed" only after the tool ran
        self.assertTrue(q.confirm(p.id)["failed"])
        self.assertEqual(runs, [1])
        self.assertNotIn("Secret synthetic summary", (self.dir / "audit.jsonl").read_text())

    def test_reject_expiry_and_failure(self) -> None:
        clock = [1000.0]
        q = ApprovalQueue(self.dir, ttl=10, now=lambda: clock[0])
        p = q.propose("x", "s", {}, lambda: {"reply": "never"})
        self.assertIn("Rejected", q.reject(p.id)["reply"])
        p = q.propose("x", "s", {}, lambda: {"reply": "never"})
        clock[0] += 11
        self.assertIn("expired", q.confirm(p.id)["reply"])

        def boom() -> dict:
            raise RuntimeError("Grove is unavailable right now.")

        p = q.propose("x", "s", {}, boom)
        r = q.confirm(p.id)
        self.assertTrue(r["failed"])
        self.assertIn("unavailable", r["reply"])


class SessionTests(unittest.TestCase):
    def test_bounded(self) -> None:
        s = SessionStore(max_sessions=2, max_turns=2)
        a = s.open(None)
        for i in range(4):
            s.add(a, f"u{i}", None, "r")
        self.assertEqual([t["user"] for t in s.recent(a)], ["u2", "u3"])
        s.open(None)
        s.open(None)
        self.assertEqual(s.recent(a), [])


class SchedulerTests(Tmp):
    def test_once_per_day_and_crash_is_uncertain(self) -> None:
        clock = [datetime(2026, 11, 4, 3, 0, tzinfo=timezone.utc).timestamp()]  # 08:30 IST
        runs: list[int] = []
        s = Scheduler(self.dir, "Asia/Kolkata", now=lambda: clock[0])
        s.register(Job("brief", 8 * 60, lambda: runs.append(1)))
        self.assertEqual(s.tick(), {"brief": "done"})
        self.assertEqual(s.tick(), {})
        self.assertEqual(runs, [1])
        receipts = json.loads((self.dir / "schedule.json").read_text())
        receipts["brief"]["status"] = "claimed"
        (self.dir / "schedule.json").write_text(json.dumps(receipts))
        Scheduler(self.dir, "Asia/Kolkata")
        self.assertEqual(json.loads((self.dir / "schedule.json").read_text())["brief"]["status"], "uncertain")

    def test_zone_fallback(self) -> None:
        self.assertEqual(datetime(2026, 1, 1, tzinfo=timezone.utc).astimezone(zone("Asia/Kolkata")).hour, 5)
        with self.assertRaises(ValueError):
            zone("Mars/Olympus")


if __name__ == "__main__":
    unittest.main()
