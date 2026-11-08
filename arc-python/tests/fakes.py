"""Test doubles: a scripted model, a fake LM Studio and a fake Grove connector
API, all on loopback with free ports. Only synthetic data."""

from __future__ import annotations

import copy
import json
import re
import socket
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable

from arc_agent.llm import ModelError, ModelStatus


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class ScriptedModel:
    """Routes by a function of the request text; no network."""

    def __init__(self, route: Callable[[str], dict[str, str]] | None = None, state: str = "ready", pick: Callable[[list, list], str] | None = None,
                 plan: Callable[[str], list[dict[str, str]]] | None = None) -> None:
        self.route = route or (lambda text: {"tool": "chat"})
        self.plan = plan  # splits a multi-step request into steps (none by default: requests route as one step)
        self.state = state
        self.pick = pick  # chooses the briefing's next task from (candidates, memory)
        self.calls: list[Any] = []

    def status(self) -> ModelStatus:
        return ModelStatus(self.state, "qwen3.5-9b", "Qwen3.5 9B")

    def complete(self, messages, schema=None, max_tokens=300):
        self.calls.append(messages)
        if self.state != "ready":
            raise ModelError(f"model_{self.state}", "The local model is not available.")
        if schema is None:
            return "Hello from the scripted model."
        if "taskId" in schema["properties"] and "tool" not in schema["properties"]:
            data = json.loads(messages[-1]["content"])
            ids = schema["properties"]["taskId"]["enum"]
            return {"taskId": self.pick(data["candidates"], data["confirmedMemory"]) if self.pick else ids[0]}
        request = json.loads(messages[-1]["content"])["request"]
        if "steps" in schema["properties"]:
            item = schema["properties"]["steps"]["items"]["properties"]
            return {"steps": [{**{k: "" for k in item}, **st} for st in (self.plan(request) if self.plan else [])]}
        out = {k: "" for k in schema["properties"]}
        out["tool"] = "chat"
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
OP_SCOPE = {"task.create": "tasks:write", "task.update": "tasks:write", "task.complete": "tasks:write",
            "task.delete": "tasks:delete", "block.set": "schedule:write", "block.delete": "schedule:write"}
ALL_SCOPES = {"tasks:read", "tasks:write", "tasks:delete", "schedule:read", "schedule:write", "focus:read"}


class FakeGrove(_Server):
    """Implements /api/connector/v1 with Grove's rules: scopes, revision and
    expected-state checks, idempotent receipts, and Undo only while the task
    or day is exactly as the operation left it."""

    def __init__(self, tasks: list[dict[str, Any]], token: str = TOKEN, today: str = "2026-11-04") -> None:
        self.tasks, self.token, self.revision, self.receipts, self.down = copy.deepcopy(tasks), token, 1, {}, False
        self.today, self.days, self.scopes = today, {}, set(ALL_SCOPES)
        self.sessions = [{"date": today, "minutes": 25, "task": "Synthetic focus"}]
        super().__init__(lambda srv: type("H", (BaseHTTPRequestHandler,), {
            "log_message": lambda *a: None,
            "do_GET": lambda h: srv._handle(h, "GET"),
            "do_POST": lambda h: srv._handle(h, "POST"),
        }))

    def _need(self, h, scope: str) -> bool:
        if scope in self.scopes:
            return True
        _json(h, 403, {"error": f"ARC's Grove key lacks {scope}."})
        return False

    @staticmethod
    def _view(b: dict[str, Any]) -> dict[str, Any]:
        out = {"id": b["id"], "start": round(b["s"] * 60), "end": round(b["e"] * 60), "title": b["title"], "color": b["color"]}
        if b.get("taskId"):
            out["taskId"] = b["taskId"]
        return out

    def _snap(self, kind: str, key: str) -> Any:
        if kind == "task":
            return copy.deepcopy(next((t for t in self.tasks if t["id"] == key), None))
        return copy.deepcopy(self.days.get(key, []))

    def _handle(self, h, method: str) -> None:
        if self.down:
            return _json(h, 503, {"error": "Grove could not save. Nothing changed."})
        if h.headers.get("Authorization") != f"Bearer {self.token}":
            return _json(h, 401, {"error": "Unauthorized."})
        path, _, query = h.path.partition("?")
        params = dict(p.split("=", 1) for p in query.split("&") if "=" in p)
        if method == "GET" and path == "/api/connector/v1/tasks":
            if self._need(h, "tasks:read"):
                _json(h, 200, {"revision": self.revision, "today": self.today, "timezone": "Asia/Kolkata", "tasks": self.tasks})
            return
        if method == "GET" and path == "/api/connector/v1/schedule":
            if self._need(h, "schedule:read"):
                day = params.get("from", self.today)
                blocks = [self._view(b) for b in self.days.get(day, [])]
                _json(h, 200, {"revision": self.revision, "today": self.today, "timezone": "Asia/Kolkata", "days": [{"date": day, "source": "day", "blocks": blocks}]})
            return
        if method == "GET" and path == "/api/connector/v1/focus":
            if self._need(h, "focus:read"):
                total = sum(x["minutes"] for x in self.sessions)
                _json(h, 200, {"revision": self.revision, "today": self.today, "sessions": self.sessions, "totalMinutes": total, "dailyGoalMinutes": 120, "focusMinutes": 45})
            return
        body = json.loads(h.rfile.read(int(h.headers.get("Content-Length") or 0)) or b"{}")
        if path == "/api/connector/v1/actions":
            return self._action(h, body)
        if path == "/api/connector/v1/undo":
            return self._undo(h, body)
        _json(h, 404, {"error": "Not found."})

    def _action(self, h, body: dict[str, Any]) -> None:
        op = body["op"]
        t = op["type"]
        if not self._need(h, OP_SCOPE[t]):
            return
        if body["id"] in self.receipts:
            return _json(h, 200, {"revision": self.revision, "receipt": {"id": body["id"]}, "replay": True})
        if body["revision"] != self.revision:
            return _json(h, 409, {"error": "Grove changed since this was prepared. Read it again."})
        if t == "task.create":
            new = {"id": str(uuid.uuid4()), "done": False, **op["task"]}
            kind, key, before = "task", new["id"], None
            self.tasks.append(new)
        elif t.startswith("task."):
            task = next((x for x in self.tasks if x["id"] == op["taskId"]), None)
            if task is None or task != op["expected"]:
                return _json(h, 409, {"error": "That task changed in Grove. Read it again."})
            kind, key, before = "task", task["id"], copy.deepcopy(task)
            if t == "task.update":
                task.update(op["changes"])
            elif t == "task.complete":
                task["done"] = True
            else:
                self.tasks.remove(task)
        else:
            day = op["date"]
            blocks = self.days.setdefault(day, [])
            block_id = op.get("blockId") or op["block"]["id"]
            existing = next((b for b in blocks if b["id"] == block_id), None)
            if existing != op["expected"]:
                return _json(h, 409, {"error": "That Clock block changed in Grove. Read the schedule again."})
            kind, key, before = "day", day, copy.deepcopy(blocks)
            if existing:
                blocks.remove(existing)
            if t == "block.set":
                blocks.append(dict(op["block"]))
                blocks.sort(key=lambda b: b["s"])
        self.revision += 1
        self.receipts[body["id"]] = {"kind": kind, "key": key, "before": before, "after": self._snap(kind, key), "type": t}
        _json(h, 200, {"revision": self.revision, "receipt": {"id": body["id"]}})

    def _undo(self, h, body: dict[str, Any]) -> None:
        r = self.receipts.get(body["id"])
        if not r:
            return _json(h, 409, {"error": "Nothing to undo for that id."})
        if not self._need(h, OP_SCOPE[r["type"]]):
            return
        if self._snap(r["kind"], r["key"]) != r["after"]:
            return _json(h, 409, {"error": "That changed in Grove after ARC's change, so Undo is not safe."})
        if r["kind"] == "day":
            self.days[r["key"]] = r["before"]
        else:
            idx = next((i for i, x in enumerate(self.tasks) if x["id"] == r["key"]), None)
            if idx is not None:
                self.tasks.pop(idx)
            if r["before"] is not None:
                self.tasks.insert(len(self.tasks) if idx is None else idx, r["before"])
        del self.receipts[body["id"]]
        self.revision += 1
        _json(h, 200, {"revision": self.revision, "undone": body["id"]})


SYNTHETIC_TASKS = [
    {"id": "t-java", "title": "Synthetic Java assignment", "due": "2026-11-04", "subject": "Java", "priority": "high", "done": False},
    {"id": "t-portfolio", "title": "Synthetic portfolio research", "due": "2026-11-07", "subject": "Projects", "priority": "low", "done": False},
    {"id": "t-done", "title": "Synthetic finished essay", "due": "2026-11-01", "subject": "English", "priority": "medium", "done": True},
]


def fixture_router(request: str) -> dict[str, str]:
    """Deterministic stand-in for Qwen's routing, mirroring
    scripts/arc-fixture-model.mjs. Real-model runs replace it."""
    t = request.lower()
    found = re.search(r"\d{4}-\d{2}-\d{2}", request)
    day = found[0] if found else ""
    time = ""
    if m := re.search(r"\bat (\d{1,2}):(\d{2})\b", t):
        time = f"{int(m[1]):02d}:{m[2]}"
    elif m := re.search(r"\bat (\d{1,2}) ?(am|pm)\b", t):
        time = f"{int(m[1]) % 12 + (12 if m[2] == 'pm' else 0):02d}:00"
    # Everyday tools: daily rhythm, focus, media, exact answers
    if re.search(r"(turn off|stop|disable) (the |my )?(morning briefing|evening wrap)", t):
        return {"tool": "rhythm.set", "target": ("morning" if "morning" in t else "evening") + "_off"}
    if re.search(r"(every|each) morning at|morning briefing at", t):
        return {"tool": "rhythm.set", "target": "morning", "time": time}
    if re.search(r"wrap ?up (every|each) (evening|night) at|evening wrap-?up at", t):
        return {"tool": "rhythm.set", "target": "evening", "time": time}
    if re.search(r"^(start|begin) (a )?(\d+)[- ]minute focus|^focus for", t):
        m = re.search(r"(\d+)[- ]?minute", t)
        on = re.search(r"\bon (.+)$", request, flags=re.I)
        return {"tool": "focus.start", "minutes": m[1] if m else "", "title": on[1] if on else ""}
    if re.search(r"(stop|end) (the |my )?focus", t):
        return {"tool": "focus.stop"}
    if re.search(r"(pause|play|resume) (the )?music|next (song|track)|skip (this )?(song|track)|volume|louder|quieter|^mute (the )?(music|sound)", t):
        return {"tool": "media.control"}
    if re.search(r"\d\s*%\s*of\s*\d|\d\s*(%|[-+*/^x])\s*\d|\btime in\b|days? until|what day is|battery|\d\s*(km|kg|miles?|lbs?|feet|ft|cm|c|f)\s+(in|to)\b", re.sub(r"\d{4}-\d{2}-\d{2}", " ", t)):
        return {"tool": "util.answer"}  # (ISO dates removed first: 2026-11-04 is not arithmetic)
    # Personal-assistant intents (reminders, watchers, routines, reviews, screen)
    if re.search(r"wrap up|end of (the )?day", t):
        return {"tool": "review.evening"}
    if re.search(r"weekly review|review my week|my week", t):
        return {"tool": "review.week"}
    if t.startswith("remind me"):
        m = re.search(r"in (\d+) minutes", t)
        return {"tool": "reminder.create", "text": re.sub(r"^remind me (to |about )?|\s+(in \d+ minutes|at \S+)$", "", request, flags=re.I), "time": time, "minutes": m[1] if m else "", "due": day}
    if re.search(r"(list|show|what are) my reminders|^my reminders", t):
        return {"tool": "reminder.list"}
    if re.search(r"^cancel .*(remind|watch)|^stop (telling|watching)", t):
        return {"tool": "reminder.cancel"}
    if re.search(r"tell me when .*overdue|warn me .*overdue", t):
        return {"tool": "watch.create", "target": "overdue"}
    if re.search(r"(every|each) morning", t):
        return {"tool": "watch.create", "target": "due_today"}
    if re.search(r"(routine|workflow) (called|named)", t):
        return {"tool": "routine.create"}
    if re.search(r"list my routines|^my routines", t):
        return {"tool": "routine.list"}
    if re.match(r"^delete (the|my) .*routine", t):
        return {"tool": "routine.delete", "target": re.sub(r"^delete (the|my) |\s*routine$", "", t)}
    if re.match(r"^(start|run) my ", t):
        return {"tool": "routine.run", "target": t.split(" ", 2)[2]}
    if re.search(r"on my screen|what's on (my )?screen|this error", t):
        return {"tool": "screen.describe"}
    if re.search(r"plan (for )?today|what do i have today|brief me|my day", t):
        return {"tool": "briefing.today"}
    # P8 intents
    if re.match(r"^(actually|no,|correction)", t):
        return {"tool": "memory.correct"}
    if t.startswith("forget "):
        return {"tool": "memory.forget"}
    if re.search(r"falling behind|behind on", t):
        return {"tool": "review.behind"}
    if re.search(r"active projects|my projects", t):
        return {"tool": "review.projects"}
    if re.search(r"what changed|since (our|my) last", t):
        return {"tool": "review.changes"}
    if re.search(r"what should i (work on|do|prioriti)|best way to finish|prioriti[sz]e|what next", t):
        m = re.search(r"(\d+) minutes", t)
        return {"tool": "plan.next", "minutes": m[1] if m else ""}
    if re.match(r"^(i want to|help me (learn|improve|get better)|i'd like to (learn|get better))", t):
        return {"tool": "plan.goal"}
    if re.search(r"github|commits|coding project progress", t):
        m = re.search(r"[\w.-]+/[\w.-]+", request)
        return {"tool": "github.recent_activity", "target": m[0] if m else ""}
    if t.startswith("open "):
        return {"tool": "desktop.open_app", "target": request[5:]}
    if re.match(r"^(summari[sz]e|read) ", t):
        return {"tool": "files.summarize", "target": re.sub(r"^(summari[sz]e|read)\s+(my\s+)?", "", request, flags=re.I)}
    if re.match(r"^find .*file", t):
        return {"tool": "files.find", "target": re.sub(r"\s*files?$", "", re.sub(r"^find\s+(my\s+)?", "", request, flags=re.I), flags=re.I)}
    if "calendar" in t:
        return {"tool": "calendar.list_events", "due": day}
    if t.startswith("echo "):
        return {"tool": "system.echo", "text": request[5:]}
    if t.startswith("remember"):
        return {"tool": "memory.remember", "text": re.sub(r"^remember( that)?\s*", "", request, flags=re.I), "kind": "goal"}
    if re.search(r"what do i|do you remember", t):
        return {"tool": "memory.recall"}
    if re.match(r"^(add|create) (a )?task", t):
        title = re.sub(r"\s+due .*$", "", re.sub(r"^(add|create) (a )?task( called)?\s*", "", request, flags=re.I), flags=re.I)
        return {"tool": "grove.create_task", "title": title, "due": day}
    if re.match(r"^remove .* from (my )?(grove )?clock", t):
        return {"tool": "grove.remove_block", "title": request, "due": day}
    if time:
        m = re.search(r"for (\d+) minutes", t)
        return {"tool": "grove.schedule_block", "task_query": request, "due": day, "time": time, "minutes": m[1] if m else ""}
    if t.startswith("delete"):
        return {"tool": "grove.delete_task", "task_query": request}
    if re.search(r"\b(complete|done)\b", t):
        return {"tool": "grove.complete_task", "task_query": request}
    if re.search(r"\bmove\b", t):
        return {"tool": "grove.reschedule_task", "task_query": request, "due": day}
    if "priority" in t:
        m = re.search(r"\b(high|medium|low)\b", t)
        return {"tool": "grove.set_priority", "task_query": request, "priority": m[1] if m else ""}
    if re.search(r"\bfocus\b", t):
        return {"tool": "grove.focus_summary"}
    if re.search(r"schedule|clock", t):
        return {"tool": "grove.show_schedule", "due": day}
    if "tasks" in t:
        return {"tool": "grove.list_tasks"}
    return {"tool": "chat"}
