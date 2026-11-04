"""Google Calendar for ARC (ported from arc/connectors/google-calendar.mjs):
read-only events of the primary calendar, owned by the local ARC profile.

PKCE (S256) with one-use state, a loopback-only callback, the exact single
read-only scope on grant and refresh, only {refresh_token, scope} stored in
ARC's DPAPI credential store, bounded reads with retry, and a disconnect that
stops refreshes, voids pending sign-ins and revokes at Google.

DISABLED unless explicitly enabled with a Desktop OAuth client. Enabling it,
creating a client or starting consent needs the owner's approval."""

from __future__ import annotations

import base64
import hashlib
import json
import re
import secrets as pysecrets
import threading
import time
from datetime import date as Date, datetime, timezone
from typing import Any, Callable
from urllib.parse import parse_qs, urlencode, urlparse

from . import Capability, ConnectorError
from .http import Transport, default_transport
from ..secrets import SecretStore
from ..timeutil import day_window, valid_zone

CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly"
CALLBACK_PATH = "/oauth/google/callback"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
_CLIENT = re.compile(r"^[\w.-]+\.apps\.googleusercontent\.com$")
_INSTANT = re.compile(r"^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$")
_SECRET = "google-calendar"


def _valid_date(d: Any) -> bool:
    try:
        return isinstance(d, str) and Date.fromisoformat(d).isoformat() == d
    except ValueError:
        return False


def _instant(v: Any) -> float | None:
    if not isinstance(v, str) or len(v) > 40 or not _INSTANT.match(v):
        return None
    try:
        return datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def valid_events(events: list[dict[str, Any]]) -> bool:
    if not isinstance(events, list) or len(events) > 96 or len({e.get("id") for e in events}) != len(events):
        return False
    for e in events:
        if not (isinstance(e.get("id"), str) and 0 < len(e["id"]) <= 160 and isinstance(e.get("title"), str) and len(e["title"]) <= 200):
            return False
        if not isinstance(e.get("all_day"), bool) or not isinstance(e.get("busy"), bool):
            return False
        if e["all_day"]:
            if not (_valid_date(e.get("start")) and _valid_date(e.get("end")) and e["end"] > e["start"]):
                return False
        else:
            s, t = _instant(e.get("start")), _instant(e.get("end"))
            if s is None or t is None or t <= s:
                return False
    return True


def google_events(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    events = [
        {
            "id": e.get("id"),
            "title": str(e.get("summary") or "Calendar event")[:200],
            "start": (e.get("start") or {}).get("dateTime") or (e.get("start") or {}).get("date"),
            "end": (e.get("end") or {}).get("dateTime") or (e.get("end") or {}).get("date"),
            "all_day": bool((e.get("start") or {}).get("date")),
            "busy": e.get("transparency") != "transparent",
            "source": "google",
        }
        for e in items
        if e.get("status") != "cancelled"
    ]
    if not valid_events(events):
        raise ConnectorError("invalid", "Calendar returned unsupported dates or too many events. Free time was not inferred.")
    return events


class CalendarStore:
    """{refresh_token, scope} on top of ARC's DPAPI credential store."""

    def __init__(self, secrets: SecretStore) -> None:
        self.secrets = secrets

    def read(self) -> dict[str, str] | None:
        raw = self.secrets.get(_SECRET)
        if not raw:
            return None
        try:
            return json.loads(raw)
        except ValueError:
            raise ConnectorError("invalid", "Saved Calendar credentials are unreadable; reconnect explicitly.") from None

    def write(self, value: dict[str, str]) -> None:
        self.secrets.set(_SECRET, json.dumps(value))

    def remove(self) -> None:
        self.secrets.remove(_SECRET)


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class GoogleCalendar:
    def __init__(
        self,
        *,
        enabled: bool = False,
        client_id: str = "",
        client_secret: str = "",
        port: int | None = None,
        store: Any = None,
        transport: Transport = default_transport,
        now: Callable[[], float] = time.time,
        wait: Callable[[float], None] = time.sleep,
    ) -> None:
        self.configured = bool(enabled and _CLIENT.match(client_id or "") and store is not None and isinstance(port, int))
        self.client_id, self.client_secret, self.port, self.store = client_id, client_secret, port, store
        self.redirect = f"http://127.0.0.1:{port}{CALLBACK_PATH}"
        self._http, self.now, self.wait = transport, now, wait
        self._pending: dict[str, dict[str, Any]] = {}
        self._cache: dict[str, Any] | None = None
        self._epoch = 0
        self._closed = False
        self._lock = threading.Lock()  # pending sign-ins and cache
        self._refresh = threading.Lock()
        self._writes = threading.Lock()

    # ---- helpers -----------------------------------------------------------
    def _post_form(self, url: str, form: dict[str, str]) -> tuple[int, dict[str, Any]]:
        status, _, body = self._http("POST", url, {"Content-Type": "application/x-www-form-urlencoded"}, urlencode(form).encode(), 10)
        try:
            return status, json.loads(body or b"{}")
        except ValueError:
            return status, {}

    def _client_form(self) -> dict[str, str]:
        return {"client_id": self.client_id, **({"client_secret": self.client_secret} if self.client_secret else {})}

    def _save(self, value: dict[str, str], version: int) -> None:
        """A write that lost a race with disconnect is rolled back, never kept."""
        with self._writes:
            if self._epoch != version or self._closed:
                raise ConnectorError("not-authorized", "Calendar authorization ended.")
            self.store.write(value)
            if self._epoch != version or self._closed:
                self.store.remove()
                raise ConnectorError("not-authorized", "Calendar authorization ended.")

    def _validate(self, data: dict[str, Any], old: dict[str, Any] | None = None) -> dict[str, Any]:
        scope = data.get("scope", (old or {}).get("scope"))
        exp = data.get("expires_in")
        if (
            ("token_type" in data and data["token_type"] != "Bearer")
            or scope != CALENDAR_SCOPE
            or not isinstance(data.get("access_token"), str)
            or len(data["access_token"]) > 8192
            or not isinstance(exp, (int, float))
            or isinstance(exp, bool)
            or not 0 < exp <= 86400
        ):
            raise ConnectorError("invalid", "Google returned invalid or broader permissions. Credentials were not accepted.")
        refresh = data.get("refresh_token") or (old or {}).get("refresh_token")
        if not isinstance(refresh, str) or not refresh or len(refresh) > 8192:
            raise ConnectorError("invalid", "Offline Calendar consent is incomplete. Reconnect explicitly.")
        return {"access_token": data["access_token"], "refresh_token": refresh, "expires_at": self.now() + exp, "scope": CALENDAR_SCOPE}

    def _credentials(self, force: bool = False) -> dict[str, Any]:
        version = self._epoch
        old = self._cache or self.store.read()
        if not old:
            raise ConnectorError("not-authorized", "Google Calendar is not connected.")
        if old.get("scope") != CALENDAR_SCOPE:
            raise ConnectorError("invalid", "Stored Calendar permissions are not read-only. Reconnect.")
        if not force and old.get("access_token") and old.get("expires_at", 0) > self.now() + 60:
            return old
        with self._refresh:
            if not force and self._cache and self._cache.get("expires_at", 0) > self.now() + 60:
                return self._cache  # another caller refreshed meanwhile
            status, data = self._post_form(TOKEN_URL, {**self._client_form(), "refresh_token": old["refresh_token"], "grant_type": "refresh_token"})
            if status != 200:
                self._cache = None
                if status in (400, 401):
                    self.store.remove()
                raise ConnectorError("not-authorized", "Calendar access expired or was revoked. Reconnect explicitly.")
            nxt = self._validate(data, old)
            self._save({"refresh_token": nxt["refresh_token"], "scope": nxt["scope"]}, version)
            self._cache = nxt
            return nxt

    # ---- public ------------------------------------------------------------
    def status(self) -> dict[str, Any]:
        if not self.configured:
            return {"state": "not-authorized", "scope": CALENDAR_SCOPE, "message": "Google Calendar sign-in is disabled until the owner approves it."}
        try:
            saved = bool(self._cache or self.store.read())
        except ConnectorError:
            saved = False
        if saved:
            return {"state": "connected", "scope": CALENDAR_SCOPE}
        return {"state": "not-authorized", "scope": CALENDAR_SCOPE, "message": "Google Calendar is not connected. Connect it explicitly."}

    def begin(self) -> dict[str, str]:
        if not self.configured:
            raise ConnectorError("not-authorized", "Google Calendar sign-in is disabled until the owner approves it.")
        with self._lock:
            for k in [k for k, v in self._pending.items() if v["expires"] < self.now()]:
                del self._pending[k]
            if len(self._pending) >= 4:
                raise ConnectorError("rate-limited", "Too many pending Calendar sign-ins. Finish or wait for one.")
            state, verifier = pysecrets.token_urlsafe(32), pysecrets.token_urlsafe(48)
            self._pending[state] = {"verifier": verifier, "expires": self.now() + 300, "version": self._epoch}
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        query = urlencode({
            "client_id": self.client_id,
            "redirect_uri": self.redirect,
            "response_type": "code",
            "scope": CALENDAR_SCOPE,
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "access_type": "offline",
            "prompt": "consent",
        })
        return {"authorization_url": f"{AUTH_URL}?{query}", "scope": CALENDAR_SCOPE}

    def callback(self, method: str, host: str | None, peer: str, target: str) -> tuple[int, str]:
        """Google redirects the user's browser here. Checked by one-use state,
        PKCE, exact loopback Host and loopback peer instead of ARC's token."""
        fail = (400, "Calendar sign-in failed or expired. Return to ARC and connect again explicitly.")
        try:
            if method != "GET" or host != f"127.0.0.1:{self.port}" or peer not in ("127.0.0.1", "::ffff:127.0.0.1") or len(target) > 6000:
                return fail
            url = urlparse(target)
            if url.path != CALLBACK_PATH:
                return fail
            q = {k: v[0] for k, v in parse_qs(url.query).items()}
            with self._lock:
                p = self._pending.pop(q.get("state", ""), None)
            if not self.configured or not p or p.get("used") or p["expires"] < self.now():
                return fail
            code = q.get("code")
            if "error" in q or not code or len(code) > 2048:
                return fail
            status, data = self._post_form(
                TOKEN_URL,
                {**self._client_form(), "code": code, "code_verifier": p["verifier"], "redirect_uri": self.redirect, "grant_type": "authorization_code"},
            )
            if status != 200:
                return fail
            value = self._validate(data)
            if self._closed or p["version"] != self._epoch:
                return fail
            self._save({"refresh_token": value["refresh_token"], "scope": value["scope"]}, p["version"])
            self._cache = value
            return 200, "Read-only Google Calendar connected to ARC. You can close this tab."
        except Exception:
            return fail

    def list_events(self, day: str, tz: str) -> list[dict[str, Any]]:
        version = self._epoch
        if not self.configured:
            raise ConnectorError("not-authorized", "Google Calendar is not connected.")
        if not _valid_date(day) or not valid_zone(tz):
            raise ConnectorError("invalid", "Invalid Calendar date or time zone.")
        t0, t1 = day_window(day, tz)
        items: list[dict[str, Any]] = []
        page = ""
        for _ in range(4):
            creds = self._credentials()
            params = {
                "timeMin": _iso(t0),
                "timeMax": _iso(t1),
                "timeZone": tz,
                "singleEvents": "true",
                "orderBy": "startTime",
                "maxResults": "96",
                "fields": "items(id,summary,start,end,status,transparency),nextPageToken",
                **({"pageToken": page} if page else {}),
            }
            url = f"{EVENTS_URL}?{urlencode(params)}"
            read = lambda c: self._http("GET", url, {"Authorization": "Bearer " + c["access_token"]}, None, 10)  # noqa: E731
            status, headers, body = read(creds)
            if status == 401:
                creds = self._credentials(force=True)
                status, headers, body = read(creds)
            for retry in range(2):
                if status not in (429, 500, 502, 503, 504):
                    break
                try:
                    after = float(headers.get("retry-after", ""))
                except ValueError:
                    after = 0
                self.wait(min(after, 4) if after > 0 else 0.5 * 2**retry)
                if version != self._epoch:
                    raise ConnectorError("not-authorized", "Calendar was disconnected.")
                status, headers, body = read(creds)
            if status == 429:
                raise ConnectorError("rate-limited", "Google Calendar is rate limiting requests. Try again shortly.")
            if status != 200:
                raise ConnectorError("unavailable", "Google Calendar is unavailable. No free time was assumed.")
            try:
                data = json.loads(body)
            except ValueError:
                raise ConnectorError("invalid", "Google Calendar returned an unreadable response.") from None
            if version != self._epoch:
                raise ConnectorError("not-authorized", "Calendar was disconnected.")
            if not isinstance(data.get("items"), list) or len(items) + len(data["items"]) > 96:
                raise ConnectorError("invalid", "Calendar exceeds the bounded event limit for one day.")
            items.extend(data["items"])
            page = data.get("nextPageToken") or ""
            if not page:
                return google_events(items)
        raise ConnectorError("invalid", "Calendar pagination exceeded the limit for one day.")

    def disconnect(self) -> dict[str, Any]:
        refresh_in_flight = self._refresh.locked()
        self._epoch += 1
        with self._lock:
            self._pending.clear()
        try:
            saved = self._cache or self.store.read()
        except ConnectorError:
            saved = None
        self._cache = None
        with self._writes:
            self.store.remove()
        revoked = not saved
        if saved:
            try:
                status, _ = self._post_form(REVOKE_URL, {"token": saved["refresh_token"]})
                revoked = status == 200 and not refresh_in_flight
            except ConnectorError:
                revoked = False
        return {
            "disconnected": True,
            "revoked": revoked,
            "message": "Google Calendar disconnected and access revoked."
            if revoked
            else "Local Calendar credentials removed; Google revocation could not be confirmed. Review your Google account permissions.",
        }

    def close(self) -> None:
        self._closed = True
        with self._lock:
            self._pending.clear()
        self._cache = None


class CalendarConnector:
    """The connector ARC registers as "google-calendar": Google when enabled,
    a synthetic reader in tests, otherwise honestly not authorized."""

    name = "google-calendar"
    capabilities = (Capability("calendar.list_events", CALENDAR_SCOPE, "read"),)

    def __init__(self, reader: Callable[[str, str], list[dict[str, Any]]] | None = None, google: GoogleCalendar | None = None) -> None:
        self.reader, self.google = reader, google

    def status(self) -> dict[str, Any]:
        if self.reader:
            return {"state": "connected", "scope": CALENDAR_SCOPE}
        if self.google:
            return self.google.status()
        return {"state": "not-authorized", "scope": CALENDAR_SCOPE, "message": "Google Calendar is not connected. Authorization is paused."}

    def list_events(self, day: str, tz: str) -> list[dict[str, Any]]:
        if self.reader:
            return self.reader(day, tz)
        if self.google:
            return self.google.list_events(day, tz)
        raise ConnectorError("not-authorized", "Google Calendar is not connected.")
