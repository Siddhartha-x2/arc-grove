"""Python ARC against a REAL local Grove dev server through Grove's connector
API only (`npx vinext dev --port 3000`). Opt-in with
ARC_GROVE_TEST_ORIGIN=http://localhost:3000. Uses two disposable @grove.test
accounts in LOCAL D1 with synthetic tasks and deletes them afterwards, the same
recipe as scripts/check-arc-grove-connector.mjs. Never touches production."""

from __future__ import annotations

import json
import os
import secrets
import subprocess
import tempfile
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.parse import urlparse

from arc_agent.config import Settings
from arc_agent.scheduler import zone
from arc_agent.service import ArcService

from .fakes import free_port
from .test_grove import router
from .fakes import ScriptedModel

ORIGIN = os.environ.get("ARC_GROVE_TEST_ORIGIN", "")
REPO = Path(__file__).resolve().parents[2]
ALL = ["tasks:read", "tasks:write", "tasks:delete", "schedule:read", "schedule:write", "focus:read"]


def ist(days: int = 0) -> str:
    return (datetime.now(zone("Asia/Kolkata")) + timedelta(days=days)).date().isoformat()


class GroveAccount:
    def __init__(self, label: str) -> None:
        self.email = f"arc-python-{label}-{secrets.token_hex(6)}@grove.test"
        self.label = label
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

    def req(self, method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
        headers = {"Content-Type": "application/json"} if body is not None else {}
        if method != "GET":
            headers["Origin"] = ORIGIN
        r = urllib.request.Request(ORIGIN + path, json.dumps(body).encode() if body is not None else None, headers, method=method)
        try:
            with self.opener.open(r, timeout=60) as res:
                return res.status, json.loads(res.read() or b"{}")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")

    def setup(self) -> None:
        code, out = self.req("POST", "/api/auth/sign-up/email", {"email": self.email, "password": secrets.token_urlsafe(24), "name": "ARC Python QA"})
        assert code == 200, out
        planner = self.planner()
        state = planner["state"]
        state["tasks"] = [
            {"id": f"{self.label}-java", "title": f"Synthetic {self.label} Java assignment", "subject": "Java", "due": ist(0), "priority": "high", "done": False},
            {"id": f"{self.label}-portfolio", "title": f"Synthetic {self.label} portfolio research", "subject": "Projects", "due": ist(3), "priority": "low", "done": False},
        ]
        code, out = self.req("PUT", "/api/planner", {"state": state, "revision": planner["revision"]})
        assert code == 200, out

    def planner(self) -> dict:
        return self.req("GET", "/api/planner")[1]

    def task(self, tid: str) -> dict:
        return next(t for t in self.planner()["state"]["tasks"] if t["id"] == tid)


@unittest.skipUnless(ORIGIN, "set ARC_GROVE_TEST_ORIGIN=http://localhost:3000 with a local Grove dev server")
class LiveGroveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        assert urlparse(ORIGIN).hostname in ("localhost", "127.0.0.1"), "local Grove only"
        cls.accounts = [GroveAccount("a"), GroveAccount("b")]
        try:
            for a in cls.accounts:
                a.setup()
        except Exception:
            cls.cleanup()
            raise

    @classmethod
    def tearDownClass(cls) -> None:
        cls.cleanup()

    @classmethod
    def cleanup(cls) -> None:
        emails = ",".join(f"'{a.email}'" for a in cls.accounts)
        sql = (
            f"DELETE FROM planners WHERE user_id IN (SELECT 'grove:' || id FROM grove_user WHERE email IN ({emails}) AND name='ARC Python QA'); "
            f"DELETE FROM grove_user WHERE email IN ({emails}) AND name='ARC Python QA'"
        )
        r = subprocess.run(
            ["node", "--require", "../esbuild-local-fs.cjs", "node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "--local", "--config", "wrangler.jsonc", "--command", sql],
            cwd=REPO, capture_output=True, text=True, encoding="utf-8", errors="replace", env={**os.environ, "WRANGLER_WRITE_LOGS": "false"}, timeout=180,
        )
        print(f"\n  [cleanup] local D1 disposable accounts removed: exit {r.returncode}")

    def test_python_arc_with_real_grove(self) -> None:
        a, b = self.accounts
        code, issued = a.req("POST", "/api/connector/token", {"scopes": ALL})
        self.assertEqual(code, 200, issued)
        token = issued["token"]

        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        port = free_port()
        model = ScriptedModel(router) if os.environ.get("ARC_REAL_MODEL") != "1" else None
        svc = ArcService(Settings(data_dir=Path(tmp.name), port=port), model=model)
        svc.start()
        self.addCleanup(lambda: svc._server and svc.stop())
        st = svc.connect_grove(ORIGIN, token)
        self.assertEqual(st["state"], "connected")

        r = svc.agent.handle("what are my tasks?")
        self.assertIn("Synthetic a Java assignment", r["reply"])
        self.assertNotIn("Synthetic b", r["reply"], "only the authorizing account")

        # This router (or the real model) proposes moving the task to a later date.
        r = svc.agent.handle("move my java assignment to tomorrow")
        self.assertIn("proposal", r, r)
        self.assertEqual(a.task("a-java")["due"], ist(0), "nothing changes before confirm")
        target = r["proposal"]["preview"]["after"]["due"]
        out = svc.approvals.confirm(r["proposal"]["id"])
        self.assertNotIn("failed", out, out)
        self.assertEqual(a.task("a-java")["due"], target)
        self.assertEqual(b.task("b-java")["due"], ist(0), "the other account is untouched")
        receipt = out["receipt_id"]

        # A stale proposal is refused by Grove's expected-state check.
        r = svc.agent.handle("move my portfolio research to tomorrow")
        p = a.planner()
        next(t for t in p["state"]["tasks"] if t["id"] == "a-portfolio")["title"] = "Synthetic a portfolio research (edited in Grove)"
        self.assertEqual(a.req("PUT", "/api/planner", {"state": p["state"], "revision": p["revision"]})[0], 200)
        out = svc.approvals.confirm(r["proposal"]["id"])
        self.assertTrue(out.get("failed"), out)
        self.assertEqual(a.task("a-portfolio")["due"], ist(3))

        # Undo through the connector restores the task.
        svc.connectors.get("grove").undo(receipt)
        self.assertEqual(a.task("a-java")["due"], ist(0))

        # Revoking the key in Grove: ARC reports it and keeps working.
        self.assertIn(a.req("DELETE", "/api/connector/token")[0], (200, 204))
        self.assertEqual(svc.status()["connectors"]["grove"]["state"], "unauthorized")
        self.assertIn("Echo: alive", svc.agent.handle("/echo alive")["reply"])

        # Grove with ARC stopped: Grove keeps working on its own.
        svc.stop()
        p = a.planner()
        self.assertEqual(a.req("PUT", "/api/planner", {"state": p["state"], "revision": p["revision"]})[0], 200)


if __name__ == "__main__":
    unittest.main()
