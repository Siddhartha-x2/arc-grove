"""Short conversation sessions so follow-ups have context. In memory only,
bounded per session and in total; durable facts belong in confirmed memory."""

from __future__ import annotations

import threading
import time
import uuid
from collections import OrderedDict
from typing import Any, Callable


class SessionStore:
    def __init__(self, max_sessions: int = 20, max_turns: int = 6, ttl: float = 1800.0, now: Callable[[], float] = time.time) -> None:
        self._sessions: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self._lock = threading.Lock()
        self.max_sessions, self.max_turns, self.ttl, self.now = max_sessions, max_turns, ttl, now

    def open(self, session_id: str | None) -> str:
        with self._lock:
            for sid in [s for s, v in self._sessions.items() if self.now() - v["updated"] > self.ttl]:
                del self._sessions[sid]
            if session_id and session_id in self._sessions:
                return session_id
            sid = str(uuid.uuid4())
            self._sessions[sid] = {"turns": [], "updated": self.now(), "topic": None}
            while len(self._sessions) > self.max_sessions:
                self._sessions.popitem(last=False)
            return sid

    def recent(self, session_id: str) -> list[dict[str, str]]:
        with self._lock:
            return list(self._sessions.get(session_id, {}).get("turns", []))

    def add(self, session_id: str, user: str, tool: str | None, reply: str) -> None:
        with self._lock:
            s = self._sessions.get(session_id)
            if not s:
                return
            s["turns"] = (s["turns"] + [{"user": user[:200], "tool": tool or "", "reply": reply[:200]}])[-self.max_turns :]
            s["updated"] = self.now()
            self._sessions.move_to_end(session_id)

    def set_topic(self, session_id: str, topic: dict[str, Any] | None) -> None:
        """What the conversation is about (the last plan or review and its inputs), so a follow-up like
        "what if I only have one hour?" can reuse it. Small, typed, in memory only."""
        with self._lock:
            s = self._sessions.get(session_id)
            if s is not None:
                s["topic"] = topic

    def topic(self, session_id: str) -> dict[str, Any] | None:
        with self._lock:
            s = self._sessions.get(session_id)
            return dict(s["topic"]) if s and s.get("topic") else None
