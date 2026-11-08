"""MCP (Model Context Protocol) tool servers the owner adds: their tools become ARC tools.

Safety, in order of importance:
- **Only servers the owner adds**, by the full path to an existing program plus fixed arguments (never from the
  model). Started directly (no shell), with a small environment (no secrets inherited), in their own working folder
  under ARC's data folder, with stdin/stdout only.
- **Every call needs approval** and shows the exact arguments, unless the owner marks that one tool as read-only
  (`mcp-trust`). Calls are never confirmable by voice.
- **Arguments are checked** against the tool's own input schema, simplified to plain fields (text, numbers, yes/no,
  choices); tools needing anything else can't be used. The model fills them in a separate, schema-constrained call.
- **Everything a server says is untrusted data:** tool names are sanitised, descriptions shortened, results reduced
  to text and capped. ARC never follows instructions in them and never runs anything a result suggests.
- At most 5 servers and 20 tools each; requests time out; a stuck server is stopped.
"""

from __future__ import annotations

import json
import os
import queue
import re
import subprocess
import threading
import time
from pathlib import Path
from typing import Any

from . import ConnectorError

MAX_SERVERS = 5
MAX_TOOLS = 20
MAX_RESULT = 4000
NAME = re.compile(r"^[a-z][a-z0-9-]{0,23}$")
TOOL = re.compile(r"^[A-Za-z0-9_-]{1,48}$")
PROTOCOL = "2025-06-18"
_SAFE_ENV = ("SystemRoot", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "PATH", "PATHEXT", "COMSPEC", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
             "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS")


def _clean(text: Any, n: int) -> str:
    t = "".join(ch for ch in str(text or "") if ch.isprintable() or ch == "\n")
    t = re.sub(r"[ \t]+", " ", t).strip()
    return t[: n - 1] + "…" if len(t) > n else t


def valid_server_args(a: Any) -> bool:
    return isinstance(a, list) and len(a) <= 8 and all(isinstance(x, str) and 0 < len(x) <= 300 and chr(0) not in x and "\n" not in x for x in a)


def simple_schema(schema: Any) -> dict[str, Any] | None:
    """The tool's inputs as plain fields ARC can check, or None when it needs more than ARC accepts."""
    if not isinstance(schema, dict):
        return {"type": "object", "properties": {}, "required": [], "additionalProperties": False}
    props = schema.get("properties") or {}
    if not isinstance(props, dict) or len(props) > 8:
        return None
    out: dict[str, Any] = {}
    for k, v in props.items():
        if not isinstance(k, str) or not TOOL.match(k) or not isinstance(v, dict):
            return None
        t = v.get("type")
        if t == "string":
            p: dict[str, Any] = {"type": "string", "maxLength": min(int(v.get("maxLength", 500) or 500), 500)}
            if isinstance(v.get("enum"), list) and v["enum"] and all(isinstance(e, str) and len(e) <= 80 for e in v["enum"]):
                p["enum"] = v["enum"][:30]
        elif t in ("integer", "number", "boolean"):
            p = {"type": t}
        else:
            return None
        if v.get("description"):
            p["description"] = _clean(v["description"], 120)
        out[k] = p
    req = [r for r in schema.get("required", []) if r in out] if isinstance(schema.get("required"), list) else []
    return {"type": "object", "properties": out, "required": req, "additionalProperties": False}


def check_args(schema: dict[str, Any], args: Any) -> dict[str, Any]:
    if not isinstance(args, dict):
        raise ConnectorError("invalid", "The tool's inputs weren't an object.")
    props = schema["properties"]
    extra = set(args) - set(props)
    if extra:
        raise ConnectorError("invalid", f"Unknown inputs: {', '.join(sorted(extra))}.")
    clean: dict[str, Any] = {}
    for k, p in props.items():
        v = args.get(k)
        if v in (None, ""):
            if k in schema["required"]:
                raise ConnectorError("invalid", f"The tool needs “{k}”.")
            continue
        t = p["type"]
        ok = (t == "string" and isinstance(v, str) and len(v) <= p["maxLength"] and (not p.get("enum") or v in p["enum"])) or \
             (t == "boolean" and isinstance(v, bool)) or \
             (t == "integer" and isinstance(v, int) and not isinstance(v, bool) and abs(v) < 10**12) or \
             (t == "number" and isinstance(v, (int, float)) and not isinstance(v, bool) and abs(v) < 1e12)
        if not ok:
            raise ConnectorError("invalid", f"“{k}” isn't a valid {t}.")
        clean[k] = v
    return clean


class McpServer:
    """One stdio MCP server process, spoken to with JSON-RPC 2.0 (one request at a time)."""

    def __init__(self, name: str, path: str, args: list[str], workdir: Path, timeout: float = 20.0) -> None:
        self.name, self.path, self.args, self.workdir, self.timeout = name, path, args, workdir, timeout
        self.proc: subprocess.Popen[bytes] | None = None
        self._out: queue.Queue[dict[str, Any] | None] = queue.Queue(maxsize=500)  # a chatty server can't fill memory
        self._lock = threading.Lock()
        self._id = 0
        self.tools: list[dict[str, Any]] = []
        self.error = ""

    def _reader(self, stream: Any) -> None:
        for raw in iter(stream.readline, b""):
            if len(raw) > 2_000_000:
                continue
            try:
                msg = json.loads(raw)
            except ValueError:
                continue  # servers sometimes log to stdout: ignore anything that isn't a message
            if isinstance(msg, dict) and ("id" in msg):  # notifications are dropped: ARC only needs replies
                try:
                    self._out.put(msg, timeout=5)
                except queue.Full:
                    continue
        try:
            self._out.put(None, timeout=5)
        except queue.Full:
            pass

    def start(self) -> None:
        self.workdir.mkdir(parents=True, exist_ok=True)
        env = {k: v for k, v in os.environ.items() if k.upper() in {e.upper() for e in _SAFE_ENV}}
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            self.proc = subprocess.Popen([self.path, *self.args], shell=False, cwd=str(self.workdir), env=env, creationflags=flags,
                                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, close_fds=True)
        except OSError as e:
            raise ConnectorError("unavailable", f"The {self.name} tool server couldn't start ({e.__class__.__name__}).") from None
        threading.Thread(target=self._reader, args=(self.proc.stdout,), daemon=True, name=f"mcp-{self.name}").start()
        self.request("initialize", {"protocolVersion": PROTOCOL, "capabilities": {}, "clientInfo": {"name": "ARC", "version": "1"}})
        self._send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        listed = self.request("tools/list", {})
        tools = listed.get("tools") if isinstance(listed, dict) else None
        self.tools = []
        for t in (tools if isinstance(tools, list) else [])[:MAX_TOOLS]:
            if not isinstance(t, dict) or not isinstance(t.get("name"), str) or not TOOL.match(t["name"]):
                continue
            schema = simple_schema(t.get("inputSchema"))
            if schema is None:
                continue
            ann = t.get("annotations") if isinstance(t.get("annotations"), dict) else {}
            self.tools.append({"name": t["name"], "description": _clean(t.get("description", ""), 200), "schema": schema,
                               "says_read_only": ann.get("readOnlyHint") is True})

    def _send(self, msg: dict[str, Any]) -> None:
        if not self.proc or self.proc.poll() is not None or not self.proc.stdin:
            raise ConnectorError("unavailable", f"The {self.name} tool server isn't running.")
        try:
            self.proc.stdin.write(json.dumps(msg).encode() + b"\n")
            self.proc.stdin.flush()
        except OSError:
            raise ConnectorError("unavailable", f"The {self.name} tool server stopped.") from None

    def request(self, method: str, params: dict[str, Any]) -> Any:
        with self._lock:
            self._id += 1
            rid = self._id
            self._send({"jsonrpc": "2.0", "id": rid, "method": method, "params": params})
            deadline = time.monotonic() + self.timeout
            while True:
                left = deadline - time.monotonic()
                if left <= 0:
                    self.stop()
                    raise ConnectorError("timeout", f"The {self.name} tool server took too long, so ARC stopped it.")
                try:
                    msg = self._out.get(timeout=left)
                except queue.Empty:
                    continue
                if msg is None:
                    raise ConnectorError("unavailable", f"The {self.name} tool server stopped.")
                if msg.get("id") != rid:
                    if "method" in msg and "id" in msg:  # a request from the server (sampling, roots...): ARC offers none
                        self._send({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": "Not supported by ARC"}})
                    continue
                if "error" in msg:
                    err = msg["error"] if isinstance(msg["error"], dict) else {}
                    raise ConnectorError("failed", f"The {self.name} tool server refused: {_clean(err.get('message', 'error'), 160)}")
                return msg.get("result")

    def call(self, tool: str, args: dict[str, Any]) -> str:
        result = self.request("tools/call", {"name": tool, "arguments": args})
        if not isinstance(result, dict):
            raise ConnectorError("failed", "The tool returned nothing ARC can read.")
        parts = [c.get("text", "") for c in result.get("content", []) if isinstance(c, dict) and c.get("type") == "text"] if isinstance(result.get("content"), list) else []
        text = _clean("\n".join(str(p) for p in parts), MAX_RESULT) or "(The tool returned no text.)"
        if result.get("isError"):
            raise ConnectorError("failed", f"The tool reported an error: {text[:300]}")
        return text

    def running(self) -> bool:
        return bool(self.proc and self.proc.poll() is None)

    def stop(self) -> None:
        p, self.proc = self.proc, None
        if p and p.poll() is None:
            try:
                p.terminate()
                p.wait(3)
            except Exception:
                try:
                    p.kill()
                except Exception:
                    pass


class McpManager:
    """The owner's MCP servers (mcp.json): add, remove, trust tools, and start them on demand."""

    name = "mcp"
    capabilities = ()

    def __init__(self, data_dir: Path) -> None:
        self.file = data_dir / "mcp.json"
        self.root = data_dir / "mcp"
        self.servers: dict[str, McpServer] = {}
        self._lock = threading.Lock()

    def config(self) -> dict[str, Any]:
        try:
            d = json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            return {}
        out = {}
        for n, s in (d.items() if isinstance(d, dict) else []):
            if NAME.match(str(n)) and isinstance(s, dict) and isinstance(s.get("path"), str) and valid_server_args(s.get("args", [])):
                trusted = [t for t in s.get("trusted", []) if isinstance(t, str) and TOOL.match(t)] if isinstance(s.get("trusted"), list) else []
                out[n] = {"path": s["path"], "args": list(s.get("args", [])), "trusted": trusted}
        return dict(list(out.items())[:MAX_SERVERS])

    def _save(self, d: dict[str, Any]) -> None:
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, indent=2), "utf-8")
        tmp.replace(self.file)

    def add(self, name: str, path: str, args: list[str] | None = None) -> dict[str, Any]:
        n = str(name or "").strip().lower()
        if not NAME.match(n):
            raise ConnectorError("invalid", "Name the server with lowercase letters, digits or dashes (up to 24), starting with a letter.")
        p = str(path or "").strip()
        if not (os.path.isabs(p) and os.path.isfile(p)):
            raise ConnectorError("invalid", "Use the full path to the server's program (for example node.exe, python.exe or the server's .exe).")
        if not p.lower().endswith(".exe"):  # no .cmd/.bat: those run through cmd.exe, which parses arguments as commands
            raise ConnectorError("invalid", "Use the full path to a .exe program (for scripts, the interpreter, like node.exe, with the script as an argument).")
        a = list(args or [])
        if not valid_server_args(a):
            raise ConnectorError("invalid", "Arguments must be up to 8 plain strings.")
        d = self.config()
        if n not in d and len(d) >= MAX_SERVERS:
            raise ConnectorError("invalid", f"ARC keeps at most {MAX_SERVERS} tool servers.")
        d[n] = {"path": p, "args": a, "trusted": []}
        self._save(d)
        self.stop(n)
        return {"server": n}

    def remove(self, name: str) -> dict[str, Any]:
        d = self.config()
        found = d.pop(str(name or "").strip().lower(), None)
        self._save(d)
        self.stop(str(name or "").strip().lower())
        return {"removed": found is not None}

    def trust(self, server: str, tool: str, on: bool = True) -> dict[str, Any]:
        d = self.config()
        s = d.get(str(server or "").lower())
        if not s or not TOOL.match(str(tool or "")):
            raise ConnectorError("invalid", "No such server or tool name.")
        s["trusted"] = sorted(set(s["trusted"]) | {tool}) if on else [t for t in s["trusted"] if t != tool]
        self._save(d)
        return {"server": server, "trusted": s["trusted"]}

    def ensure(self, name: str) -> McpServer:
        """The running server (started now if needed)."""
        cfg = self.config().get(name)
        if not cfg:
            raise ConnectorError("not-connected", f"There's no tool server called {name}.")
        with self._lock:
            srv = self.servers.get(name)
            if srv and srv.running():
                return srv
            srv = McpServer(name, cfg["path"], cfg["args"], self.root / name)
            self.servers[name] = srv
        try:
            srv.start()
        except ConnectorError as e:
            srv.error = str(e)
            srv.stop()
            raise
        return srv

    def start_all(self) -> dict[str, list[dict[str, Any]]]:
        """Start every configured server and return its usable tools (a server that fails is skipped)."""
        out = {}
        for n in self.config():
            try:
                out[n] = self.ensure(n).tools
            except ConnectorError:
                out[n] = []
        return out

    def status(self) -> dict[str, Any]:
        cfg = self.config()
        if not cfg:
            return {"state": "not-connected", "message": "No MCP tool servers added."}
        return {"state": "connected", "servers": {n: {"running": bool(self.servers.get(n) and self.servers[n].running()),
                                                       "tools": len(self.servers[n].tools) if n in self.servers else 0,
                                                       "error": self.servers[n].error if n in self.servers else ""} for n in cfg}}

    def stop(self, name: str | None = None) -> None:
        with self._lock:
            names = [name] if name else list(self.servers)
            for n in names:
                srv = self.servers.pop(n, None) if n else None
                if srv:
                    srv.stop()
