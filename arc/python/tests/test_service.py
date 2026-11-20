"""The ARC service as a process boundary: start/stop, loopback-only access
with a control token, persistence across restarts, Grove connect/disconnect,
and coexistence with the Node companion (43177) and Node ARC (43190)."""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from arc_agent.config import Settings
from arc_agent.service import ArcService

from .fakes import SYNTHETIC_TASKS, TOKEN, FakeGrove, ScriptedModel, free_port
from .test_grove import router

ROOT = Path(__file__).resolve().parents[1]


def call(port: int, method: str, path: str, token: str | None, body: dict | None = None, headers: dict | None = None):
    h = {"Content-Type": "application/json", **(headers or {})}
    if token:
        h["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", json.dumps(body).encode() if body is not None else None, h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


class ServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.port = free_port()

    def start(self) -> ArcService:
        svc = ArcService(Settings(data_dir=self.dir, port=self.port), model=ScriptedModel(router), protect_secrets=False)
        svc.start()
        self.addCleanup(lambda: svc._server and svc.stop())
        return svc

    def test_access_control(self) -> None:
        svc = self.start()
        t = svc.control_token
        self.assertEqual(call(self.port, "GET", "/v1/health", t), (200, {"ok": True}))
        self.assertEqual(call(self.port, "GET", "/v1/health", None)[0], 403)
        self.assertEqual(call(self.port, "GET", "/v1/health", "wrong")[0], 403)
        self.assertEqual(call(self.port, "GET", "/v1/health", t, headers={"Origin": "https://evil.example"})[0], 403)
        self.assertEqual(call(self.port, "GET", "/v1/health", t, headers={"Host": "evil.example"})[0], 403)
        self.assertEqual(call(self.port, "POST", "/v1/message", t, {"text": "x" * 25000})[0], 400)
        self.assertEqual(call(self.port, "GET", "/v1/nope", t)[0], 404)
        control = json.loads((self.dir / "control.json").read_text())
        self.assertEqual(control["port"], self.port)

    def test_vertical_slice_and_restart(self) -> None:
        svc = self.start()
        t = svc.control_token
        st = call(self.port, "GET", "/v1/status", t)[1]
        self.assertEqual(st["connectors"]["grove"]["state"], "not-connected")
        self.assertIn("Echo: ping", call(self.port, "POST", "/v1/message", t, {"text": "echo ping"})[1]["reply"])
        r = call(self.port, "POST", "/v1/message", t, {"text": "remember the synthetic demo is on Friday"})[1]
        self.assertEqual(call(self.port, "POST", f"/v1/proposals/{r['proposal']['id']}/confirm", t, {})[0], 200)
        profile = svc.profile.profile_id
        svc.stop()
        self.assertFalse((self.dir / "control.json").exists())

        svc = self.start()
        self.assertEqual(svc.profile.profile_id, profile)
        records = call(self.port, "GET", "/v1/memory", svc.control_token)[1]["records"]
        self.assertEqual([r["text"] for r in records], ["the synthetic demo is on Friday"])
        code, out = call(self.port, "DELETE", f"/v1/memory/{records[0]['id']}", svc.control_token, {})
        self.assertEqual((code, out), (200, {"removed": True}))

    def test_grove_connect_restart_disconnect(self) -> None:
        grove = FakeGrove(SYNTHETIC_TASKS)
        self.addCleanup(grove.close)
        svc = self.start()
        code, _ = call(self.port, "POST", "/v1/connectors/grove", svc.control_token, {"base_url": grove.origin, "token": "nope"})
        self.assertEqual(code, 400)
        code, out = call(self.port, "POST", "/v1/connectors/grove", svc.control_token, {"base_url": grove.origin, "token": TOKEN})
        self.assertEqual(out["grove"]["state"], "connected")
        self.assertNotIn(TOKEN, (self.dir / "connectors.json").read_text())
        svc.stop()
        svc = self.start()
        r = call(self.port, "POST", "/v1/message", svc.control_token, {"text": "what are my tasks?"})[1]
        self.assertIn("Synthetic Java assignment", r["reply"])
        grove.down = True
        self.assertEqual(call(self.port, "GET", "/v1/status", svc.control_token)[1]["connectors"]["grove"]["state"], "unavailable")
        self.assertIn("Echo", call(self.port, "POST", "/v1/message", svc.control_token, {"text": "echo up"})[1]["reply"])
        call(self.port, "DELETE", "/v1/connectors/grove", svc.control_token, {})
        self.assertEqual(svc.secrets.get("grove"), None)
        grove.down = False
        self.assertEqual(grove.tasks, SYNTHETIC_TASKS, "Grove works on its own and ARC changed nothing unconfirmed")

    def test_port_in_use_fails_cleanly(self) -> None:
        with socket.socket() as s:
            s.bind(("127.0.0.1", self.port))
            s.listen()
            svc = ArcService(Settings(data_dir=self.dir, port=self.port), model=ScriptedModel(), protect_secrets=False)
            with self.assertRaises(OSError):
                svc.start()
            svc.memory.close()


class ProcessTests(unittest.TestCase):
    """Runs `python -m arc_agent` as a real process, then the CLI against it."""

    def test_process_start_cli_and_shutdown(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        port = free_port()
        env = {**os.environ, "ARC_LM_PORT": str(free_port()), "PYTHONPATH": str(ROOT), "PYTHONIOENCODING": "utf-8"}
        env.pop("ARC_DATA_DIR", None)
        proc = subprocess.Popen(
            [sys.executable, "-m", "arc_agent", "--data-dir", tmp.name, "--port", str(port)],
            cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0),
        )
        self.addCleanup(proc.stdout.close)
        self.addCleanup(lambda: proc.poll() is None and proc.kill())
        line = proc.stdout.readline()
        if "ARC is running" not in line:
            proc.kill()
            self.fail(line + proc.stdout.read())
        self.assertIn(f"ARC is running on 127.0.0.1:{port}", line)
        cli = lambda *a: subprocess.run([sys.executable, "-m", "arc_agent.cli", "--data-dir", tmp.name, *a], cwd=ROOT, env=env, capture_output=True, text=True, timeout=30)
        self.assertIn("Echo: from the cli", cli("/echo", "from", "the", "cli").stdout)
        # LM Studio is deliberately absent on this port: ARC degrades, not crashes.
        self.assertIn("model is offline, so I answered without it", cli("plan my day").stdout)  # read-only fallback (P8)
        self.assertIn("model is unavailable", cli("tell me a joke").stdout)
        self.assertIn('"state": "offline"', cli("status").stdout)
        proc.terminate()
        proc.wait(10)
        self.assertNotEqual(proc.returncode, None)


class CoexistenceTests(unittest.TestCase):
    def test_reserved_ports_untouched(self) -> None:
        for port in (43177, 43190):
            with self.assertRaises(ValueError):
                Settings(port=port)

    def test_live_companion_still_answers(self) -> None:
        """If the real Node companion is running on 43177, Python ARC never
        binds it and the companion keeps answering (it refuses unauthenticated
        callers with 403, which proves it is alive)."""
        try:
            with urllib.request.urlopen("http://127.0.0.1:43177/health", timeout=3) as r:
                code = r.status
        except urllib.error.HTTPError as e:
            code = e.code
        except OSError:
            self.skipTest("companion not running on 43177")
        self.assertIn(code, (200, 401, 403, 404))


if __name__ == "__main__":
    unittest.main()
