"""The ARC service: own process, data folder, identity, memory, credentials,
tools, approvals and a loopback HTTP API. It needs neither Grove nor the Node
companion. Local clients authenticate with the control token from the private
ARC folder and send no Origin header. ARC's own window (/ui) uses a separate
window session that is accepted only from ARC's own origin; every other
browser origin is refused."""

from __future__ import annotations

import json
import logging
import os
import re
import secrets as pysecrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse

from .agent import Agent
from .approvals import ApprovalQueue
from .config import Settings
from .connectors import ConnectorError, ConnectorRegistry
from .connectors.desktop import DesktopConnector
from .connectors.files import FilesConnector
from .connectors.feeds import FeedsConnector
from .connectors.mcp import McpManager
from .connectors.github import GithubConnector
from .connectors.google_calendar import CALLBACK_PATH, CalendarConnector, CalendarStore, GoogleCalendar
from .connectors.http import Transport, default_transport
from .connectors.grove import GroveConnector, valid_grove_url
from .identity import load_or_create_profile
from .instance import ExclusiveServer, InstanceLock
from .llm import LMStudioProvider, ModelProvider
from .memory import MemoryStore, MemoryStoreError
from .preferences import PreferenceStore
from .file_finder import FileIndex
from .scene_art import SceneArt
from .scheduler import Job, Scheduler
from .proactive import ProactiveEngine, ProactiveStore, parse_hm
from .secrets import SecretStore
from .sessions import SessionStore
from .ui_support import EventFeed, UiSessions
from .voice import MAX_WAV, SpeechToText, TextToSpeech, VoiceError
from .voice.whisper import WhisperEngine
from .voice.windows_speech import WindowsSpeech

log = logging.getLogger("arc")

# whisper.cpp prompt while listening for "Hey Arc": names the assistant without
# repeating the phrase (a repeated phrase is treated as already said and dropped).
WAKE_PROMPT = "Voice commands for an assistant named Arc."

# Proposals a spoken "yes" may confirm: reversible, clearly described changes.
# Everything else (deletions, removals) needs a visible confirmation.
# ARC's window design: a built page goes in arc_agent/ui. The first design was removed on 2026-11-05 pending a
# redesign; the backend it used (one-time sign-in, window sessions, /v1/events, /v1/overview, /v1/skills) stays.
UI_DIR = Path(__file__).with_name("ui")
UI_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
            ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".ico": "image/x-icon"}
UI_CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' data: blob:; "
          "media-src 'self' blob:; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")


def window_available() -> bool:
    """True once a window design is built into arc_agent/ui."""
    return (UI_DIR / "index.html").is_file()


def ui_file(path: str) -> tuple[Path, str] | None:
    """Map /ui, /ui/ and /ui/<built file> to a file inside the built window; nothing else."""
    if path in ("/ui", "/ui/"):
        rel = "index.html"
    elif path.startswith("/ui/"):
        rel = path[4:]
    else:
        return None
    import re as _re

    if not _re.fullmatch(r"(assets/)?[A-Za-z0-9][A-Za-z0-9._-]{0,120}", rel) or ".." in rel:
        return None
    f = (UI_DIR / rel).resolve()
    if UI_DIR.resolve() not in f.parents or not f.is_file() or f.suffix not in UI_TYPES:
        return None
    return f, UI_TYPES[f.suffix]


# A window session may not shut ARC down, mint sign-in codes, or change credentials, connectors or lists.
UI_FORBIDDEN = {("POST", "/v1/shutdown"), ("POST", "/v1/ui/code"), ("POST", "/v1/assistant/state"),
                ("POST", "/v1/github/token"), ("DELETE", "/v1/github/token"),
                ("POST", "/v1/connectors/grove"), ("DELETE", "/v1/connectors/grove"),
                ("POST", "/v1/connectors/google-calendar/connect"), ("DELETE", "/v1/connectors/google-calendar"),
                ("POST", "/v1/apps"), ("DELETE", "/v1/apps"), ("POST", "/v1/folders"), ("DELETE", "/v1/folders"),
                ("POST", "/v1/github/repos"), ("DELETE", "/v1/github/repos"),
                ("POST", "/v1/news"), ("DELETE", "/v1/news"), ("POST", "/v1/weather"), ("DELETE", "/v1/weather"),
                ("POST", "/v1/mcp"), ("DELETE", "/v1/mcp"), ("POST", "/v1/mcp/trust"),
                ("POST", "/v1/email"), ("DELETE", "/v1/email"), ("POST", "/v1/web"),
                ("POST", "/v1/telegram/token"), ("DELETE", "/v1/telegram"), ("POST", "/v1/telegram/pair"), ("POST", "/v1/telegram/share")}

VOICE_CONFIRMABLE = frozenset({
    "grove.create_task", "grove.reschedule_task", "grove.set_priority", "grove.complete_task",
    "grove.schedule_block", "memory.remember", "desktop.open_app",
    "reminder.create", "watch.create", "routine.run",  # reversible; bundles, cancels and deletes need the screen
    "focus.start", "media.control", "rhythm.set",
    "files.open", "desktop.close_app",  # moving, renaming and tidying files need the screen
})


def make_provider(settings: Settings) -> ModelProvider:
    """LM Studio (the default), or the OpenAI-compatible server on this PC the owner chose with `cli model-server`."""
    from .llm import OpenAICompatProvider, model_config

    cfg = model_config(settings.data_dir)
    if cfg["kind"] == "openai":
        return OpenAICompatProvider(cfg["port"], cfg["model"], settings.lm_api_key, settings.model_timeout, embedding_model=cfg["embedding_model"])
    return LMStudioProvider(settings.lm_port, settings.lm_api_key, settings.model_timeout, embedding_model=settings.embedding_model)


def voice_ok(p: dict) -> bool:
    """A spoken "yes" may confirm it: one voice-safe change, or a plan whose every change is voice-safe."""
    if p.get("tool") == "plan.run":
        tools = (p.get("preview") or {}).get("tools") or []
        return bool(tools) and all(t in VOICE_CONFIRMABLE for t in tools)
    return p.get("tool") in VOICE_CONFIRMABLE


class ArcService:
    def __init__(
        self,
        settings: Settings,
        model: ModelProvider | None = None,
        protect_secrets: bool | None = None,
        now: Callable[[], float] = time.time,
        google_options: dict[str, Any] | None = None,
        calendar_reader: Callable[[str, str], list[dict[str, Any]]] | None = None,
        desktop_options: dict[str, Any] | None = None,
        github_transport: Transport = default_transport,
        feeds_transport: Transport = default_transport,
        telegram_transport: Transport = default_transport,
        email_options: dict[str, Any] | None = None,
        web_options: dict[str, Any] | None = None,
        stt: SpeechToText | None = None,
        tts: TextToSpeech | None = None,
    ) -> None:
        self.settings = settings
        settings.data_dir.mkdir(parents=True, exist_ok=True)
        self.profile = load_or_create_profile(settings.data_dir)
        self.memory = MemoryStore(settings.data_dir / "memory.sqlite3", self.profile.profile_id)
        self.secrets = SecretStore(settings.data_dir, protect_secrets)
        self.connectors = ConnectorRegistry()
        # Real Google sign-in stays off unless explicitly enabled (owner approval).
        g = google_options if google_options is not None else {
            "enabled": os.environ.get("ARC_GOOGLE_OAUTH") == "1",
            "client_id": os.environ.get("ARC_GOOGLE_CLIENT_ID", ""),
            "client_secret": os.environ.get("ARC_GOOGLE_CLIENT_SECRET", ""),
        }
        self.google = GoogleCalendar(port=settings.port, store=CalendarStore(self.secrets), now=now, **g)
        self.connectors.connect(CalendarConnector(reader=calendar_reader, google=None if calendar_reader else self.google))
        self.desktop = DesktopConnector(settings.data_dir, **(desktop_options or {}))
        self.files = FilesConnector(settings.data_dir)
        self.github = GithubConnector(settings.data_dir, self.secrets, github_transport, now)
        self.feeds = FeedsConnector(settings.data_dir, feeds_transport, now)
        from .connectors.email_imap import EmailConnector

        self.email = EmailConnector(settings.data_dir, self.secrets, **(email_options or {}))
        self.connectors.connect(self.email)
        from .connectors.web import WebConnector

        self.web = WebConnector(settings.data_dir, **(web_options or {}))
        self.connectors.connect(self.web)
        self.mcp = McpManager(settings.data_dir)  # MCP tool servers the owner adds; started when ARC starts
        for c in (self.desktop, self.files, self.github, self.feeds, self.mcp):
            self.connectors.connect(c)
        self.now = now
        self.model = model or make_provider(settings)
        self.approvals = ApprovalQueue(settings.data_dir)
        self.prefs = PreferenceStore(settings.data_dir)
        self.proactive = ProactiveStore(settings.data_dir)
        self.scene_art = SceneArt(settings.data_dir / "scenes")
        self.agent = Agent(self.model, self.memory, self.connectors, self.approvals, SessionStore(), prefs=self.prefs.get, now=now,
                           proactive=self.proactive, set_prefs=self.prefs.set)
        # Your phone, through your own Telegram bot (off until a token is set and a chat is paired).
        from .telegram import TelegramChannel

        self.telegram = TelegramChannel(settings.data_dir, self.secrets, self._phone_message, self.approvals, voice_ok, telegram_transport, now)
        self.connectors.connect(self.telegram)
        # A private index of what the owner's documents say, so files can be found by content and meaning.
        embed = getattr(self.model, "embed", None)
        self.file_index = FileIndex(settings.data_dir / "file_index.sqlite3", self.files, embed if callable(embed) else None)
        self.agent.file_index = self.file_index
        # Daily briefing at the time set in preferences (off by default). It only reads.
        self.scheduler = Scheduler(settings.data_dir, lambda: self.prefs.get().time_zone, now)
        self.scheduler.register(Job("briefing", lambda: self.prefs.get().briefing_time, self._scheduled_briefing))
        self.scheduler.register(Job("wrapup", lambda: self.prefs.get().wrapup_time, self._scheduled_wrapup))
        # Reminders and watchers the user created and approved; checked once a minute. Nothing runs without them.
        self.proactive_engine = ProactiveEngine(self.proactive, lambda: self.connectors.get("grove"), lambda: self.prefs.get().time_zone, now)
        self.scheduler.add_periodic("proactive", self.proactive_engine.tick, 60.0)
        # Push-to-talk voice: local whisper.cpp in, Windows voices out. No listening here.
        self.stt: SpeechToText = stt or WhisperEngine()
        self.tts: TextToSpeech = tts or WindowsSpeech()
        self._speaking: threading.Event | None = None
        self.shutdown_requested = threading.Event()  # set by POST /v1/shutdown (control token)
        self._speak_lock = threading.Lock()
        self.control_token = pysecrets.token_urlsafe(32)
        self.ui_sessions = UiSessions()
        self.events = EventFeed()
        self.scheduler.on_notify = lambda n: self.events.publish("notification", note_id=n["id"], kind=n["kind"], text=n["text"])
        self._server: ThreadingHTTPServer | None = None
        self._lock = InstanceLock(settings.data_dir)
        self._thread: threading.Thread | None = None
        self._load_grove()

    # ---- connectors --------------------------------------------------------
    def _config(self) -> dict[str, Any]:
        try:
            return json.loads((self.settings.data_dir / "connectors.json").read_text("utf-8"))
        except (OSError, ValueError):
            return {}

    def _save_config(self, cfg: dict[str, Any]) -> None:
        path = self.settings.data_dir / "connectors.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(cfg, indent=2), "utf-8")
        tmp.replace(path)

    def _load_grove(self) -> None:
        cfg = self._config().get("grove")
        token = self.secrets.get("grove") if cfg else None
        if cfg and token and valid_grove_url(cfg.get("base_url", "")):
            self.connectors.connect(GroveConnector(cfg["base_url"], token))
        else:
            self.connectors.disconnect("grove")

    def connect_grove(self, base_url: str, token: str) -> dict[str, Any]:
        GroveConnector(base_url, token)  # validates before anything is stored
        self.secrets.set("grove", token)
        cfg = self._config()
        cfg["grove"] = {"base_url": base_url}
        self._save_config(cfg)
        self._load_grove()
        return self.connectors.status().get("grove", {})

    def disconnect_grove(self) -> None:
        self.secrets.remove("grove")
        cfg = self._config()
        cfg.pop("grove", None)
        self._save_config(cfg)
        self._load_grove()

    def _scheduled_wrapup(self) -> str:
        # Nobody may be there to answer, so the scheduled wrap-up leaves no proposal waiting.
        r = self.agent.handle("wrap up my day")
        if r.get("proposal"):
            self.approvals.reject(r["proposal"]["id"])
        return " ".join(x for x in re.split(r"(?<=[.!?])\s+", r.get("reply", "")) if "Confirm or reject" not in x and "I can move" not in x)

    def _scheduled_briefing(self) -> str:
        # Nobody may be there to answer, so a scheduled briefing leaves no proposal waiting.
        r = self.agent.handle("/today")
        if r.get("proposal"):
            self.approvals.reject(r["proposal"]["id"])
        suffix = " I can add it to your Grove Clock: confirm or reject."
        reply = r.get("reply", "")
        return reply[: -len(suffix)] + " Ask “what's my plan today?” to schedule it." if reply.endswith(suffix) else reply

    def speak(self, text: str, volume: float = 0.9, rate: Any = None, voice: Any = None) -> dict[str, Any]:
        """One spoken reply at a time; a new one or /v1/voice/stop interrupts it."""
        text = str(text or "").strip()[:1600]
        if not text:
            raise ValueError("Nothing to say.")
        cancel = threading.Event()
        with self._speak_lock:
            if self._speaking:
                self._speaking.set()
            self._speaking = cancel
        started = {"v": False}
        self.events.publish("speaking", on=True, text=text[:300])
        try:
            extra: dict[str, Any] = {}
            if isinstance(rate, int) and not isinstance(rate, bool):
                extra["rate"] = max(-10, min(10, rate))
            if isinstance(voice, str) and voice.strip():
                extra["voice"] = voice.strip()[:80]
            self.tts.speak(text, max(0.0, min(1.0, float(volume))), cancel, lambda e: started.update(v=started["v"] or e == "started"), **extra)
            return {"state": "completed"}
        except VoiceError as e:
            return {"state": "stopped"} if cancel.is_set() else {"state": "error", "started": started["v"], "error": str(e)}
        finally:
            self.events.publish("speaking", on=False)
            with self._speak_lock:
                if self._speaking is cancel:
                    self._speaking = None

    def stop_speaking(self) -> dict[str, bool]:
        with self._speak_lock:
            was = self._speaking is not None
            if self._speaking:
                self._speaking.set()
        return {"stopped": was}

    TOOL_LABELS = {
        "grove.create_task": "Created a Grove task", "grove.reschedule_task": "Moved a Grove task", "grove.set_priority": "Changed a priority",
        "grove.complete_task": "Completed a Grove task", "grove.delete_task": "Deleted a Grove task", "grove.schedule_block": "Put a block on the Clock",
        "grove.remove_block": "Removed a Clock block", "memory.remember": "Saved a memory", "memory.correct": "Corrected a memory",
        "memory.forget": "Forgot a memory", "desktop.open_app": "Opened an app", "desktop.close_app": "Closed an app", "files.open": "Opened a file or folder",
        "files.move": "Moved a file", "files.rename": "Renamed a file", "files.tidy": "Tidied a folder", "reminder.create": "Set a reminder", "reminder.cancel": "Cancelled a reminder",
        "watch.create": "Started a watcher", "routine.create": "Saved a routine", "routine.run": "Ran a routine", "routine.delete": "Deleted a routine",
        "plan.bundle": "Blocked a whole plan", "focus.start": "Started a focus session", "focus.stop": "Stopped a focus session",
        "media.control": "Pressed a media key", "rhythm.set": "Changed a daily notification",
    }

    def activity(self, limit: int = 12) -> list[dict[str, Any]]:
        """What ARC did, newest first, in short labels: approved changes, refusals, failures, notifications.
        Built from the audit log and notifications; never request or memory text."""
        from datetime import datetime, timezone

        items: list[dict[str, Any]] = []
        try:
            lines = self.approvals.audit_file.read_text("utf-8").splitlines()[-200:]
        except OSError:
            lines = []
        for line in lines:
            try:
                e = json.loads(line)
            except ValueError:
                continue
            ev, tool = e.get("event"), e.get("tool", "")
            label, tone = None, "ok"
            if ev == "executed":
                label = self.TOOL_LABELS.get(tool, f"Ran {tool}")
            elif ev == "rejected":
                label, tone = "You rejected a change", "muted"
            elif ev == "undone":
                label, tone = "Undid a change", "muted"
            elif ev in ("execute_failed", "partial", "undo_failed"):
                label, tone = ("A change stopped part-way · said so" if ev == "partial" else "A change failed · nothing saved"), "bad"
            elif ev == "tool_failed":
                src = "Calendar" if "calendar" in tool else "Grove" if "grove" in tool else tool.split(".")[0].title()
                label, tone = f"{src} read failed · said so", "bad"
            elif ev == "claim_blocked":
                label, tone = "Stopped a made-up claim", "muted"
            elif ev == "screen_read":
                label, tone = "Looked at your screen", "muted"
            if label:
                items.append({"at": e.get("at", ""), "label": label, "tone": tone})
        for n in self.scheduler.notifications()[-20:]:
            kind = n.get("kind", "")
            label = {"briefing": "Morning briefing", "wrapup": "Evening wrap-up"}.get(kind)
            if kind == "proactive":
                label = "Focus session ended" if str(n.get("text", "")).startswith("Focus done") else "Reminder" if str(n.get("text", "")).startswith("Reminder") else "Watcher notice"
            if label:
                at = str(n.get("at", ""))
                try:
                    at = datetime.fromisoformat(at).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                except ValueError:
                    pass
                items.append({"at": at, "label": f"{label} · no changes" if kind in ("briefing", "wrapup") else label, "tone": "ok"})
        items.sort(key=lambda x: x["at"], reverse=True)
        return items[:limit]

    def overview(self) -> dict[str, Any]:
        """Read-only facts for the window's home view. Nothing here is invented:
        what a source can't provide is simply absent."""
        from .timeutil import zoned

        prefs = self.prefs.get()
        day, minute = zoned(self.now(), prefs.time_zone)
        out: dict[str, Any] = {"name": prefs.display_name, "date": day, "minute": minute, "time_zone": prefs.time_zone,
                               "day_start": prefs.day_start, "day_end": prefs.day_end,
                               "next": None, "due": [], "later": [], "blocks": [], "pending": len(self.approvals.pending()),
                               "sources": {"tasks": "not-connected", "schedule": "not-connected"}}
        grove = self.connectors.get("grove")
        if grove is None:
            return out
        try:
            blocks = sorted(grove.schedule(day).blocks, key=lambda b: (b.start, b.end))  # type: ignore[attr-defined]
            out["sources"]["schedule"] = "ready"
            out["blocks"] = [{"title": b.title, "start": b.start, "end": b.end, "task": bool(b.task_id)} for b in blocks][:24]
            upcoming = [b for b in blocks if b.end > minute]
            if upcoming:
                b = upcoming[0]
                out["next"] = {"kind": "block", "title": b.title, "start": b.start, "end": b.end}
        except Exception:
            out["sources"]["schedule"] = "unavailable"
        try:
            tasks = [t for t in grove.list_tasks().tasks if not t.done]  # type: ignore[attr-defined]
            rank = {"high": 0, "medium": 1, "low": 2}
            tasks.sort(key=lambda t: (t.due or "9999-12-31", rank.get(t.priority, 3)))
            out["sources"]["tasks"] = "ready"

            def row(t: Any) -> dict[str, Any]:
                return {"title": t.title, "due": t.due, "priority": t.priority, "overdue": bool(t.due) and t.due < day,
                        "subject": str(getattr(t, "subject", "") or "")[:40]}
            out["due"] = [row(t) for t in tasks if t.due and t.due <= day][:10]
            out["later"] = [row(t) for t in tasks if not t.due or t.due > day][:5]
            if out["next"] is None and tasks:
                t = tasks[0]
                out["next"] = {"kind": "task", "title": t.title, "due": t.due, "priority": t.priority}
        except Exception:
            out["sources"]["tasks"] = "unavailable"
        return out

    def status(self) -> dict[str, Any]:
        st = self.model.status()
        connectors = self.connectors.status()
        connectors.setdefault("grove", {"state": "not-connected"})
        return {
            "profile_id": self.profile.profile_id,
            "model": {"state": st.state, "name": st.name},
            "connectors": connectors,
            "pending": self.approvals.pending(),
            "memory_records": len(self.memory.list()),
        }

    # ---- HTTP --------------------------------------------------------------
    def start(self) -> None:
        service = self
        self.scene_art.ensure()
        if self.files.folders() and getattr(self, "index_files", True):
            self.file_index.start()  # refreshes in the background, then every 20 minutes
        if self.mcp.config():
            self.reload_mcp()
        if self.telegram.token() and self.telegram.chat():
            self.telegram.start()

        class Handler(BaseHTTPRequestHandler):
            server_version = "ARC"

            def log_message(self, fmt: str, *args: Any) -> None:  # no request content in logs
                log.debug("request %s", self.command)

            def _drain(self) -> None:
                """Read (and drop) an unread request body before answering, so Windows
                doesn't reset the connection when ARC refuses a request early."""
                if getattr(self, "_consumed", True):
                    return
                self._consumed = True
                length = int(self.headers.get("Content-Length") or 0)
                if 0 < length <= 1_000_000:
                    self.rfile.read(length)
                elif length > 1_000_000:
                    self.close_connection = True

            def _send(self, code: int, value: Any) -> None:
                self._drain()
                body = json.dumps(value).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _host_ok(self) -> bool:
                return self.headers.get("Host") in (f"127.0.0.1:{service.settings.port}", f"localhost:{service.settings.port}")

            def _same_origin(self) -> bool:
                """Only ARC's own page; never another website (also checks Fetch Metadata)."""
                origin = self.headers.get("Origin")
                site = self.headers.get("Sec-Fetch-Site")
                own = (f"http://127.0.0.1:{service.settings.port}", f"http://localhost:{service.settings.port}")
                return (origin is None or origin in own) and site in (None, "same-origin")

            def _role(self) -> str | None:
                """'control' (local clients), 'ui' (ARC's window) or None."""
                if not self._host_ok():
                    return None
                token = self.headers.get("Authorization", "")
                if not self.headers.get("Origin") and pysecrets.compare_digest(token, f"Bearer {service.control_token}"):
                    return "control"
                if token.startswith("Bearer ") and self._same_origin() and service.ui_sessions.valid(token[7:]):
                    return "ui"
                return None

            def _allowed(self) -> bool:
                return self._role() is not None

            def _static(self, path: str) -> None:
                found = ui_file(path)
                if not found:
                    return self._send(404, {"error": "Not found."})
                f, ctype = found
                try:
                    data = f.read_bytes()
                except OSError:
                    return self._send(404, {"error": "Not found."})
                self.send_response(200)
                for k, v in (("Content-Type", ctype), ("Cache-Control", "no-store"), ("Content-Security-Policy", UI_CSP),
                             ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "DENY"), ("Referrer-Policy", "no-referrer"),
                             ("Cross-Origin-Opener-Policy", "same-origin"), ("Content-Length", str(len(data)))):
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            def _send_art(self, name: str) -> None:
                found = service.scene_art.file(name)
                if not found:
                    return self._send(404, {"error": "Not found."})
                f, ctype = found
                try:
                    size = f.stat().st_size
                    with f.open("rb") as fh:
                        self.send_response(200)
                        for k, v in (("Content-Type", ctype), ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"),
                                     ("Content-Security-Policy", "default-src 'none'"), ("Content-Length", str(size))):
                            self.send_header(k, v)
                        self.end_headers()
                        while chunk := fh.read(1 << 20):
                            self.wfile.write(chunk)
                except OSError:
                    return None

            def _body(self) -> dict[str, Any] | None:
                self._consumed = True
                length = int(self.headers.get("Content-Length") or 0)
                if length > 20_000:
                    return None
                try:
                    data = json.loads(self.rfile.read(length) or b"{}")
                except ValueError:
                    return None
                return data if isinstance(data, dict) else None

            def _route(self, method: str) -> None:
                self._consumed = method not in ("POST", "DELETE")
                # Google redirects the browser here: no control token, so the
                # callback checks its own one-use state, PKCE, Host and peer.
                if urlparse(self.path).path == CALLBACK_PATH:
                    code, text = service.google.callback(method, self.headers.get("Host"), self.client_address[0], self.path)
                    body = text.encode()
                    self.send_response(code)
                    for k, v in (("Content-Type", "text/plain; charset=utf-8"), ("Cache-Control", "no-store"), ("Referrer-Policy", "no-referrer"), ("Content-Length", str(len(body)))):
                        self.send_header(k, v)
                    self.end_headers()
                    self.wfile.write(body)
                    return None
                req_path = urlparse(self.path).path
                if method == "GET" and (req_path in ("/ui", "/ui/") or req_path.startswith("/ui/")):  # the window's own built files
                    if not self._host_ok():
                        return self._send(403, {"error": "Not allowed."})
                    return self._static(req_path)
                if method == "POST" and req_path == "/v1/ui/session":  # swap a one-time code for a window session
                    if not self._host_ok() or not self.headers.get("Origin") or not self._same_origin():
                        return self._send(403, {"error": "Not allowed."})
                    body = self._body() or {}
                    token = service.ui_sessions.exchange(str(body.get("code", "")))
                    if not token:
                        return self._send(403, {"error": "This sign-in link expired. Open ARC again from the tray."})
                    return self._send(200, {"token": token})
                role = self._role()
                if role is None:
                    return self._send(403, {"error": "Not allowed."})
                if role == "ui" and (method, req_path) in UI_FORBIDDEN:
                    return self._send(403, {"error": "Do that from the ARC tray or command line."})
                # Push-to-talk audio arrives as WAV bytes and is transcribed in memory only.
                if method == "POST" and urlparse(self.path).path == "/v1/voice/transcribe":
                    length = int(self.headers.get("Content-Length") or 0)
                    if length > MAX_WAV:
                        self._consumed = True
                        self.close_connection = True
                        return self._send(413, {"error": "Recordings are limited to 30 seconds."})
                    self._consumed = True
                    wav = self.rfile.read(length)
                    try:
                        wake = "purpose=wake" in (urlparse(self.path).query or "")
                        return self._send(200, service.stt.transcribe(wav, threading.Event(), WAKE_PROMPT if wake else None))
                    except VoiceError as e:
                        return self._send(400, {"error": str(e)})
                    except Exception:
                        log.exception("transcription failed")
                        return self._send(500, {"error": "Speech could not be transcribed. Text still works."})
                body = self._body() if method in ("POST", "DELETE") else {}
                if body is None:
                    return self._send(400, {"error": "Send a JSON object under 20 KB."})
                url = urlparse(self.path)
                path = url.path
                try:
                    if method == "GET" and path == "/v1/health":
                        return self._send(200, {"ok": True})
                    if method == "GET" and path == "/v1/status":
                        return self._send(200, service.status())
                    if method == "POST" and path == "/v1/message":
                        text = str(body.get("text", ""))
                        source = body.get("source") if body.get("source") in ("voice", "window", "cli") else ("window" if role == "ui" else "cli")
                        client = str(body.get("client", ""))[:40]
                        service.events.publish("user", text=text[:2000], source=source, client=client)
                        out = service.agent.handle(text, body.get("session_id"))
                        if out.get("proposal"):
                            out["proposal"]["voice_ok"] = voice_ok(out["proposal"])
                        files = (out.get("data") or {}).get("files") if isinstance(out.get("data"), dict) else None
                        service.events.publish("arc", reply=out.get("reply", ""), tool=out.get("tool"), proposal=out.get("proposal"), source=source, client=client,
                                               **({"files": files} if files else {}), **({"plan": out["plan"]} if out.get("plan") else {}))
                        return self._send(200, out)
                    if method == "POST" and path == "/v1/files/open":  # a file the user clicked, by the reference ARC gave it
                        return self._send(200, service.agent.open_ref(str(body.get("ref", "")), bool(body.get("reveal"))))
                    if method == "GET" and path == "/v1/scenes":
                        return self._send(200, {"scenes": service.scene_art.list(), "folder": str(service.scene_art.folder)})
                    if method == "GET" and path.startswith("/v1/scenes/file/"):
                        from urllib.parse import unquote

                        return self._send_art(unquote(path[len("/v1/scenes/file/"):]))
                    if method == "GET" and path == "/v1/activity":
                        return self._send(200, {"activity": service.activity()})
                    if method == "GET" and path == "/v1/overview":
                        return self._send(200, service.overview())
                    if method == "GET" and path == "/v1/skills":
                        return self._send(200, {"skills": [t for t in service.agent.tools.catalog() if t["name"] not in ("chat", "system.echo")]})
                    if method == "GET" and path == "/v1/events":
                        q = parse_qs(url.query)
                        after = int((q.get("after") or ["0"])[0] or 0)
                        wait = float((q.get("wait") or ["0"])[0] or 0)
                        return self._send(200, {"events": service.events.since(after, wait), "last": service.events.last_id})
                    if method == "POST" and path == "/v1/ui/code":
                        return self._send(200, {"code": service.ui_sessions.new_code(), "url": f"http://127.0.0.1:{service.settings.port}/ui"})
                    if method == "POST" and path == "/v1/assistant/state":
                        service.events.publish("state", state=str(body.get("state", ""))[:20], source="assistant")
                        return self._send(200, {"ok": True})
                    if method == "GET" and path == "/v1/voice/voices":
                        voices = getattr(service.tts, "voices", None)
                        return self._send(200, {"voices": voices() if callable(voices) else []})
                    parts = path.strip("/").split("/")
                    if method == "POST" and len(parts) == 4 and parts[:2] == ["v1", "proposals"] and parts[3] in ("confirm", "reject"):
                        q = service.approvals
                        if parts[3] == "confirm" and body.get("via") == "voice":
                            p = q.get(parts[2])
                            if p and not voice_ok(p.public()):
                                q.audit("voice_confirm_refused", proposal=p.id, tool=p.tool)
                                return self._send(200, {"reply": "That change needs confirmation on screen, in the ARC tray menu. Nothing was changed.", "needs_visible": True})
                        out = q.confirm(parts[2]) if parts[3] == "confirm" else q.reject(parts[2])
                        service.events.publish("decision", proposal_id=parts[2], decision=parts[3], reply=out.get("reply", ""),
                                               receipt_id=out.get("receipt_id"), failed=bool(out.get("failed")), via=body.get("via") or role)
                        nxt = out.get("next") if isinstance(out.get("next"), dict) else None
                        if nxt:  # a multi-step plan continues after an approval, possibly with the next approval
                            if nxt.get("proposal"):
                                nxt["proposal"]["voice_ok"] = voice_ok(nxt["proposal"])
                            service.events.publish("arc", reply=nxt.get("reply", ""), tool="plan.run", proposal=nxt.get("proposal"), source="plan",
                                                   client=str(body.get("client", ""))[:40], **({"files": nxt["data"]["files"]} if (nxt.get("data") or {}).get("files") else {}),
                                                   **({"plan": nxt["plan"]} if nxt.get("plan") else {}))
                        return self._send(200, out)
                    if method == "POST" and len(parts) == 3 and parts[:2] == ["v1", "undo"]:
                        out = service.agent.undo(parts[2])
                        service.events.publish("undo", receipt_id=parts[2], reply=out.get("reply", ""), failed=bool(out.get("failed")))
                        return self._send(200, out)
                    if method == "POST" and path == "/v1/voice/speak":
                        return self._send(200, service.speak(body.get("text", ""), body.get("volume", 0.9), body.get("rate"), body.get("voice")))
                    if method == "POST" and path == "/v1/shutdown":
                        service.shutdown_requested.set()
                        return self._send(200, {"stopping": True})
                    if method == "POST" and path == "/v1/voice/stop":
                        return self._send(200, service.stop_speaking())
                    if method == "GET" and path == "/v1/voice/status":
                        return self._send(200, {"stt": service.stt.status(), "speaking": service._speaking is not None, "tts": bool(getattr(service.tts, "supported", False))})
                    if method == "GET" and path == "/v1/proactive":
                        rem, watch = service.proactive.pending()
                        return self._send(200, {"reminders": rem, "watchers": watch, "quiet": service.proactive.read()["quiet"]})
                    if method == "POST" and path == "/v1/proactive/quiet" and role == "control":
                        a, b = parse_hm(str(body.get("start", ""))), parse_hm(str(body.get("end", "")))
                        if a is None or b is None:
                            return self._send(400, {"error": "Give quiet hours as HH:MM HH:MM."})
                        service.proactive.set_quiet(a, b)
                        return self._send(200, {"quiet": [a, b]})
                    if method == "POST" and path.startswith("/v1/proactive/cancel/") and role == "control":
                        return self._send(200, {"cancelled": service.proactive.cancel(path.rsplit("/", 1)[1])})
                    if method == "GET" and path == "/v1/notifications":
                        after = (parse_qs(url.query).get("after") or [None])[0]
                        return self._send(200, {"notifications": service.scheduler.notifications(after), "briefing": service.scheduler.receipt("briefing")})
                    if path == "/v1/settings" and method == "GET":
                        return self._send(200, service.prefs.get().__dict__)
                    if path == "/v1/settings" and method == "POST":
                        if "screen_reading" in body and role != "control":
                            return self._send(403, {"error": "Screen reading can only be changed from this PC's command line."})
                        return self._send(200, service.prefs.set(body).__dict__)
                    if path == "/v1/connectors/google-calendar/connect" and method == "POST":
                        if not service.google.configured:
                            return self._send(409, {"error": "Google Calendar sign-in is disabled until the owner approves it."})
                        return self._send(200, service.google.begin())
                    if path == "/v1/connectors/google-calendar" and method == "DELETE":
                        return self._send(200, service.google.disconnect())
                    # Owner-managed lists: only these token-authenticated local routes change them.
                    lists = {
                        "/v1/apps": (service.desktop.list, lambda: service.desktop.add(body.get("name", ""), body.get("path", "")), lambda: {"removed": service.desktop.remove(body.get("name", ""))}),
                        "/v1/folders": (service.files.folders, lambda: service.files.allow(body.get("path", "")), lambda: service.files.deny(body.get("path", ""))),
                        "/v1/github/repos": (service.github.repos, lambda: service.github.add(body.get("repo", "")), lambda: service.github.remove(body.get("repo", ""))),
                        "/v1/news": (service.feeds.feeds, lambda: service.feeds.add_feed(str(body.get("url", ""))), lambda: service.feeds.remove_feed(str(body.get("url", "")))),
                        "/v1/weather": (lambda: {"weather": service.feeds.place()}, lambda: service.feeds.set_place(str(body.get("city", ""))), service.feeds.clear_place),
                    }
                    if path in lists:
                        get, post, delete = lists[path]
                        return self._send(200, {"GET": get, "POST": post, "DELETE": delete}[method]())
                    if path == "/v1/web" and method == "GET":
                        return self._send(200, service.web.status())
                    if path == "/v1/web" and method == "POST":
                        return self._send(200, service.web.set_enabled(body.get("on") is not False))
                    if path == "/v1/email" and method == "GET":
                        return self._send(200, service.email.status())
                    if path == "/v1/email" and method == "POST":
                        return self._send(200, service.email.connect(str(body.get("user", "")), str(body.get("password", "")), str(body.get("host", ""))))
                    if path == "/v1/email" and method == "DELETE":
                        return self._send(200, service.email.disconnect())
                    if path == "/v1/telegram" and method == "GET":
                        return self._send(200, service.telegram.status())
                    if path == "/v1/telegram/token" and method == "POST":
                        return self._send(200, service.telegram.set_token(str(body.get("token", ""))))
                    if path == "/v1/telegram" and method == "DELETE":
                        return self._send(200, service.telegram.remove())
                    if path == "/v1/telegram/pair" and method == "POST":
                        return self._send(200, service.telegram.start_pairing())
                    if path == "/v1/telegram/share" and method == "POST":
                        return self._send(200, service.telegram.set_share_private(body.get("on") is True))
                    if path == "/v1/mcp" and method == "GET":
                        return self._send(200, {"servers": service.mcp.config(), "status": service.mcp.status()})
                    if path == "/v1/mcp" and method in ("POST", "DELETE"):
                        args = body.get("args", [])
                        out = (service.mcp.add(str(body.get("name", "")), str(body.get("path", "")), args if isinstance(args, list) else None)
                               if method == "POST" else service.mcp.remove(str(body.get("name", ""))))
                        service.reload_mcp(wait=bool(body.get("wait")))
                        return self._send(200, out)
                    if path == "/v1/mcp/trust" and method == "POST":
                        out = service.mcp.trust(str(body.get("server", "")), str(body.get("tool", "")), body.get("on", True) is not False)
                        service.reload_mcp(wait=bool(body.get("wait")))
                        return self._send(200, out)
                    if path == "/v1/github/token" and method == "POST":
                        service.github.set_token(str(body.get("token", "")))
                        return self._send(200, {"saved": True})
                    if path == "/v1/github/token" and method == "DELETE":
                        service.github.remove_token()
                        return self._send(200, {"removed": True})
                    if method == "GET" and path == "/v1/memory":
                        return self._send(200, {"records": [r.__dict__ for r in service.memory.list()]})
                    if method == "DELETE" and len(parts) == 3 and parts[:2] == ["v1", "memory"]:
                        return self._send(200, {"removed": service.memory.remove(parts[2])})
                    if path == "/v1/connectors/grove" and method == "POST":
                        return self._send(200, {"grove": service.connect_grove(str(body.get("base_url", "")), str(body.get("token", "")))})
                    if path == "/v1/connectors/grove" and method == "DELETE":
                        service.disconnect_grove()
                        return self._send(200, {"grove": {"state": "not-connected"}})
                    return self._send(404, {"error": "Not found."})
                except ConnectorError as e:
                    return self._send(409 if e.code == "not-authorized" else 400, {"error": str(e)})
                except (ValueError, MemoryStoreError) as e:
                    return self._send(400, {"error": str(e)})
                except Exception:  # never leak internals or crash the service
                    log.exception("request failed")
                    return self._send(500, {"error": "ARC failed. Nothing was changed."})

            def do_GET(self) -> None:
                self._route("GET")

            def do_POST(self) -> None:
                self._route("POST")

            def do_DELETE(self) -> None:
                self._route("DELETE")

        # One ARC per data folder (raises AlreadyRunning) and an exclusive port: no duplicate agents or actions.
        self._lock.acquire()
        try:
            self._server = ExclusiveServer(("127.0.0.1", self.settings.port), Handler)
        except OSError:
            self._lock.release()
            raise
        self._server.daemon_threads = True
        self._thread = threading.Thread(target=self._server.serve_forever, name="arc-http", daemon=True)
        self._thread.start()
        control = self.settings.data_dir / "control.json"
        tmp = control.with_suffix(".tmp")
        tmp.write_text(json.dumps({"port": self.settings.port, "token": self.control_token}), "utf-8")
        tmp.replace(control)
        self.scheduler.start()
        log.info("ARC listening on 127.0.0.1:%s", self.settings.port)

    def _phone_message(self, text: str, session_id: str | None) -> dict[str, Any]:
        """A message from the paired Telegram chat: handled like any other, and shown in the window too."""
        self.events.publish("user", text=text[:2000], source="telegram", client="telegram")
        out = self.agent.handle(text, session_id)
        if out.get("proposal"):
            out["proposal"]["voice_ok"] = voice_ok(out["proposal"])
        self.events.publish("arc", reply=out.get("reply", ""), tool=out.get("tool"), proposal=out.get("proposal"), source="telegram", client="telegram")
        return out

    def reload_mcp(self, wait: bool = False) -> None:
        """(Re)start the owner's MCP servers and register their tools, in the background unless asked to wait."""
        def go() -> None:
            try:
                self.agent.load_mcp(self.mcp, self.mcp.start_all())
            except Exception:
                log.exception("MCP tool servers failed to load")

        if wait:
            go()
        else:
            threading.Thread(target=go, name="arc-mcp", daemon=True).start()

    def stop(self) -> None:
        self.telegram.stop()
        self.mcp.stop()
        self.file_index.stop()
        self.ui_sessions.end_all()
        self.stop_speaking()
        self.scheduler.stop()
        self.google.close()
        if self._server:
            self._server.shutdown()
            self._server.server_close()
            self._server = None
        control = self.settings.data_dir / "control.json"
        try:
            if json.loads(control.read_text("utf-8")).get("token") == self.control_token:
                control.unlink()
        except (OSError, ValueError):
            pass
        self.memory.close()
        self._lock.release()


def control_file(data_dir: Path) -> Path:
    return data_dir / "control.json"
