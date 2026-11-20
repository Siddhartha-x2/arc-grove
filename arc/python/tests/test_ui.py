"""ARC's window: the page and its security headers, one-time sign-in codes,
window sessions accepted only from ARC's own origin, what a window session may
not do, the live event feed, and opening the window from the assistant."""

from __future__ import annotations

import json
import re
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from arc_agent.config import Settings
from arc_agent.service import ArcService
from arc_agent.ui_support import EventFeed, UiSessions

from .fakes import SYNTHETIC_TASKS, TOKEN, FakeGrove, ScriptedModel, fixture_router, free_port



def stand_in_window(test: unittest.TestCase) -> Path:
    """There is no window design right now: serve a tiny stand-in page so the serving rules can be tested."""
    from arc_agent import service

    tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
    test.addCleanup(tmp.cleanup)
    d = Path(tmp.name)
    (d / "assets").mkdir()
    (d / "index.html").write_text('<!doctype html><script type="module" src="/ui/assets/app.js"></script><link rel="stylesheet" href="/ui/assets/app.css">', "utf-8")
    (d / "assets" / "app.js").write_text("export {};", "utf-8")
    (d / "assets" / "app.css").write_text("body{}", "utf-8")
    (d / "icon.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>", "utf-8")
    old = service.UI_DIR
    service.UI_DIR = d
    test.addCleanup(setattr, service, "UI_DIR", old)
    return d


def req(port: int, method: str, path: str, body=None, headers: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    h = {"Content-Type": "application/json"} if data else {}
    h.update(headers or {})
    r = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data, h, method=method)
    try:
        with urllib.request.urlopen(r, timeout=30) as res:
            raw = res.read()
            return res.status, dict(res.headers), raw
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers or {}), e.read()


class UiSupportTests(unittest.TestCase):
    def test_codes_are_one_time_and_expire(self) -> None:
        clock = [0.0]
        s = UiSessions(now=lambda: clock[0])
        code = s.new_code()
        token = s.exchange(code)
        self.assertTrue(token and s.valid(token))
        self.assertIsNone(s.exchange(code), "a code works once")
        late = s.new_code()
        clock[0] += 61
        self.assertIsNone(s.exchange(late), "codes expire after 60 s")
        clock[0] += 12 * 3600
        self.assertFalse(s.valid(token), "sessions expire")
        self.assertFalse(s.valid("made-up"))

    def test_feed_long_poll(self) -> None:
        f = EventFeed()
        first = f.publish("user", text="hi")
        self.assertEqual([e["id"] for e in f.since(0)], [first])
        threading.Timer(0.2, lambda: f.publish("arc", reply="hello")).start()
        t = time.perf_counter()
        got = f.since(first, wait=5)
        self.assertEqual(got[0]["type"], "arc")
        self.assertLess(time.perf_counter() - t, 3, "a waiting reader wakes on publish")
        self.assertEqual(f.since(f.last_id, wait=0.1), [])


class UiServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.grove = FakeGrove(SYNTHETIC_TASKS)
        self.addCleanup(self.grove.close)
        self.port = free_port()
        self.svc = ArcService(Settings(data_dir=Path(tmp.name), port=self.port), model=ScriptedModel(fixture_router), protect_secrets=False)
        self.svc.start()
        self.addCleanup(self.svc.stop)
        self.svc.connect_grove(self.grove.origin, TOKEN)
        self.origin = f"http://127.0.0.1:{self.port}"
        self.control = {"Authorization": f"Bearer {self.svc.control_token}"}

    def window_token(self) -> str:
        code = json.loads(req(self.port, "POST", "/v1/ui/code", {}, self.control)[2])["code"]
        code_, _, raw = req(self.port, "POST", "/v1/ui/session", {"code": code}, {"Origin": self.origin, "Sec-Fetch-Site": "same-origin"})
        self.assertEqual(code_, 200, raw)
        return json.loads(raw)["token"]

    def ui(self, token: str, extra: dict | None = None) -> dict:
        return {"Authorization": f"Bearer {token}", "Origin": self.origin, "Sec-Fetch-Site": "same-origin", **(extra or {})}

    def test_noir_window_is_installed_and_safe(self) -> None:
        """The Noir window (Instrument Serif + Manrope) is built into ARC and served under the strict CSP."""
        from arc_agent import service

        self.assertTrue(service.window_available())
        code, headers, page = req(self.port, "GET", "/ui")
        self.assertEqual(code, 200)
        self.assertIn("default-src 'none'", headers["Content-Security-Policy"])
        html = page.decode()
        self.assertIsNone(re.search(r"(src|href)=\"https?://", html), "no remote scripts, styles or fonts")
        self.assertNotRegex(html, r"<script>|<style", "no inline script or style")
        assets = [p.name for p in (service.UI_DIR / "assets").iterdir()]
        self.assertTrue(any(n.startswith("instrument-serif") and n.endswith(".woff2") for n in assets), "Instrument Serif ships with ARC")
        self.assertTrue(any(n.startswith("manrope") and n.endswith(".woff2") for n in assets), "Manrope ships with ARC")
        for css in (service.UI_DIR / "assets").glob("*.css"):
            self.assertNotRegex(css.read_text("utf-8"), r"url\(\s*['\"]?https?://|@import\s+url", css.name)
        src = service.UI_DIR.parents[1] / "ui-app" / "src"
        for f in src.rglob("*.ts*"):
            self.assertNotRegex(f.read_text("utf-8"), r"dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|https?://(?!127\.0\.0\.1)", str(f))
        # The window's data routes answer for a window session.
        tok = self.window_token()
        for path in ("/v1/status", "/v1/overview", "/v1/memory", "/v1/activity"):
            self.assertEqual(req(self.port, "GET", path, headers=self.ui(tok))[0], 200, path)

    def test_scene_art_is_listed_and_served_safely(self) -> None:
        folder = self.svc.scene_art.folder
        self.assertTrue((folder / "README.txt").is_file(), "the scenes folder explains itself")
        (folder / "Silver Dragon.png").write_bytes(b"PNG fake")
        (folder / "Silver Dragon.json").write_text('{"effects": ["embers", "bogus"], "focus": [2, -1], "tone": "#ffd36a", "name": "Moon dragon"}')
        (folder / "loop.webm").write_bytes(b"webm")
        (folder / "notes.txt").write_text("not art")
        (folder / "tool.exe").write_bytes(b"MZ")
        (folder / "sub").mkdir()
        (folder / "sub" / "hidden.png").write_bytes(b"png")
        (folder.parent / "outside.png").write_bytes(b"secret")
        tok = self.window_token()
        code, _, raw = req(self.port, "GET", "/v1/scenes", headers=self.ui(tok))
        self.assertEqual(code, 200)
        scenes = {s["id"]: s for s in json.loads(raw)["scenes"]}
        self.assertEqual(set(scenes), {"Silver Dragon.png", "loop.webm"}, "only images and videos directly in the folder")
        art = scenes["Silver Dragon.png"]
        self.assertEqual((art["name"], art["effects"], art["focus"], art["tone"], art["kind"]), ("Moon dragon", ["embers"], [1.0, 0.0], "#ffd36a", "image"))
        self.assertEqual(scenes["loop.webm"]["kind"], "video")
        code, headers, body = req(self.port, "GET", "/v1/scenes/file/Silver%20Dragon.png", headers=self.ui(tok))
        self.assertEqual((code, body), (200, b"PNG fake"))
        self.assertEqual(headers["Content-Type"], "image/png")
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
        for bad in ("../outside.png", "..%2Foutside.png", "%2E%2E%5Coutside.png", "sub/hidden.png", "sub%2Fhidden.png", "notes.txt", "tool.exe", "missing.png"):
            self.assertEqual(req(self.port, "GET", f"/v1/scenes/file/{bad}", headers=self.ui(tok))[0], 404, bad)
        self.assertEqual(req(self.port, "GET", "/v1/scenes/file/Silver%20Dragon.png")[0], 403, "needs a window session")
        self.assertEqual(req(self.port, "GET", "/v1/scenes")[0], 403)
        _, h, _ = req(self.port, "GET", "/ui")
        self.assertIn("img-src 'self' data: blob:", h["Content-Security-Policy"])

    def test_page_and_security_headers(self) -> None:
        stand_in_window(self)
        _, _, page = req(self.port, "GET", "/ui")
        built = re.findall(r'(?:src|href)="(/ui/[^"]+)"', page.decode())
        self.assertTrue(any(b.endswith(".js") for b in built) and any(b.endswith(".css") for b in built), built)
        for path in ["/ui", "/ui/", "/ui/icon.svg", *built]:
            code, headers, body = req(self.port, "GET", path)
            self.assertEqual(code, 200, path)
            self.assertIn("default-src 'none'", headers["Content-Security-Policy"])
            self.assertIn("font-src 'self'", headers["Content-Security-Policy"])
            self.assertEqual(headers["X-Frame-Options"], "DENY")
            self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
            self.assertNotIn(self.svc.control_token.encode(), body, "no secret in the page")
        self.assertEqual(req(self.port, "GET", "/ui", headers={"Host": "evil.example"})[0], 403, "DNS-rebinding hosts refused")
        for bad in ("/ui/../memory.sqlite3", "/ui/..%5Cmemory.sqlite3", "/ui/assets/../../service.py", "/ui/profile.json", "/ui/nope.exe"):
            self.assertIn(req(self.port, "GET", bad)[0], (403, 404), bad)

    def test_sign_in_is_one_time_and_same_origin_only(self) -> None:
        self.assertEqual(req(self.port, "POST", "/v1/ui/code", {})[0], 403, "minting codes needs the control token")
        code = json.loads(req(self.port, "POST", "/v1/ui/code", {}, self.control)[2])["code"]
        self.assertEqual(req(self.port, "POST", "/v1/ui/session", {"code": code}, {"Origin": "https://evil.example"})[0], 403)
        self.assertEqual(req(self.port, "POST", "/v1/ui/session", {"code": code})[0], 403, "needs ARC's own Origin")
        self.assertEqual(req(self.port, "POST", "/v1/ui/session", {"code": code}, {"Origin": self.origin})[0], 200)
        self.assertEqual(req(self.port, "POST", "/v1/ui/session", {"code": code}, {"Origin": self.origin})[0], 403, "used codes are dead")

    def test_window_session_scope(self) -> None:
        tok = self.window_token()
        self.assertEqual(req(self.port, "GET", "/v1/status", headers=self.ui(tok))[0], 200)
        self.assertEqual(req(self.port, "GET", "/v1/status", headers={"Authorization": f"Bearer {tok}", "Origin": "https://evil.example"})[0], 403)
        self.assertEqual(req(self.port, "GET", "/v1/status", headers=self.ui(tok, {"Sec-Fetch-Site": "cross-site"}))[0], 403)
        self.assertEqual(req(self.port, "GET", "/v1/status", headers={"Authorization": f"Bearer {self.svc.control_token}", "Origin": self.origin})[0], 403,
                         "the control token never works from a browser")
        for method, path, body in (("POST", "/v1/shutdown", {}), ("POST", "/v1/connectors/grove", {"base_url": "https://x", "token": "gv1.x"}),
                                   ("DELETE", "/v1/connectors/grove", {}), ("POST", "/v1/github/token", {"token": "ghp_" + "a" * 36}),
                                   ("POST", "/v1/folders", {"path": "C:\\"}), ("POST", "/v1/ui/code", {})):
            self.assertEqual(req(self.port, method, path, body, self.ui(tok))[0], 403, path)
        self.assertFalse(self.svc.shutdown_requested.is_set())
        self.assertEqual(self.svc.connectors.status()["grove"]["state"], "connected")

    def test_window_turn_events_and_approval(self) -> None:
        tok = self.window_token()
        last = json.loads(req(self.port, "GET", "/v1/events?after=0", headers=self.ui(tok))[2])["last"]
        _, _, raw = req(self.port, "POST", "/v1/message", {"text": "set my java assignment priority to low", "client": "w1"}, self.ui(tok))
        out = json.loads(raw)
        self.assertIn("proposal", out)
        events = json.loads(req(self.port, "GET", f"/v1/events?after={last}", headers=self.ui(tok))[2])["events"]
        self.assertEqual([e["type"] for e in events], ["user", "arc"])
        self.assertEqual((events[0]["source"], events[0]["client"]), ("window", "w1"))
        self.assertEqual(events[1]["proposal"]["id"], out["proposal"]["id"])
        _, _, raw = req(self.port, "POST", f"/v1/proposals/{out['proposal']['id']}/confirm", {}, self.ui(tok))
        done = json.loads(raw)
        self.assertEqual(self.grove.tasks[0]["priority"], "low", "approved in the window")
        ev = json.loads(req(self.port, "GET", f"/v1/events?after={events[-1]['id']}", headers=self.ui(tok))[2])["events"]
        self.assertEqual((ev[0]["type"], ev[0]["decision"], ev[0]["receipt_id"]), ("decision", "confirm", done["receipt_id"]))
        _, _, raw = req(self.port, "POST", f"/v1/undo/{done['receipt_id']}", {}, self.ui(tok))
        self.assertIn("Undone", json.loads(raw)["reply"])
        self.assertEqual(self.grove.tasks[0]["priority"], "high")

    def test_overview_skills_and_name(self) -> None:
        tok = self.window_token()
        day = self.svc.overview()["date"]
        self.grove.days[day] = [{"id": "b1", "s": 0, "e": 24, "title": "Synthetic all-day block", "color": 1}]
        self.assertEqual(req(self.port, "POST", "/v1/settings", {"display_name": "Synthetic Name"}, self.ui(tok))[0], 200)
        self.assertEqual(req(self.port, "POST", "/v1/settings", {"display_name": "x" * 41}, self.ui(tok))[0], 400)
        o = json.loads(req(self.port, "GET", "/v1/overview", headers=self.ui(tok))[2])
        self.assertEqual(o["name"], "Synthetic Name")
        self.assertEqual((o["next"]["kind"], o["next"]["title"]), ("block", "Synthetic all-day block"))
        self.assertEqual(o["blocks"], [{"title": "Synthetic all-day block", "start": 0, "end": 1440, "task": False}])
        self.assertLess(o["day_start"], o["day_end"])
        self.assertTrue(any(d["title"] == "Synthetic Java assignment" for d in o["due"]), "due/overdue tasks come from Grove")
        self.assertEqual(o["sources"], {"tasks": "ready", "schedule": "ready"})
        self.assertTrue(all(t["due"] > day or not t["due"] for t in o["later"]), "later holds only tasks after today")
        self.assertEqual(req(self.port, "GET", "/v1/proactive", headers=self.ui(tok))[0], 200, "the window can list reminders")
        self.svc.disconnect_grove()
        o = json.loads(req(self.port, "GET", "/v1/overview", headers=self.ui(tok))[2])
        self.assertEqual((o["next"], o["due"], o["later"]), (None, [], []), "nothing is invented without Grove")
        self.assertEqual(o["sources"], {"tasks": "not-connected", "schedule": "not-connected"})
        skills = json.loads(req(self.port, "GET", "/v1/skills", headers=self.ui(tok))[2])["skills"]
        names = {s["name"] for s in skills}
        self.assertIn("grove.reschedule_task", names)
        self.assertFalse(names & {"chat", "system.echo"}, "internal tools are not listed")

    def test_voice_source_is_reported(self) -> None:
        last = self.svc.events.last_id
        req(self.port, "POST", "/v1/message", {"text": "echo hi", "source": "voice"}, self.control)
        self.assertEqual(self.svc.events.since(last)[0]["source"], "voice")


class BrandTests(unittest.TestCase):
    """The ARC mark: one renderer for the tray and the window/taskbar icons."""

    def test_mark_renders_and_ships(self) -> None:
        import struct
        import zlib

        from arc_agent import brand, service

        px = brand.render(32)
        self.assertEqual(len(px), 32 * 32)
        self.assertEqual(px[0][3], 0, "transparent corners")
        r, g, b, a = px[16 * 32 + 14]
        self.assertTrue(a == 255 and r > b, "a copper planet in the middle")
        data = brand.png(48)
        self.assertEqual(data[:4], bytes([0x89, 0x50, 0x4E, 0x47]), "a PNG")
        w, h = struct.unpack(">II", data[16:24])
        self.assertEqual((w, h), (48, 48))
        ico = brand.ico()
        self.assertEqual(struct.unpack("<HHH", ico[:6]), (0, 1, 3))
        dot = brand.render(32, (232, 99, 78))
        self.assertNotEqual(dot[25 * 32 + 25], px[25 * 32 + 25], "the tray status dot is drawn")
        for name in ("favicon.ico", "icon-32.png", "icon-192.png", "icon.svg"):
            self.assertTrue((service.UI_DIR / name).is_file(), name)
        html = (service.UI_DIR / "index.html").read_text("utf-8")
        self.assertIn("/ui/favicon.ico", html)
        self.assertIn("/ui/icon-192.png", html)


class OpenWindowTests(unittest.TestCase):
    def test_tray_hides_the_window_until_there_is_one(self) -> None:
        from arc_agent.assistant import app as app_mod

        from .test_assistant import FakeTray

        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        notes: list[tuple] = []
        a = app_mod.Assistant(Path(tmp.name), source_factory=lambda: None, tray_factory=FakeTray, show=lambda s: None)
        a.tray.notify = lambda *x: notes.append(x)  # type: ignore[method-assign]
        from arc_agent import service

        empty = Path(tmp.name) / "no-window"
        empty.mkdir()
        old = service.UI_DIR
        service.UI_DIR = empty  # as if no window design were installed
        self.addCleanup(setattr, service, "UI_DIR", old)
        self.assertNotIn("Open ARC window", [m[0] for m in a.menu()])
        a.open_window()
        self.assertIn("redesigned", notes[0][1])
        stand_in_window(self)
        self.assertIn("Open ARC window", [m[0] for m in a.menu()])

    def test_tray_opens_a_signed_in_window(self) -> None:
        import os

        from arc_agent.assistant import app as app_mod

        from .test_assistant import FakeTray

        stand_in_window(self)

        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        d = Path(tmp.name)
        port = free_port()
        svc = ArcService(Settings(data_dir=d, port=port), model=ScriptedModel(), protect_secrets=False)
        svc.start()
        self.addCleanup(svc.stop)
        opened: list[str] = []
        a = app_mod.Assistant(d, source_factory=lambda: None, tray_factory=FakeTray, show=lambda s: None)
        a.api = app_mod.service_api(d)
        old_browser, old_start = app_mod.browser_for_app_window, getattr(os, "startfile", None)
        app_mod.browser_for_app_window = lambda: None
        os.startfile = opened.append  # type: ignore[attr-defined]
        try:
            a.open_window()
        finally:
            app_mod.browser_for_app_window = old_browser
            if old_start:
                os.startfile = old_start  # type: ignore[attr-defined]
        self.assertEqual(len(opened), 1)
        self.assertRegex(opened[0], rf"^http://127\.0\.0\.1:{port}/ui#code=[\w-]+$")
        code = opened[0].split("#code=")[1]
        status, _, _ = req(port, "POST", "/v1/ui/session", {"code": code}, {"Origin": f"http://127.0.0.1:{port}"})
        self.assertEqual(status, 200)


class WindowIconTests(unittest.TestCase):
    def test_taskbar_identity_helper_is_safe(self) -> None:
        from arc_agent.assistant import window_icon as wi

        self.assertTrue(wi.ICON.is_file(), "the window icon ships with ARC")
        cmd = wi.relaunch_command()
        self.assertIn("arc_agent.cli", cmd)
        self.assertIn("'window'", cmd)
        self.assertNotRegex(cmd, r"code=|token", "the relaunch command carries no secret")
        self.assertIsInstance(wi.arc_windows(), list)  # read-only scan; matches only ARC's own page windows
        src = Path(wi.__file__).read_text("utf-8")
        self.assertIn('buf.value == "ARC"', src)
        self.assertIn("127.0.0.1_/ui", src, "only windows showing ARC's local page are touched")


if __name__ == "__main__":
    unittest.main()
