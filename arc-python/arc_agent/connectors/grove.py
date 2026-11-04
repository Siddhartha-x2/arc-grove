"""Grove connector: talks only to Grove's documented connector API
(/api/connector/v1) with a scoped, revocable key the owner creates in Grove's
Settings. No database access, no browser session, no Grove tab required."""

from __future__ import annotations

import json
import socket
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
        Capability("grove.reschedule_task", "tasks:write", "change, needs confirmation"),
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

    def _call(self, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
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
            codes = {401: "unauthorized", 403: "forbidden", 409: "conflict", 429: "rate-limited"}
            code = codes.get(e.code, "unavailable")
            text = {
                "unauthorized": "Grove rejected ARC's key (revoked or replaced). Reconnect Grove in its Settings.",
                "unavailable": "Grove is unavailable right now.",
            }.get(code, msg or "Grove refused the request.")
            raise ConnectorError(code, text) from None
        except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError, OSError):
            raise ConnectorError("unavailable", "Grove is unavailable right now.") from None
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

    def update_task(self, expected: GroveTask, changes: dict[str, Any]) -> str:
        """Re-read Grove, refuse if the task changed, then submit one typed
        task.update. Returns the receipt id (also the idempotency key)."""
        allowed = {"due", "priority", "title"}
        if not changes or set(changes) - allowed:
            raise ConnectorError("invalid", "Only due date, priority or title can change.")
        fresh = self.list_tasks()
        current = next((t for t in fresh.tasks if t.id == expected.id), None)
        if current != expected:
            raise ConnectorError("conflict", "That Grove task changed since ARC proposed this. Nothing was saved.")
        op_id = str(uuid.uuid4())
        self._call(
            "/api/connector/v1/actions",
            {"id": op_id, "revision": fresh.revision, "op": {"type": "task.update", "taskId": current.id, "expected": asdict(current), "changes": changes}},
        )
        return op_id

    def undo(self, op_id: str) -> None:
        self._call("/api/connector/v1/undo", {"id": op_id})
