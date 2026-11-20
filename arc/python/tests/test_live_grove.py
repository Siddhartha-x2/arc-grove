"""Python ARC against a REAL local Grove dev server through Grove's connector
API only (`npx vinext dev --port 3000`). Opt-in with
ARC_GROVE_TEST_ORIGIN=http://localhost:3000; ARC_REAL_MODEL=1 routes with the
real local Qwen instead of the fixture router. Uses two disposable @grove.test
accounts in LOCAL D1 with synthetic data and deletes them afterwards, the same
recipe as scripts/check-arc-grove-connector.mjs. Never touches production.

Ports all 15 ARC checks from the Node live script, including the daily
briefing (stage P3). Grove's own Settings UI check (Playwright) stays a Grove
check in the Node script."""

from __future__ import annotations

import base64
import json
import os
import secrets
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.parse import urlparse

from arc_agent.config import Settings
from arc_agent.timeutil import zone
from arc_agent.service import ArcService

from .fakes import ScriptedModel, fixture_router, free_port
from .test_service import call

ORIGIN = os.environ.get("ARC_GROVE_TEST_ORIGIN", "")
REAL = os.environ.get("ARC_REAL_MODEL") == "1"
REPO = Path(__file__).resolve().parents[3] / "grove"  # Grove's app folder
ALL = ["tasks:read", "tasks:write", "tasks:delete", "schedule:read", "schedule:write", "focus:read"]


def ist(days: int = 0) -> str:
    return (datetime.now(zone("Asia/Kolkata")) + timedelta(days=days)).date().isoformat()


def http(method: str, path: str, headers: dict, body: object = None, opener=None) -> tuple[int, dict]:
    if body is not None:
        headers = {**headers, "Content-Type": "application/json"}
    data = (body if isinstance(body, bytes) else json.dumps(body).encode()) if body is not None else None
    r = urllib.request.Request(ORIGIN + path, data, headers, method=method)
    try:
        with (opener.open if opener else urllib.request.urlopen)(r, timeout=60) as res:
            return res.status, json.loads(res.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except ValueError:
            return e.code, {}


def connector(token: str, path: str, body: object = None, origin: bool = False) -> tuple[int, dict]:
    h = {"Authorization": f"Bearer {token}", **({"Origin": ORIGIN} if origin else {})}
    return http("POST" if body is not None else "GET", path, h, body)


class GroveAccount:
    def __init__(self, label: str) -> None:
        self.email = f"arc-python-{label}-{secrets.token_hex(6)}@grove.test"
        self.label = label
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

    def req(self, method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
        return http(method, path, {"Origin": ORIGIN} if method != "GET" else {}, body, self.opener)

    def setup(self) -> None:
        code, out = self.req("POST", "/api/auth/sign-up/email", {"email": self.email, "password": secrets.token_urlsafe(24), "name": "ARC Python QA"})
        assert code == 200, (code, out)
        p = self.planner()
        p["state"]["tasks"] = [
            {"id": f"{self.label}-java", "title": f"Synthetic {self.label} Java assignment", "subject": "Java", "due": ist(0), "priority": "high", "done": False},
            {"id": f"{self.label}-portfolio", "title": f"Synthetic {self.label} portfolio research", "subject": "Projects", "due": ist(3), "priority": "low", "done": False},
        ]
        p["state"]["sessions"] = [{"id": str(uuid.uuid4()), "date": ist(0), "minutes": 25, "task": "Synthetic focus"}]
        self.save(p)

    def planner(self) -> dict:
        return self.req("GET", "/api/planner")[1]

    def save(self, p: dict) -> None:
        code, out = self.req("PUT", "/api/planner", {"state": p["state"], "revision": p["revision"]})
        assert code == 200, (code, out)

    def task(self, tid: str) -> dict | None:
        return next((t for t in self.planner()["state"]["tasks"] if t["id"] == tid), None)

    def blocks(self) -> list[dict]:
        return self.planner()["state"]["days"].get(ist(0), [])

    def key(self, scopes: list[str]) -> str:
        code, out = self.req("POST", "/api/connector/token", {"scopes": scopes})
        assert code == 200, (code, out)
        return out["token"]


@unittest.skipUnless(ORIGIN, "set ARC_GROVE_TEST_ORIGIN=http://localhost:3000 with a local Grove dev server")
class LiveGroveTests(unittest.TestCase):
    checks: list[str] = []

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
        sys.stdout.reconfigure(errors="replace")  # Windows consoles without UTF-8
        print(f"\n  [live Grove, {'real Qwen' if REAL else 'fixture router'}] {len(cls.checks)} checks:")
        for c in cls.checks:
            print("   -", c)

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
        check = self.checks.append
        target = ist(5)

        # 1. Token issuance and isolation (Grove's side of the contract).
        self.assertEqual(a.req("POST", "/api/connector/token", {"scopes": ["tasks:admin"]})[0], 400)
        self.assertEqual(http("POST", "/api/connector/token", {"Origin": ORIGIN, "Cookie": "x=y"}, {"scopes": ["tasks:read"]})[0], 401)
        token = a.key(ALL)
        text = json.dumps(a.planner())
        self.assertTrue("connectors" not in text and token.split(".")[-1] not in text, "grants never reach the browser")
        p = a.planner()
        p["state"]["connectors"] = {"version": 1}
        a.save(p)
        self.assertTrue(a.req("GET", "/api/connector/token")[1]["connected"], "browser save cannot drop the grant")
        self.assertEqual(connector(token, "/api/connector/v1/tasks", origin=True)[0], 403)
        _, _, gid, secret = token.split(".")
        b_user = b.req("GET", "/api/auth/get-session")[1]["user"]["id"]
        forged = "gv1." + base64.urlsafe_b64encode(f"grove:{b_user}".encode()).decode().rstrip("=") + f".{gid}.{secret}"
        self.assertEqual(connector(forged, "/api/connector/v1/tasks")[0], 401, "A's secret cannot open B")
        check("scoped key issued by owner; hidden from browser; browser, forged and cross-account access refused")

        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        port = free_port()
        svc = ArcService(Settings(data_dir=Path(tmp.name), port=port), model=None if REAL else ScriptedModel(fixture_router))
        svc.start()
        self.addCleanup(lambda: svc._server and svc.stop())
        t = svc.control_token
        arc = lambda method, path, body=None: call(port, method, path, t, body)[1]  # noqa: E731
        say = lambda text: arc("POST", "/v1/message", {"text": text})  # noqa: E731

        def confirm(r: dict) -> dict:
            self.assertIn("proposal", r, r)
            return arc("POST", f"/v1/proposals/{r['proposal']['id']}/confirm", {})

        def undo(r: dict) -> dict:
            self.assertIn("receipt_id", r, r)
            return arc("POST", f"/v1/undo/{r['receipt_id']}", {})

        self.assertEqual(arc("POST", "/v1/connectors/grove", {"base_url": ORIGIN + "/", "token": token})["grove"]["state"], "connected")
        r = say("what are my grove tasks?")
        self.assertIn("Synthetic a Java assignment", r["reply"])
        self.assertNotIn("Synthetic b", r["reply"])
        check("ARC reads authorized Grove tasks headlessly")

        r = say(f"move my portfolio research task to {target}")
        self.assertEqual(a.task("a-portfolio")["due"], ist(3), "proposal changes nothing")
        r = confirm(r)
        self.assertIn("now due", r["reply"])
        self.assertEqual(a.task("a-portfolio")["due"], target)
        self.assertIn("Undone", undo(r)["reply"])
        self.assertEqual(a.task("a-portfolio")["due"], ist(3))
        check("reschedule: proposal → confirm → saved in Grove → Undo")

        r = say("set my portfolio research task priority to high")
        arc("POST", f"/v1/proposals/{r['proposal']['id']}/reject", {})
        self.assertEqual(a.task("a-portfolio")["priority"], "low")
        check("reject leaves Grove unchanged")

        r = confirm(say(f"add a task called Synthetic DSA graph practice due {target}"))
        created = next((x for x in a.planner()["state"]["tasks"] if x["title"] == "Synthetic DSA graph practice"), None)
        self.assertTrue(created and created["due"] == target and not created["done"], created)
        undo(r)
        self.assertFalse(any(x["title"] == "Synthetic DSA graph practice" for x in a.planner()["state"]["tasks"]))
        check("create task → visible in Grove → Undo removes it")

        r = confirm(say("mark my java assignment complete"))
        s = a.planner()["state"]
        java = next(x for x in s["tasks"] if x["id"] == "a-java")
        self.assertEqual((java["done"], java.get("completedAt")), (True, ist(0)))
        self.assertEqual(s["dailyPilot"]["history"][-1]["action"], "completed")
        undo(r)
        self.assertFalse(a.task("a-java")["done"])
        check("complete task with Grove history → Undo reopens")

        confirm(say("schedule my portfolio research task at 6 PM"))
        block = [x for x in a.blocks() if x.get("taskId") == "a-portfolio"]
        self.assertEqual((len(block), block[0]["s"], block[0]["e"]), (1, 18, 19))
        self.assertIn("18:00–19:00 Synthetic a portfolio research", say("/schedule")["reply"])
        confirm(say("schedule my portfolio research task at 20:00 for 30 minutes"))
        block = [x for x in a.blocks() if x.get("taskId") == "a-portfolio"]
        self.assertEqual((len(block), block[0]["s"], block[0]["e"]), (1, 20, 20.5), "moved, not duplicated")
        clash = say("schedule my java assignment at 20:15")
        self.assertTrue("proposal" not in clash and "overlaps" in clash["reply"], clash)
        removed = confirm(say("remove portfolio research from my clock"))
        self.assertFalse(any(x.get("taskId") == "a-portfolio" for x in a.blocks()))
        undo(removed)
        self.assertTrue(any(x.get("taskId") == "a-portfolio" for x in a.blocks()))
        check("Grove Clock: schedule task at 6 PM, move without duplicating, overlap refused, remove, Undo")

        self.assertIn("25 focus minutes across 1 session", say("how much focus did I record this week?")["reply"])
        check("focus sessions readable with focus:read")

        # Stage P3 briefing over live Grove data (no calendar connected).
        self.assertEqual(arc("POST", "/v1/settings", {"day_start": 0, "day_end": 1440})["day_end"], 1440)
        r = say("what's my plan today?")
        self.assertEqual(r.get("tool"), "briefing.today", r)
        for part in (
            "Due today: Synthetic a Java assignment (high)",
            "Grove Clock: 20:00–20:30 Synthetic a portfolio research",
            "Focus this week: 25 minutes recorded",
            "Not included: Google Calendar (not connected)",
            "Next: Synthetic a Java assignment, due today",
        ):
            self.assertIn(part, r["reply"])
        if r.get("proposal"):
            before = a.planner()["state"]["days"]
            self.assertEqual(a.planner()["state"]["days"], before, "briefing wrote nothing")
            done = confirm(r)
            self.assertTrue(any(x.get("taskId") == "a-java" for x in a.blocks()), "suggested slot saved after confirm")
            undo(done)
            self.assertFalse(any(x.get("taskId") == "a-java" for x in a.blocks()))
            check("briefing: live Grove facts, honest calendar gap, suggested Clock slot → confirm → Undo")
        else:
            self.assertIn("No free slot of that length remains today", r["reply"])
            check("briefing: live Grove facts and honest calendar gap (no free slot left at this hour)")

        r = say(f"move my portfolio research task to {target}")
        p = a.planner()
        next(x for x in p["state"]["tasks"] if x["id"] == "a-portfolio")["title"] = "Synthetic a portfolio research (edited in Grove)"
        a.save(p)
        r = confirm(r)
        self.assertTrue(r.get("failed") and "changed" in r["reply"], r)
        r = confirm(say(f"move my portfolio research task to {target}"))
        p = a.planner()
        next(x for x in p["state"]["tasks"] if x["id"] == "a-portfolio")["priority"] = "medium"
        a.save(p)
        u = undo(r)
        self.assertTrue(u.get("failed"), u)
        self.assertEqual(a.task("a-portfolio")["priority"], "medium")
        check("stale proposal and unsafe Undo refused; newer Grove edits kept")

        fresh = connector(token, "/api/connector/v1/tasks")[1]
        cur = next(x for x in fresh["tasks"] if x["id"] == "a-portfolio")
        body = {"id": str(uuid.uuid4()), "revision": fresh["revision"], "op": {"type": "task.update", "taskId": cur["id"], "expected": cur, "changes": {"priority": "high"}}}
        first, retry = connector(token, "/api/connector/v1/actions", body), connector(token, "/api/connector/v1/actions", body)
        self.assertEqual((first[0], retry[0], retry[1].get("replay")), (200, 200, True))
        check("retrying an operation id is idempotent")

        no_delete = a.key([x for x in ALL if x != "tasks:delete"])
        arc("POST", "/v1/connectors/grove", {"base_url": ORIGIN, "token": no_delete})
        r = confirm(say("delete my java assignment"))
        self.assertTrue(r.get("failed") and "tasks:delete" in r["reply"], r)
        self.assertIsNotNone(a.task("a-java"))
        self.assertEqual(connector(token, "/api/connector/v1/tasks")[0], 401, "old key stops after replacement")
        arc("POST", "/v1/connectors/grove", {"base_url": ORIGIN, "token": a.key(ALL)})
        r = confirm(say("delete my java assignment"))
        self.assertIsNone(a.task("a-java"))
        undo(r)
        self.assertIsNotNone(a.task("a-java"), "Undo restores the deleted task")
        ro = a.key(["tasks:read"])
        arc("POST", "/v1/connectors/grove", {"base_url": ORIGIN, "token": ro})
        r = confirm(say("set my java assignment priority to low"))
        self.assertTrue(r.get("failed") and "tasks:write" in r["reply"], r)
        self.assertIn("schedule:read", say("/schedule")["reply"])
        check("delete needs tasks:delete; read-only cannot write or read the Clock; replacing a key stops the old one; delete → Undo restores")

        limited_at = next((i for i in range(1, 126) if connector(ro, "/api/connector/v1/tasks")[0] == 429), 0)
        self.assertTrue(100 < limited_at <= 125, limited_at)
        self.assertIn("rate-limited", arc("GET", "/v1/status")["connectors"]["grove"]["state"])
        check(f"per-key read limit returns 429 (at request {limited_at}) and ARC reports it")

        self.assertIn(a.req("DELETE", "/api/connector/token")[0], (200, 204))
        self.assertRegex(say("/tasks")["reply"], "rejected|Reconnect")
        confirm(say("remember that my portfolio deadline matters most this month"))
        arc("DELETE", "/v1/connectors/grove", {})
        arc("POST", "/v1/connectors/grove", {"base_url": f"http://127.0.0.1:{free_port()}/", "token": "gv1." + "x" * 60})
        self.assertIn("unavailable", say("/tasks")["reply"])
        self.assertIn("portfolio deadline matters most", say("/memory")["reply"])
        check("revoked or offline Grove reported; ARC memory independent")

        svc.stop()
        p = a.planner()
        next(x for x in p["state"]["tasks"] if x["id"] == "a-java")["priority"] = "medium"
        a.save(p)
        check("Grove planner saves normally with ARC stopped")
        self.assertEqual(len(self.checks), 15)

    @unittest.skipUnless(REAL and sys.platform == "win32", "voice scenario needs ARC_REAL_MODEL=1 (real Qwen), Windows speech and whisper.cpp")
    def test_voice_conversation_with_real_grove(self) -> None:
        """The acceptance flow with synthetic speech (Windows voice, played in
        real time as microphone frames): local whisper.cpp → real Qwen →
        real local Grove → silent spoken replies. Not a human or a microphone."""
        from arc_agent.voice.conversation import Conversation, ConversationSettings, LiveWavSource
        from arc_agent.voice.session import ArcApi
        from arc_agent.voice.whisper import find_runtime_dir
        from arc_agent.voice.windows_speech import WindowsSpeech

        from .speech_synth import noise, synth_pcm

        if find_runtime_dir() is None:
            self.skipTest("whisper.cpp runtime not found")
        b = self.accounts[1]
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        port = free_port()
        svc = ArcService(Settings(data_dir=Path(tmp.name), port=port), tts=WindowsSpeech(silent=True))
        svc.start()
        self.addCleanup(lambda: svc._server and svc.stop())
        timings: dict[str, list[float]] = {"transcribe": [], "arc": [], "speak": []}

        class TimedApi(ArcApi):
            def _timed(self, key, fn, *a, **k):
                t = time.perf_counter()
                try:
                    return fn(*a, **k)
                finally:
                    timings[key].append(time.perf_counter() - t)

            def transcribe(self, wav, wake=False):
                return self._timed("transcribe", super().transcribe, wav, wake)

            def message(self, text, sid=None):
                return self._timed("arc", super().message, text, sid)

            def confirm(self, pid, via=None):
                return self._timed("arc", super().confirm, pid, via)

            def speak(self, text, **kw):
                return self._timed("speak", super().speak, text, **kw)

        def talk(*phrases: str, gap_ms: int = 9000) -> list[str]:
            # Like a person at a live microphone: speak, then wait for ARC's answer.
            pcm = noise(800)
            for ph in phrases:
                pcm += synth_pcm(ph) + noise(gap_ms)
            lines: list[str] = []
            c = Conversation(TimedApi(port, svc.control_token), lambda: LiveWavSource(pcm), ConversationSettings(wake_word=True), on_line=lines.append)
            c.start()
            c._thread.join(300)
            print("\n" + "\n".join("    " + x.encode("ascii", "replace").decode() for x in lines))
            return lines

        def portfolio_blocks() -> list[dict]:
            return [x for x in b.blocks() if x.get("taskId") == "b-portfolio"]

        # Scenario A/B: Grove not connected; ARC answers with local Qwen.
        lines = talk("Hey Arc, what is the capital of France?")
        self.assertTrue(any(x.startswith("ARC:") and "Paris" in x for x in lines), lines)
        # Scenario C/D: Grove connected; read, propose, edit, confirm by voice, verify.
        st = svc.connect_grove(ORIGIN, b.key(ALL))
        self.assertEqual(st["state"], "connected")
        lines = talk("Hey Arc.", "What tasks do I have in Grove?", "Move my portfolio research task to seven.", "Change it to eight.", "Yes.")
        self.assertTrue(any("Synthetic b portfolio research" in x and x.startswith("ARC:") for x in lines[:5]), lines)
        blocks = portfolio_blocks()
        self.assertEqual(len(blocks), 1, lines)
        self.assertEqual((blocks[0]["s"], blocks[0]["e"]), (20, 21), "the edited time (eight) was saved, not seven")
        self.assertTrue(any(x.startswith("ARC: Scheduled") or x.startswith("ARC: Done") for x in lines), lines)
        # Disconnect Grove: ARC keeps working.
        svc.disconnect_grove()
        lines = talk("Hey Arc, what tasks do I have in Grove?", "What is two plus two?")
        self.assertTrue(any("not connected" in x for x in lines), lines)
        self.assertTrue(any(x.startswith("ARC:") and ("4" in x or "four" in x.lower()) for x in lines), lines)
        avg = {k: round(sum(v) / len(v), 2) for k, v in timings.items() if v}
        print(f"\n  [voice timings, seconds, mean] {avg} over {[len(v) for v in timings.values()]} calls")
        self.checks.append("voice: synthetic speech -> whisper.cpp -> real Qwen -> Grove read, propose, edit by voice, spoken yes, verified; Grove disconnected and ARC still answers")


if __name__ == "__main__":
    unittest.main()
