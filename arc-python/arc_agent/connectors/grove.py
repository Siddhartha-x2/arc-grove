"""Grove connector: talks only to Grove's documented connector API
(/api/connector/v1) with a scoped, revocable key the owner creates in Grove's
Settings. No database access, no browser session, no Grove tab required."""

from __future__ import annotations

import json
import socket
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import asdict, dataclass
from typing import Any, Callable, Literal
from urllib.parse import urlparse

from . import Capability, ConnectorError

Priority = Literal["high", "medium", "low"]


@dataclass(frozen=True)
class GroveTask:
    id: str
    title: str
    due: str
    subject: str
    priority: Priority
    done: bool

    @classmethod
    def parse(cls, raw: Any) -> "GroveTask":
        try:
            task = cls(str(raw["id"]), str(raw["title"]), str(raw["due"]), str(raw["subject"]), raw["priority"], bool(raw["done"]))
        except (KeyError, TypeError) as e:
            raise ConnectorError("invalid", "Grove returned an unexpected task.") from e
        if task.priority not in ("high", "medium", "low"):
            raise ConnectorError("invalid", "Grove returned an unexpected task priority.")
        return task


@dataclass(frozen=True)
class Block:
    """A Grove Clock block as the connector API returns it (minutes of day)."""

    id: str
    start: int
    end: int
    title: str
    color: int
    task_id: str | None = None

    @classmethod
    def parse(cls, raw: Any) -> "Block":
        try:
            b = cls(str(raw["id"]), int(raw["start"]), int(raw["end"]), str(raw["title"]), int(raw["color"]), raw.get("taskId"))
        except (KeyError, TypeError, ValueError) as e:
            raise ConnectorError("invalid", "Grove returned an unexpected Clock block.") from e
        if not (0 <= b.start < b.end <= 1440):
            raise ConnectorError("invalid", "Grove returned an unexpected Clock block.")
        return b

    def input(self) -> dict[str, Any]:
        """The BlockInput shape Grove's block operations expect (hours)."""
        out: dict[str, Any] = {"id": self.id, "s": self.start / 60, "e": self.end / 60, "title": self.title, "color": self.color}
        if self.task_id:
            out["taskId"] = self.task_id
        return out


@dataclass(frozen=True)
class Day:
    revision: int
    date: str
    blocks: tuple[Block, ...]


@dataclass(frozen=True)
class Focus:
    total_minutes: int
    sessions: int
    daily_goal_minutes: int
    focus_minutes: int = 0  # Grove's focus length setting


@dataclass(frozen=True)
class TaskList:
    revision: int
    today: str
    time_zone: str
    tasks: tuple[GroveTask, ...]


def valid_grove_url(url: str) -> bool:
    try:
        u = urlparse(url)
    except ValueError:
        return False
    local = u.hostname in ("localhost", "127.0.0.1", "::1")
    return (u.scheme == "https" or (u.scheme == "http" and local)) and not u.username and u.path in ("", "/") and not u.query


Opener = Callable[..., Any]


class GroveConnector:
    name = "grove"
    capabilities = (
        Capability("grove.list_tasks", "tasks:read", "read"),
        Capability("grove.create_task", "tasks:write", "change, needs confirmation"),
        Capability("grove.reschedule_task", "tasks:write", "change, needs confirmation"),
        Capability("grove.set_priority", "tasks:write", "change, needs confirmation"),
        Capability("grove.complete_task", "tasks:write", "change, needs confirmation"),
        Capability("grove.delete_task", "tasks:delete", "delete, needs confirmation"),
        Capability("grove.show_schedule", "schedule:read", "read"),
        Capability("grove.schedule_block", "schedule:write", "change, needs confirmation"),
        Capability("grove.remove_block", "schedule:write", "change, needs confirmation"),
        Capability("grove.focus_summary", "focus:read", "read"),
    )

    def __init__(self, base_url: str, token: str, timeout: float = 10.0, opener: Opener = urllib.request.urlopen) -> None:
        if not valid_grove_url(base_url):
            raise ValueError("Use an https Grove address (http only on localhost).")
        if not token.startswith("gv1."):
            raise ValueError("That is not a Grove connector key.")
        u = urlparse(base_url)
        self.origin = f"{u.scheme}://{u.netloc}"
        self._token = token
        self.timeout = timeout
        self._open = opener

    # Reads are retried once after a network error or a 502/503/504, since a read can't change anything.
    # Writes are never retried: a write that timed out may already have been applied in Grove.
    READ_RETRY_DELAY = 0.4

    def _call(self, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        try:
            return self._call_once(path, body)
        except ConnectorError as e:
            if body is not None or not getattr(e, "transient", False):
                raise
        time.sleep(self.READ_RETRY_DELAY)
        return self._call_once(path, body)

    def _call_once(self, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        req = urllib.request.Request(
            self.origin + path,
            data=json.dumps(body).encode() if body is not None else None,
            method="POST" if body is not None else "GET",
            headers={"Authorization": f"Bearer {self._token}", **({"Content-Type": "application/json"} if body is not None else {})},
        )
        try:
            with self._open(req, timeout=self.timeout) as res:
                return json.loads(res.read(1_000_000) or b"{}")
        except urllib.error.HTTPError as e:
            try:
                msg = json.loads(e.read() or b"{}").get("error")
            except ValueError:
                msg = None
            codes = {400: "invalid", 401: "unauthorized", 403: "forbidden", 409: "conflict", 429: "rate-limited"}
            code = codes.get(e.code, "unavailable")
            text = {
                "unauthorized": "Grove rejected ARC's key (revoked or replaced). Reconnect Grove in its Settings.",
                "unavailable": "Grove is unavailable right now.",
            }.get(code, msg or "Grove refused the request.")
            err = ConnectorError(code, text)
            err.transient = e.code in (502, 503, 504)  # type: ignore[attr-defined]
            raise err from None
        except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError, OSError):
            err = ConnectorError("unavailable", "Grove is unavailable right now.")
            err.transient = True  # type: ignore[attr-defined]
            raise err from None
        except ValueError:
            raise ConnectorError("invalid", "Grove returned an unreadable response.") from None

    def status(self) -> dict[str, Any]:
        try:
            return {"state": "connected", "tasks": len(self.list_tasks().tasks)}
        except ConnectorError as e:
            return {"state": e.code, "message": str(e)}

    def list_tasks(self) -> TaskList:
        data = self._call("/api/connector/v1/tasks")
        if not isinstance(data.get("revision"), int) or not isinstance(data.get("tasks"), list):
            raise ConnectorError("invalid", "Grove returned an unexpected task list.")
        return TaskList(data["revision"], str(data.get("today", "")), str(data.get("timezone", "")), tuple(GroveTask.parse(t) for t in data["tasks"]))

    def schedule(self, day: str) -> Day:
        data = self._call(f"/api/connector/v1/schedule?from={day}&days=1")
        days = data.get("days")
        if not isinstance(data.get("revision"), int) or not isinstance(days, list) or len(days) != 1 or not isinstance(days[0].get("blocks"), list):
            raise ConnectorError("invalid", "Grove returned an unexpected schedule.")
        return Day(data["revision"], str(days[0].get("date", day)), tuple(Block.parse(b) for b in days[0]["blocks"]))

    def focus(self, days: int = 7) -> Focus:
        data = self._call(f"/api/connector/v1/focus?days={int(days)}")
        try:
            return Focus(int(data["totalMinutes"]), len(data["sessions"]), int(data["dailyGoalMinutes"]), int(data.get("focusMinutes") or 0))
        except (KeyError, TypeError, ValueError):
            raise ConnectorError("invalid", "Grove returned unexpected focus records.") from None

    def submit(self, revision: int, op: dict[str, Any]) -> str:
        """Send one typed operation. Returns its id, which is also Grove's
        idempotency key and receipt id (used for Undo)."""
        op_id = str(uuid.uuid4())
        self._call("/api/connector/v1/actions", {"id": op_id, "revision": revision, "op": op})
        return op_id

    def task_op(self, expected: GroveTask, op: dict[str, Any]) -> str:
        """Re-read Grove, refuse if the task changed since the proposal, then
        submit `op` with the task as Grove now holds it as `expected`."""
        fresh = self.list_tasks()
        current = next((t for t in fresh.tasks if t.id == expected.id), None)
        if current != expected:
            raise ConnectorError("conflict", "That Grove task changed since ARC proposed this. Nothing was saved.")
        return self.submit(fresh.revision, {**op, "taskId": current.id, "expected": asdict(current)})

    def create_task(self, task: dict[str, str]) -> str:
        return self.submit(self.list_tasks().revision, {"type": "task.create", "task": task})

    def update_task(self, expected: GroveTask, changes: dict[str, Any]) -> str:
        allowed = {"due", "priority", "title"}
        if not changes or set(changes) - allowed:
            raise ConnectorError("invalid", "Only due date, priority or title can change.")
        return self.task_op(expected, {"type": "task.update", "changes": changes})

    def block_op(self, day: str, expected: dict[str, Any] | None, op: dict[str, Any]) -> str:
        """Re-read the day, refuse if the block changed since the proposal."""
        fresh = self.schedule(day)
        current = next((b for b in fresh.blocks if expected and b.id == expected["id"]), None)
        if (current.input() if current else None) != expected:
            raise ConnectorError("conflict", "That Clock block changed since ARC proposed this. Nothing was saved.")
        return self.submit(fresh.revision, op)

    def undo(self, op_id: str) -> None:
        self._call("/api/connector/v1/undo", {"id": op_id})
