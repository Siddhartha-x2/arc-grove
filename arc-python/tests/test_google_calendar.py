"""Stage P4 Google Calendar connector with SIMULATED Google endpoints only
(ported from scripts/check-arc-google-calendar.mjs). No Google page is opened,
no account is used, and no real token exists."""

from __future__ import annotations

import copy
import json
import re
import tempfile
import unittest
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from arc_agent.config import Settings
from arc_agent.connectors import ConnectorError
from arc_agent.connectors.google_calendar import CALENDAR_SCOPE, CALLBACK_PATH, GoogleCalendar
from arc_agent.service import ArcService
from arc_agent.timeutil import day_window, valid_zone

from .fakes import ScriptedModel, fixture_router, free_port
from .test_service import call

CLIENT = "synthetic.apps.googleusercontent.com"
T0 = datetime(2026, 11, 4, 3, 30, tzinfo=timezone.utc).timestamp()


class FakeGoogle:
    def __init__(self) -> None:
        self.mode, self.pages, self.refreshes, self.exchanges = "normal", [], 0, 0
        self.revokes: list[str] = []
        self.last_events: dict[str, str] = {}

    def __call__(self, method, url, headers, body, timeout):
        if url == "https://oauth2.googleapis.com/token":
            form = {k: v[0] for k, v in parse_qs(body.decode()).items()}
            assert form["client_id"] == CLIENT
            if form["grant_type"] == "authorization_code":
                self.exchanges += 1
                assert len(form["code_verifier"]) >= 43, "PKCE verifier sent"
                assert re.match(rf"^http://127\.0\.0\.1:\d+{CALLBACK_PATH}$", form["redirect_uri"])
            else:
                assert form["grant_type"] == "refresh_token"
                self.refreshes += 1
                if self.mode == "revoked":
                    return 400, {}, b'{"error":"invalid_grant"}'
            data = {
                "access_token": f"synthetic-access-{self.exchanges + self.refreshes}",
                "expires_in": 3600,
                "token_type": "Bearer",
                "scope": CALENDAR_SCOPE + " https://www.googleapis.com/auth/calendar" if self.mode == "broad" else CALENDAR_SCOPE,
            }
            if form["grant_type"] == "authorization_code":
                data["refresh_token"] = "synthetic-refresh"
            return 200, {}, json.dumps(data).encode()
        if url == "https://oauth2.googleapis.com/revoke":
            self.revokes.append(parse_qs(body.decode())["token"][0])
            return 200, {}, b""
        assert url.startswith("https://www.googleapis.com/calendar/v3/calendars/primary/events"), "primary calendar only: " + url
        assert method == "GET", "read-only"
        assert headers["Authorization"].startswith("Bearer synthetic-access-")
        self.last_events = {k: v[0] for k, v in parse_qs(urlparse(url).query).items()}
        nxt = self.pages.pop(0) if self.pages else {"items": []}
        if isinstance(nxt, int):
            return nxt, ({"retry-after": "1"} if nxt == 429 else {}), b"{}"
        return 200, {}, json.dumps(nxt).encode()


class MemStore:
    def __init__(self) -> None:
        self.v = None

    def read(self):
        return copy.deepcopy(self.v)

    def write(self, x):
        self.v = copy.deepcopy(x)

    def remove(self):
        self.v = None


def cb(g: GoogleCalendar, target: str, host: str, peer: str = "127.0.0.1") -> int:
    return g.callback("GET", host, peer, target)[0]


def state_of(begin: dict) -> str:
    return parse_qs(urlparse(begin["authorization_url"]).query)["state"][0]


class GoogleCalendarTests(unittest.TestCase):
    def setUp(self) -> None:
        self.fake = FakeGoogle()
        self.clock = [T0]
        self.waits: list[float] = []
        self.port, self.host = 43199, "127.0.0.1:43199"
        self.store = MemStore()

    def make(self, store=None) -> GoogleCalendar:
        g = GoogleCalendar(enabled=True, client_id=CLIENT, port=self.port, store=store or self.store, transport=self.fake, now=lambda: self.clock[0], wait=self.waits.append)
        self.addCleanup(g.close)
        return g

    def connect(self, g: GoogleCalendar) -> None:
        st = state_of(g.begin())
        self.assertEqual(cb(g, f"{CALLBACK_PATH}?state={st}&code=synthetic-code", self.host), 200)

    def test_disabled_by_default(self) -> None:
        def no_network(*a):
            raise AssertionError("no network while disabled")

        g = GoogleCalendar(port=43199, store=MemStore(), transport=no_network)
        self.assertEqual(g.status()["state"], "not-authorized")
        self.assertIn("disabled until the owner approves", g.status()["message"])
        with self.assertRaisesRegex(ConnectorError, "disabled"):
            g.begin()
        with self.assertRaisesRegex(ConnectorError, "not connected"):
            g.list_events("2026-11-04", "Asia/Kolkata")
        self.assertFalse(GoogleCalendar(enabled=True, client_id="not-a-google-client", port=1, store=MemStore()).configured)

    def test_consent_url_and_callback_checks(self) -> None:
        g = self.make()
        auth = urlparse(g.begin()["authorization_url"])
        q = {k: v[0] for k, v in parse_qs(auth.query).items()}
        self.assertEqual(f"{auth.scheme}://{auth.netloc}{auth.path}", "https://accounts.google.com/o/oauth2/v2/auth")
        self.assertEqual(q["scope"], CALENDAR_SCOPE, "exactly one read-only scope")
        self.assertEqual((q["code_challenge_method"], q["access_type"]), ("S256", "offline"))
        self.assertEqual(q["redirect_uri"], f"http://{self.host}{CALLBACK_PATH}")
        good = f"{CALLBACK_PATH}?state={q['state']}&code=synthetic-code"
        self.assertEqual(cb(g, f"{CALLBACK_PATH}?state=wrong&code=x", self.host), 400, "unknown state")
        self.assertEqual(cb(g, good, "evil.example"), 400, "wrong Host")
        self.assertEqual(cb(g, good, self.host, "192.0.2.9"), 400, "non-loopback peer")
        code, text = g.callback("GET", self.host, "127.0.0.1", good)
        self.assertEqual(code, 200)
        self.assertIn("Read-only Google Calendar connected to ARC", text)
        self.assertEqual(cb(g, good, self.host), 400, "callback is one-use")
        self.assertEqual(sorted(self.store.v), ["refresh_token", "scope"], "only the refresh token and scope are stored")
        self.assertEqual(g.status()["state"], "connected")

    def test_broader_scope_and_declined_consent_refused(self) -> None:
        s2 = MemStore()
        g = self.make(s2)
        self.fake.mode = "broad"
        self.assertEqual(cb(g, f"{CALLBACK_PATH}?state={state_of(g.begin())}&code=c", self.host), 400)
        self.assertIsNone(s2.v)
        self.fake.mode = "normal"
        self.assertEqual(cb(g, f"{CALLBACK_PATH}?state={state_of(g.begin())}&error=access_denied", self.host), 400)
        self.assertIsNone(s2.v)

    def test_events_windows_pagination_and_types(self) -> None:
        g = self.make()
        self.connect(g)
        self.fake.pages = [
            {"items": [
                {"id": "r_1", "summary": "Standup", "start": {"dateTime": "2026-11-04T10:00:00+05:30"}, "end": {"dateTime": "2026-11-04T10:15:00+05:30"}},
                {"id": "gone", "status": "cancelled"},
                {"id": "free", "summary": "Optional", "transparency": "transparent", "start": {"dateTime": "2026-11-04T12:00:00+05:30"}, "end": {"dateTime": "2026-11-04T13:00:00+05:30"}},
            ], "nextPageToken": "p2"},
            {"items": [{"id": "all", "summary": "Holiday", "start": {"date": "2026-11-04"}, "end": {"date": "2026-11-05"}}]},
        ]
        events = g.list_events("2026-11-04", "Asia/Kolkata")
        self.assertEqual([e["id"] for e in events], ["r_1", "free", "all"])
        self.assertFalse(next(e for e in events if e["id"] == "free")["busy"])
        self.assertTrue(next(e for e in events if e["id"] == "all")["all_day"])
        self.assertEqual((self.fake.last_events["timeZone"], self.fake.last_events["singleEvents"]), ("Asia/Kolkata", "true"))
        self.assertNotRegex(self.fake.last_events["fields"], "description|attendees")
        if valid_zone("America/New_York"):
            g.list_events("2026-03-08", "America/New_York")
            t_min = datetime.fromisoformat(self.fake.last_events["timeMin"].replace("Z", "+00:00")).timestamp()
            t_max = datetime.fromisoformat(self.fake.last_events["timeMax"].replace("Z", "+00:00")).timestamp()
            self.assertEqual(t_min, day_window("2026-03-08", "America/New_York")[0])
            self.assertEqual((t_max - t_min) / 3600, 23, "DST day is 23 hours")
        with self.assertRaisesRegex(ConnectorError, "Invalid"):
            g.list_events("2026-11-04", "Mars/Olympus")

    def test_refresh_retry_rate_limit_and_bad_data(self) -> None:
        g = self.make()
        self.connect(g)
        before = self.fake.refreshes
        self.clock[0] += 2 * 3600
        g.list_events("2026-11-04", "Asia/Kolkata")
        self.assertEqual(self.fake.refreshes, before + 1, "refresh after expiry")
        self.fake.pages = [401, {"items": []}]
        g.list_events("2026-11-04", "Asia/Kolkata")
        self.assertEqual(self.fake.refreshes, before + 2, "401 forces one refresh")
        self.fake.pages = [429, {"items": []}]
        self.waits.clear()
        g.list_events("2026-11-04", "Asia/Kolkata")
        self.assertEqual(self.waits, [1.0])
        self.fake.pages = [429, 429, 429]
        with self.assertRaises(ConnectorError) as e:
            g.list_events("2026-11-04", "Asia/Kolkata")
        self.assertEqual(e.exception.code, "rate-limited")
        self.fake.pages = [{"items": [{"id": "naive", "summary": "x", "start": {"dateTime": "2026-11-04T10:00:00"}, "end": {"dateTime": "2026-11-04T11:00:00"}}]}]
        with self.assertRaisesRegex(ConnectorError, "unsupported dates"):
            g.list_events("2026-11-04", "Asia/Kolkata")
        self.fake.pages = [{"items": [], "nextPageToken": "more"} for _ in range(5)]
        with self.assertRaisesRegex(ConnectorError, "pagination"):
            g.list_events("2026-11-04", "Asia/Kolkata")

    def test_restart_revocation_and_disconnect(self) -> None:
        g = self.make()
        self.connect(g)
        g.close()
        g = self.make()  # restart: same store, no access token survives
        self.assertEqual(g.status()["state"], "connected")
        r0 = self.fake.refreshes
        g.list_events("2026-11-04", "Asia/Kolkata")
        self.assertEqual(self.fake.refreshes, r0 + 1, "refresh token survives a restart; access token does not")
        self.fake.mode = "revoked"
        g = self.make()
        with self.assertRaises(ConnectorError) as e:
            g.list_events("2026-11-04", "Asia/Kolkata")
        self.assertEqual(e.exception.code, "not-authorized")
        self.assertIsNone(self.store.v, "revoked grant removed")
        self.fake.mode = "normal"
        self.connect(g)
        pending = state_of(g.begin())
        d = g.disconnect()
        self.assertTrue(d["revoked"])
        self.assertEqual(self.fake.revokes[-1], "synthetic-refresh")
        self.assertIsNone(self.store.v)
        rr = self.fake.refreshes
        with self.assertRaises(ConnectorError) as e:
            g.list_events("2026-11-04", "Asia/Kolkata")
        self.assertEqual((e.exception.code, self.fake.refreshes), ("not-authorized", rr), "no refresh after disconnect")
        self.assertEqual(cb(g, f"{CALLBACK_PATH}?state={pending}&code=late", self.host), 400, "a sign-in started before disconnect cannot complete")
        self.assertIsNone(self.store.v)


class CalendarServiceTests(unittest.TestCase):
    def test_inside_the_service(self) -> None:
        fake = FakeGoogle()
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        port = free_port()
        svc = ArcService(
            Settings(data_dir=Path(tmp.name), port=port), model=ScriptedModel(fixture_router), now=lambda: T0,
            google_options={"enabled": True, "client_id": CLIENT, "transport": fake},
        )
        svc.start()
        self.addCleanup(svc.stop)
        t = svc.control_token
        api = lambda m, p, b=None: call(port, m, p, t, b)[1]  # noqa: E731
        self.assertEqual(api("GET", "/v1/status")["connectors"]["google-calendar"]["state"], "not-authorized")
        url = api("POST", "/v1/connectors/google-calendar/connect", {})["authorization_url"]
        q = {k: v[0] for k, v in parse_qs(urlparse(url).query).items()}
        self.assertEqual(q["redirect_uri"], f"http://127.0.0.1:{port}{CALLBACK_PATH}")
        self.assertEqual(call(port, "GET", "/v1/status", None)[0], 403, "everything else still needs the control token")
        with urllib.request.urlopen(f"http://127.0.0.1:{port}{CALLBACK_PATH}?state={q['state']}&code=svc", timeout=10) as r:
            self.assertEqual(r.status, 200)
        st = api("GET", "/v1/status")["connectors"]
        self.assertEqual((st["google-calendar"]["state"], st["grove"]["state"]), ("connected", "not-connected"), "independent of Grove")
        seminar = {"items": [{"id": "e1", "summary": "Synthetic seminar", "start": {"dateTime": "2026-11-04T10:30:00+05:30"}, "end": {"dateTime": "2026-11-04T11:30:00+05:30"}}]}
        fake.pages = [copy.deepcopy(seminar)]
        self.assertIn("Synthetic seminar", api("POST", "/v1/message", {"text": "show my calendar for 2026-11-04"})["reply"])
        fake.pages = [copy.deepcopy(seminar)]
        brief = api("POST", "/v1/message", {"text": "/today"})["reply"]
        self.assertIn("Calendar: 10:30 Synthetic seminar", brief)
        self.assertIn("Not included: Grove tasks (not connected)", brief)
        self.assertNotIn("Google Calendar (", brief, "Calendar included")
        raw = b"".join(p.read_bytes() for p in (Path(tmp.name) / "credentials").iterdir())
        self.assertNotIn(b"synthetic-refresh", raw, "credentials DPAPI-protected")
        self.assertNotIn("synthetic-", (Path(tmp.name) / "audit.jsonl").read_text())
        self.assertTrue(api("DELETE", "/v1/connectors/google-calendar", {})["disconnected"])
        self.assertEqual(api("GET", "/v1/status")["connectors"]["google-calendar"]["state"], "not-authorized")

    def test_disabled_service_refuses_sign_in(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        port = free_port()
        svc = ArcService(Settings(data_dir=Path(tmp.name), port=port), model=ScriptedModel(), google_options={"enabled": False})
        svc.start()
        self.addCleanup(svc.stop)
        self.assertEqual(call(port, "POST", "/v1/connectors/google-calendar/connect", svc.control_token, {})[0], 409)


if __name__ == "__main__":
    unittest.main()
