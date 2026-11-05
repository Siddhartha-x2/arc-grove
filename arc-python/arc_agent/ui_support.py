"""Support for ARC's local window: one-time sign-in codes, window sessions and
a live event feed.

* The tray (holding the control token) asks for a one-time code and opens
  http://127.0.0.1:<port>/ui#code=... ; the page swaps the code for a window
  session token. Codes last 60 s and work once; sessions last 12 h, live only in
  memory and end when ARC restarts.
* Window sessions are accepted only from ARC's own origin, and can't shut ARC
  down, change credentials or connectors, or mint more codes.
* The event feed (in memory, last 300 events) lets every client - the window,
  the voice assistant - see turns, proposals, decisions and states live."""

from __future__ import annotations

import secrets
import threading
import time
from collections import deque
from typing import Any, Callable


class UiSessions:
    def __init__(self, now: Callable[[], float] = time.monotonic, code_ttl: float = 60, session_ttl: float = 12 * 3600) -> None:
        self.now, self.code_ttl, self.session_ttl = now, code_ttl, session_ttl
        self._codes: dict[str, float] = {}
        self._sessions: dict[str, float] = {}
        self._lock = threading.Lock()

    def new_code(self) -> str:
        with self._lock:
            t = self.now()
            self._codes = {c: e for c, e in self._codes.items() if e > t}
            if len(self._codes) >= 8:
                raise ValueError("Too many pending window sign-ins.")
            code = secrets.token_urlsafe(24)
            self._codes[code] = t + self.code_ttl
            return code

    def exchange(self, code: str) -> str | None:
        with self._lock:
            expiry = self._codes.pop(str(code), None)  # one use, whatever happens
            if not expiry or expiry < self.now():
                return None
            token = secrets.token_urlsafe(32)
            self._sessions[token] = self.now() + self.session_ttl
            return token

    def valid(self, token: str) -> bool:
        with self._lock:
            expiry = self._sessions.get(token)
            if expiry and expiry > self.now():
                return True
            self._sessions.pop(token, None)
            return False

    def end_all(self) -> None:
        with self._lock:
            self._sessions.clear()
            self._codes.clear()


class EventFeed:
    def __init__(self, size: int = 300) -> None:
        self._events: deque[dict[str, Any]] = deque(maxlen=size)
        self._next = 1
        self._cond = threading.Condition()

    def publish(self, type_: str, **data: Any) -> int:
        with self._cond:
            # The feed's own fields always win: event data can never replace the numeric id clients page by.
            ev = {**data, "id": self._next, "type": type_, "at": time.time()}
            self._next += 1
            self._events.append(ev)
            self._cond.notify_all()
            return ev["id"]

    @property
    def last_id(self) -> int:
        with self._cond:
            return self._next - 1

    def since(self, after: int, wait: float = 0) -> list[dict[str, Any]]:
        """Events newer than `after`; waits up to `wait` seconds for one."""
        deadline = time.monotonic() + max(0.0, min(wait, 25.0))
        with self._cond:
            while True:
                out = [e for e in self._events if e["id"] > after]
                left = deadline - time.monotonic()
                if out or left <= 0:
                    return out
                self._cond.wait(left)
