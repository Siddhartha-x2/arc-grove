"""Test doubles: a scripted model, a fake LM Studio and a fake Grove connector
API, all on loopback with free ports. Only synthetic data."""

from __future__ import annotations

import copy
import json
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable

from arc_agent.llm import ModelError, ModelStatus


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class ScriptedModel:
    """Routes by a function of the request text; no network."""

    def __init__(self, route: Callable[[str], dict[str, str]] | None = None, state: str = "ready") -> None:
        self.route = route or (lambda text: {"tool": "chat"})
        self.state = state
        self.calls: list[Any] = []

    def status(self) -> ModelStatus:
        return ModelStatus(self.state, "qwen3.5-9b", "Qwen3.5 9B")

    def complete(self, messages, schema=None, max_tokens=300):
        self.calls.append(messages)
        if self.state != "ready":
            raise ModelError(f"model_{self.state}", "The local model is not available.")
        if schema is None:
            return "Hello from the scripted model."
        request = json.loads(messages[-1]["content"])["request"]
        out = {"tool": "chat", "text": "", "kind": "", "task_query": "", "due": ""}
        out.update(self.route(request))
        return out


class _Server:
    def __init__(self, handler_factory) -> None:
        self.port = free_port()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", self.port), handler_factory(self))
        self.httpd.daemon_threads = True
        self.httpd.handle_error = lambda *a: None  # clients that time out on purpose
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    @property
    def origin(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


def _json(h: BaseHTTPRequestHandler, code: int, value: Any) -> None:
    body = json.dumps(value).encode() if not isinstance(value, bytes) else value
    h.send_response(code)
    h.send_header("Content-Type", "application/json")
    h.send_header("Content-Length", str(len(body)))
    h.end_headers()
    h.wfile.write(body)


class FakeLMStudio(_Server):
    """mode: ok | unloaded | malformed | tool_calls | length | slow | http500"""

    def __init__(self, mode: str = "ok", content: str = '{"tool":"chat"}') -> None:
        self.mode, self.content, self.requests = mode, content, []
        super().__init__(lambda srv: type("H", (BaseHTTPRequestHandler,), {
            "log_message": lambda *a: None,
            "do_GET": lambda h: srv._get(h),
            "do_POST": lambda h: srv._post(h),
        }))

    def _get(self, h) -> None:
        loaded = [] if self.mode == "unloaded" else [{"id": "qwen3.5-9b"}]
        _json(h, 200, {"models": [{"type": "llm", "key": "qwen/qwen3.5-9b", "display_name": "Qwen3.5 9B", "loaded_instances": loaded}]})

    def _post(self, h) -> None:
        body = json.loads(h.rfile.read(int(h.headers["Content-Length"])))
        self.requests.append(body)
        if self.mode == "slow":
            threading.Event().wait(2)
        if self.mode == "http500":
            return _json(h, 500, {"error": "boom"})
        if self.mode == "malformed":
            return _json(h, 200, b"not json")
        msg: dict[str, Any] = {"role": "assistant", "content": self.content}
        if self.mode == "tool_calls":
            msg["tool_calls"] = [{"function": {"name": "x"}}]
        finish = "length" if self.mode == "length" else "stop"
        _json(h, 200, {"choices": [{"message": msg, "finish_reason": finish}]})


TOKEN = "gv1.dGVzdA.0123456789abcdef.synthetic-secret"


class FakeGrove(_Server):
    """Implements the slice of /api/connector/v1 ARC uses, with Grove's rules
    for revision, expected-state and idempotent receipts."""

    def __init__(self, tasks: list[dict[str, Any]], token: str = TOKEN) -> None:
        self.tasks, self.token, self.revision, self.receipts, self.down = copy.deepcopy(tasks), token, 1, {}, False
        super().__init__(lambda srv: type("H", (BaseHTTPRequestHandler,), {
            "log_message": lambda *a: None,
            "do_GET": lambda h: srv._handle(h, "GET"),
            "do_POST": lambda h: srv._handle(h, "POST"),
        }))

    def _handle(self, h, method: str) -> None:
        if self.down:
            return _json(h, 503, {"error": "Grove could not save. Nothing changed."})
        if h.headers.get("Authorization") != f"Bearer {self.token}":
            return _json(h, 401, {"error": "Unauthorized."})
        if method == "GET" and h.path == "/api/connector/v1/tasks":
            return _json(h, 200, {"revision": self.revision, "today": "2026-11-04", "timezone": "Asia/Kolkata", "tasks": self.tasks})
        body = json.loads(h.rfile.read(int(h.headers.get("Content-Length") or 0)) or b"{}")
        if h.path == "/api/connector/v1/actions":
            if body["id"] in self.receipts:
                return _json(h, 200, {"revision": self.revision, "receipt": self.receipts[body["id"]], "replay": True})
            if body["revision"] != self.revision:
                return _json(h, 409, {"error": "Grove changed since this was prepared. Read it again."})
            op = body["op"]
            task = next((t for t in self.tasks if t["id"] == op["taskId"]), None)
            if task is None or task != op["expected"]:
                return _json(h, 409, {"error": "That task changed in Grove. Read it again."})
            before = copy.deepcopy(task)
            task.update(op["changes"])
            self.revision += 1
            self.receipts[body["id"]] = {"id": body["id"], "before": before}
            return _json(h, 200, {"revision": self.revision, "receipt": self.receipts[body["id"]]})
        if h.path == "/api/connector/v1/undo":
            r = self.receipts.pop(body["id"], None)
            if not r:
                return _json(h, 409, {"error": "Nothing to undo."})
            for t in self.tasks:
                if t["id"] == r["before"]["id"]:
                    t.clear()
                    t.update(r["before"])
            self.revision += 1
            return _json(h, 200, {"revision": self.revision})
        _json(h, 404, {"error": "Not found."})


SYNTHETIC_TASKS = [
    {"id": "t-java", "title": "Synthetic Java assignment", "due": "2026-11-04", "subject": "Java", "priority": "high", "done": False},
    {"id": "t-portfolio", "title": "Synthetic portfolio research", "due": "2026-11-07", "subject": "Projects", "priority": "low", "done": False},
    {"id": "t-done", "title": "Synthetic finished essay", "due": "2026-11-01", "subject": "English", "priority": "medium", "done": True},
]
