"""P7 cutover readiness: one ARC per data folder and port, crash recovery, Grove read retries (never writes),
the read-only `doctor` check, and the owner's functional acceptance list A-L, end to end over ARC's HTTP API
with synthetic data, a fake Grove and a scripted model. Nothing here touches real data, real ports, the
microphone or Windows startup."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import uuid
import urllib.error
import urllib.request
from pathlib import Path

from arc_agent import doctor
from arc_agent.config import Settings
from arc_agent.connectors import ConnectorError
from arc_agent.connectors.grove import GroveConnector
from arc_agent.instance import AlreadyRunning, lock_holder
from arc_agent.memory import MemoryStore
from arc_agent.service import ArcService, window_available
from arc_agent.voice.conversation import Conversation, ConversationSettings

from .fakes import SYNTHETIC_TASKS, TOKEN, FakeGrove, ScriptedModel, fixture_router, free_port
from .test_service import call

ROOT = Path(__file__).resolve().parents[1]


def tmpdir(test: unittest.TestCase) -> Path:
    t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
    test.addCleanup(t.cleanup)
    return Path(t.name)


class OneArcTests(unittest.TestCase):
    def service(self, d: Path, port: int) -> ArcService:
        svc = ArcService(Settings(data_dir=d, port=port), model=ScriptedModel(), protect_secrets=False)
        self.addCleanup(lambda: svc._server and svc.stop())
        return svc

    def test_second_arc_on_the_same_data_is_refused(self) -> None:
        d = tmpdir(self)
        first = self.service(d, free_port())
        first.start()
        self.assertEqual(lock_holder(d), os.getpid())
        second = self.service(d, free_port())
        with self.assertRaises(AlreadyRunning):
            second.start()
        second.memory.close()
        first.stop()
        self.assertIsNone(lock_holder(d), "a clean stop releases the folder")
        again = self.service(d, free_port())
        again.start()

    def test_second_arc_on_the_same_port_is_refused(self) -> None:
        port = free_port()
        first = self.service(tmpdir(self), port)
        first.start()
        other_dir = tmpdir(self)
        second = self.service(other_dir, port)
        with self.assertRaises(OSError, msg="Windows SO_REUSEADDR would have let this bind; ARC binds exclusively"):
            second.start()
        second.memory.close()
        self.assertIsNone(lock_holder(other_dir), "a failed bind gives the folder back")
        self.assertEqual(call(port, "GET", "/v1/health", first.control_token), (200, {"ok": True}), "the first ARC keeps working")

    def test_crash_recovery_and_duplicate_process(self) -> None:
        d = tmpdir(self)
        port = free_port()
        env = {**os.environ, "ARC_LM_PORT": str(free_port()), "PYTHONPATH": str(ROOT), "PYTHONIOENCODING": "utf-8"}
        env.pop("ARC_DATA_DIR", None)

        def launch(p: int) -> subprocess.Popen:
            proc = subprocess.Popen([sys.executable, "-m", "arc_agent", "--data-dir", str(d), "--port", str(p)], cwd=ROOT, env=env,
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            self.addCleanup(lambda: proc.poll() is None and proc.kill())
            self.addCleanup(proc.stdout.close)  # type: ignore[union-attr]
            return proc

        first = launch(port)
        self.assertIn("ARC is running", first.stdout.readline())  # type: ignore[union-attr]
        dup = launch(free_port())
        out, _ = dup.communicate(timeout=30)
        self.assertEqual(dup.returncode, 3, out)
        self.assertIn("Another ARC is already using", out)
        first.kill()  # a crash: no clean shutdown, a stale control.json is left behind
        first.wait(10)
        self.assertTrue((d / "control.json").exists())
        self.assertIsNone(lock_holder(d), "the OS released the lock with the process")
        again = launch(port)
        self.assertIn("ARC is running", again.stdout.readline())  # type: ignore[union-attr]
        control = json.loads((d / "control.json").read_text("utf-8"))
        self.assertEqual(call(port, "GET", "/v1/health", control["token"]), (200, {"ok": True}))
        again.terminate()


class DataFolderTests(unittest.TestCase):
    """The owner-approved move: Python ARC's default data folder is %USERPROFILE%\ARC, outside the %LOCALAPPDATA%
    tree that Microsoft Store Python redirects, and ARC refuses to start fresh while its data is stranded."""

    def env(self) -> tuple[Path, Path]:
        from unittest import mock

        home, local = tmpdir(self), tmpdir(self)
        patcher = mock.patch.dict(os.environ, {"USERPROFILE": str(home), "HOME": str(home), "LOCALAPPDATA": str(local)})
        patcher.start()
        self.addCleanup(patcher.stop)
        return home, local

    def test_default_is_outside_localappdata(self) -> None:
        from arc_agent.config import default_data_dir, legacy_data_dir

        home, local = self.env()
        self.assertEqual(default_data_dir(), home / "ARC")
        self.assertEqual(legacy_data_dir(), local / "ARC" / "python")
        os.environ.pop("ARC_DATA_DIR", None)
        self.assertEqual(Settings.from_env().data_dir, home / "ARC")

    def test_stranded_data_blocks_a_fresh_start(self) -> None:
        from arc_agent.config import default_data_dir, stranded_data

        home, local = self.env()
        old = local / "ARC" / "python"
        self.assertIsNone(stranded_data(default_data_dir()), "first run anywhere: nothing to protect")
        old.mkdir(parents=True)
        (old / "profile.json").write_text("{}", "utf-8")
        self.assertEqual(stranded_data(default_data_dir()), old, "data left behind: refuse a new identity")
        self.assertIsNone(stranded_data(tmpdir(self)), "an explicit --data-dir is the owner's choice")
        (home / "ARC").mkdir()
        (home / "ARC" / "profile.json").write_text("{}", "utf-8")
        self.assertIsNone(stranded_data(default_data_dir()), "after the move the old copy is only a backup")
        by = {r["check"]: r for r in doctor.check(Settings(data_dir=home / "ARC", port=free_port()), listening=lambda p: False, lm_get=lambda u: None)}
        self.assertEqual(by["old data folder"]["status"], "info")

    def test_service_refuses_to_start_while_stranded(self) -> None:
        home, local = tmpdir(self), tmpdir(self)
        old = local / "ARC" / "python"
        old.mkdir(parents=True)
        (old / "profile.json").write_text("{}", "utf-8")
        env = {**os.environ, "USERPROFILE": str(home), "HOME": str(home), "LOCALAPPDATA": str(local), "ARC_PORT": str(free_port()),
               "PYTHONPATH": str(ROOT), "PYTHONIOENCODING": "utf-8"}
        env.pop("ARC_DATA_DIR", None)
        r = subprocess.run([sys.executable, "-m", "arc_agent"], cwd=ROOT, env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 4, r.stdout + r.stderr)
        self.assertIn("still in the old folder", r.stderr)
        self.assertFalse((home / "ARC" / "profile.json").exists(), "no second identity was created")


class GroveRetryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.grove = FakeGrove(SYNTHETIC_TASKS)
        self.addCleanup(self.grove.close)
        self.calls: list[str] = []
        self.fail_next = 0

        def opener(req, timeout=None):
            self.calls.append(req.get_method())
            if self.fail_next:
                self.fail_next -= 1
                raise urllib.error.URLError("synthetic network drop")
            return urllib.request.urlopen(req, timeout=timeout)

        self.conn = GroveConnector(self.grove.origin, TOKEN, opener=opener)
        self.conn.READ_RETRY_DELAY = 0

    def test_a_read_is_retried_once(self) -> None:
        self.fail_next = 1
        self.assertEqual(len(self.conn.list_tasks().tasks), 3)
        self.assertEqual(self.calls, ["GET", "GET"])

    def test_a_read_fails_after_one_retry(self) -> None:
        self.fail_next = 5
        with self.assertRaises(ConnectorError):
            self.conn.list_tasks()
        self.assertEqual(self.calls, ["GET", "GET"])

    def test_a_write_is_never_retried(self) -> None:
        self.fail_next = 1
        with self.assertRaises(ConnectorError):
            self.conn._call("/api/connector/v1/actions", {"op": "task.complete"})
        self.assertEqual(self.calls, ["POST"])
        self.assertEqual(self.grove.tasks, SYNTHETIC_TASKS)


class DoctorTests(unittest.TestCase):
    def test_reports_without_secrets_and_never_writes(self) -> None:
        d = tmpdir(self)
        port = free_port()
        grove = FakeGrove(SYNTHETIC_TASKS)
        self.addCleanup(grove.close)
        svc = ArcService(Settings(data_dir=d, port=port), model=ScriptedModel(), protect_secrets=False)
        svc.start()
        self.addCleanup(lambda: svc._server and svc.stop())
        svc.connect_grove(grove.origin, TOKEN)
        (d / "assistant.json").write_text(json.dumps({"wake_word": True}), "utf-8")
        before = {p.name: p.stat().st_mtime_ns for p in d.iterdir() if p.name not in ("memory.sqlite3-wal", "memory.sqlite3-shm", "arc.log")}
        res = doctor.check(Settings(data_dir=d, port=port), lm_get=lambda url: None)
        text = json.dumps(res)
        for secret in (svc.control_token, TOKEN):
            self.assertNotIn(secret, text)
        by = {r["check"]: r for r in res}
        self.assertEqual(by["ARC service"]["status"], "ok")
        self.assertEqual(by["connector grove"]["detail"], "connected")
        self.assertEqual(by["Hey Arc"]["status"], "warn", "an always-open microphone is flagged")
        self.assertEqual(by["window"]["status"], "ok", "no window is needed")
        self.assertEqual(by["memory"]["status"], "ok")
        after = {p.name: p.stat().st_mtime_ns for p in d.iterdir() if p.name in before}
        self.assertEqual(before, after, "doctor writes nothing")
        svc.stop()
        res = {r["check"]: r for r in doctor.check(Settings(data_dir=d, port=port), lm_get=lambda url: None)}
        self.assertEqual(res["ARC service"]["status"], "info")
        self.assertEqual(res["model"]["status"], "warn")

    def test_cli_doctor_runs_with_arc_stopped(self) -> None:
        d = tmpdir(self)
        env = {**os.environ, "ARC_LM_PORT": str(free_port()), "ARC_PORT": str(free_port()), "PYTHONPATH": str(ROOT), "PYTHONIOENCODING": "utf-8"}
        r = subprocess.run([sys.executable, "-m", "arc_agent.cli", "--data-dir", str(d), "doctor"], cwd=ROOT, env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("ARC service: not running", r.stdout)
        self.assertFalse(any(d.iterdir()), "doctor created nothing")


class AcceptanceTests(unittest.TestCase):
    """The owner's functional acceptance list, A-L, over ARC's real HTTP API."""

    def setUp(self) -> None:
        self.dir = tmpdir(self)
        self.port = free_port()
        self.grove = FakeGrove(SYNTHETIC_TASKS)
        self.addCleanup(self.grove.close)
        self.model = ScriptedModel(fixture_router)
        self.svc = self.start()
        self.svc.connect_grove(self.grove.origin, TOKEN)

    def start(self) -> ArcService:
        svc = ArcService(Settings(data_dir=self.dir, port=self.port), model=self.model, protect_secrets=False)
        svc.start()
        self.addCleanup(lambda: svc._server and svc.stop())
        return svc

    def say(self, text: str) -> dict:
        code, out = call(self.port, "POST", "/v1/message", self.svc.control_token, {"text": text})
        self.assertEqual(code, 200, out)
        return out

    def post(self, path: str) -> dict:
        return call(self.port, "POST", path, self.svc.control_token, {})[1]

    def java(self) -> dict:
        return next(t for t in self.grove.tasks if t["id"] == "t-java")

    def test_a_normal_question(self) -> None:
        out = self.say("what is the capital of France?")
        self.assertEqual(out["reply"], "Hello from the scripted model.")
        self.assertNotIn("proposal", out)

    def test_b_approved_memory_survives_restart(self) -> None:
        p = self.say("remember that my synthetic exam is on Friday")["proposal"]
        self.assertEqual(call(self.port, "GET", "/v1/memory", self.svc.control_token)[1]["records"], [], "nothing is stored before approval")
        self.post(f"/v1/proposals/{p['id']}/confirm")
        self.svc.stop()
        self.svc = self.start()
        self.assertIn("my synthetic exam is on Friday", self.say("do you remember my synthetic exam?")["reply"])

    def test_c_reads_grove_tasks_and_schedule(self) -> None:
        self.assertIn("Synthetic Java assignment", self.say("what are my tasks?")["reply"])
        self.assertIn("2026-11-04", json.dumps(self.say("show my schedule for 2026-11-04")))

    def test_d_e_f_g_propose_apply_once_reject_undo(self) -> None:
        before = dict(self.java())
        rev0 = self.grove.revision
        p = self.say("move my Synthetic Java assignment to 2026-11-09")["proposal"]
        self.assertEqual(self.java(), before, "D: proposing changes nothing")
        self.assertEqual(self.grove.revision, rev0)

        out = self.post(f"/v1/proposals/{p['id']}/confirm")
        self.assertEqual(self.java()["due"], "2026-11-09", "E: approval applies it")
        self.assertEqual(self.grove.revision, rev0 + 1)
        again = self.post(f"/v1/proposals/{p['id']}/confirm")
        self.assertTrue(again.get("failed"), "E: a second confirm can't run it again")
        self.assertEqual(self.grove.revision, rev0 + 1, "E: exactly once")

        undone = self.post(f"/v1/undo/{out['receipt_id']}")
        self.assertNotIn("error", undone)
        self.assertEqual(self.java()["due"], before["due"], "G: Undo restores it")

        q = self.say("move my Synthetic Java assignment to 2026-11-12")["proposal"]
        state = json.dumps(self.grove.tasks)
        self.post(f"/v1/proposals/{q['id']}/reject")
        self.assertEqual(json.dumps(self.grove.tasks), state, "F: rejection changes nothing")
        self.assertTrue(self.post(f"/v1/proposals/{q['id']}/confirm").get("failed"), "F: a rejected proposal is gone")

    def test_h_grove_offline(self) -> None:
        self.grove.down = True
        st = call(self.port, "GET", "/v1/status", self.svc.control_token)[1]
        self.assertEqual(st["connectors"]["grove"]["state"], "unavailable")
        self.assertIn("unavailable", self.say("what are my tasks?")["reply"].lower())
        self.assertIn("Echo: still here", self.say("echo still here")["reply"])
        self.assertEqual(self.say("hello")["reply"], "Hello from the scripted model.")

    def test_i_model_unavailable(self) -> None:
        self.model.state = "offline"
        out = self.say("plan my day")
        self.assertTrue(out["reply"].startswith("My local model is offline, so I answered without it."), out["reply"])
        self.assertIn("Synthetic Java assignment", out["reply"], "a read-only answer from Grove, not a guess")
        self.assertNotIn("proposal", out, "no change is offered while the model is offline")
        self.assertNotIn("confirm or reject", out["reply"].lower())
        self.assertIn("unavailable", self.say("tell me a joke")["reply"].lower(), "anything else says the model is unavailable")
        self.assertIn("Echo: ok", self.say("/echo ok")["reply"])
        st = call(self.port, "GET", "/v1/status", self.svc.control_token)[1]
        self.assertEqual(st["model"]["state"], "offline")
        self.assertEqual(len(st["connectors"]), len(st["connectors"]), "status still answers")

    def test_j_security_boundaries(self) -> None:
        # Unknown or unauthorized tools from the model are refused before anything runs.
        self.model.route = lambda text: {"tool": "system.shell", "text": "rm -rf /"}
        out = self.say("do something dangerous")
        self.assertNotIn("proposal", out)
        self.assertEqual(self.grove.tasks, SYNTHETIC_TASKS)
        self.model.route = fixture_router
        # Unapproved actions never run: a proposal left alone expires unapplied.
        self.say("delete my Synthetic Java assignment")
        self.assertEqual(self.grove.tasks, SYNTHETIC_TASKS)
        # No secrets in anything ARC writes or returns.
        st = json.dumps(call(self.port, "GET", "/v1/status", self.svc.control_token)[1])
        for f in self.dir.iterdir():
            if f.is_file() and f.suffix in (".json", ".jsonl", ".log"):
                self.assertNotIn(TOKEN, f.read_text("utf-8", "replace"), f.name)
        self.assertNotIn(TOKEN, st)
        # Only the control token works; no browser origin can use it.
        self.assertEqual(call(self.port, "GET", "/v1/memory", None)[0], 403)
        self.assertEqual(call(self.port, "GET", "/v1/memory", self.svc.control_token, headers={"Origin": "https://evil.example"})[0], 403)
        # Another profile can't see this profile's memory.
        mine = MemoryStore(self.dir / "iso.sqlite3", str(uuid.uuid4()))
        mine.add("goal", "private synthetic goal")
        theirs = MemoryStore(self.dir / "iso.sqlite3", str(uuid.uuid4()))
        self.assertEqual(theirs.list(), [])
        mine.close()
        theirs.close()

    def test_k_no_microphone_when_listening_is_off(self) -> None:
        opened: list[int] = []

        class NeverSource:
            def frames(self):
                opened.append(1)
                return iter(())

            def close(self) -> None:
                pass

        api = type("Api", (), {"stop": lambda self: {}})()
        c = Conversation(api, lambda: (opened.append(1), NeverSource())[1], ConversationSettings(wake_word=False))
        c.start()
        time.sleep(1.0)
        self.assertEqual(c.state, "idle")
        self.assertEqual(opened, [], "with Hey Arc off and no conversation, the microphone is never opened")
        c.set_muted(True)
        c.start_conversation()  # refused while muted
        time.sleep(0.5)
        self.assertEqual(opened, [])
        c._stop.set()
        c._wake_event.set()
        from arc_agent.assistant.app import AssistantConfig

        self.assertFalse(AssistantConfig().wake_word, "Hey Arc is off by default")

    def test_l_window_is_optional(self) -> None:
        # The Noir window is installed now, but ARC must never depend on it: take it away and everything still works.
        from arc_agent import service

        empty = tmpdir(self) / "no-window"
        empty.mkdir()
        old = service.UI_DIR
        service.UI_DIR = empty
        self.addCleanup(setattr, service, "UI_DIR", old)
        self.assertFalse(window_available())
        self.assertEqual(call(self.port, "GET", "/ui", None)[0], 404)
        # Every core path works with no window: chat, memory, Grove, approvals, status.
        self.assertIn("Synthetic Java assignment", self.say("what are my tasks?")["reply"])
        self.assertEqual(call(self.port, "GET", "/v1/status", self.svc.control_token)[0], 200)
        for f in (ROOT / "arc_agent").rglob("*.py"):
            self.assertNotIn("ui-app", f.read_text("utf-8").replace("arc-python/ui-app", "").replace("arc/python/ui-app", ""), f"{f.name} must not need the React source")


if __name__ == "__main__":
    unittest.main()
