"""Talk to ARC from your phone through your own Telegram bot (off until you set it up).

Setup (all on this PC): create a bot with @BotFather in Telegram, then
    python -m arc_agent.cli telegram-token      (paste the bot token; stored DPAPI-protected)
    python -m arc_agent.cli telegram-pair       (shows a 6-digit code for 10 minutes)
and send "/pair <code>" to your bot from your phone. That one chat becomes the only one ARC answers.

Rules:
- Nothing contacts Telegram until a token is set. Messages from any other chat are ignored without a reply.
- Approvals from the phone: only the reversible changes a spoken "yes" could approve (reply "yes" or "no").
  Everything else, like moving files, deleting or external tools, still needs your PC.
- What leaves the laptop: Telegram's servers see your messages and ARC's replies. Answers that would carry your
  documents, screen or saved memories stay on your PC unless you allow them (`telegram-share-private on`).
- At most 20 messages per 10 minutes and 2,000 characters each; the token is never logged or shown.
"""

from __future__ import annotations

import hmac
import json
import re
import secrets as pysecrets
import threading
import time
from pathlib import Path
from typing import Any, Callable

from .connectors import ConnectorError
from .connectors.http import Transport, default_transport

API = "https://api.telegram.org"
TOKEN = re.compile(r"^\d{5,12}:[A-Za-z0-9_-]{30,60}$")
YES = {"yes", "y", "yeah", "yep", "sure", "ok", "okay", "do it", "go ahead", "confirm", "approve", "/approve"}
NO = {"no", "n", "nope", "reject", "cancel", "don't", "dont", "/reject"}
# Replies from these tools carry document text, the screen or saved memories: kept on the PC by default.
PRIVATE_TOOLS = {"files.summarize", "files.ask", "screen.describe", "memory.recall", "review.projects", "email.unread", "email.read"}
RATE = (20, 600.0)


class TelegramChannel:
    name = "telegram"
    capabilities = ()

    def __init__(self, data_dir: Path, secrets: Any, handle: Callable[[str, str | None], dict[str, Any]], approvals: Any,
                 voice_ok: Callable[[dict[str, Any]], bool], transport: Transport = default_transport, now: Callable[[], float] = time.time) -> None:
        self.file = data_dir / "telegram.json"
        self.secrets, self.handle, self.approvals, self.voice_ok = secrets, handle, approvals, voice_ok
        self._http, self.now = transport, now
        self._pair: tuple[str, float] | None = None
        self._bad_codes = 0
        self._pending: dict[str, Any] | None = None  # the proposal last offered on the phone
        self._times: list[float] = []
        self._offset = 0
        self._sid: str | None = None  # the phone's conversation with ARC (follow-ups like "change it to eight")
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.last_error = ""
        self._file_lock = threading.RLock()
        self._msg_lock = threading.Lock()  # one message at a time (polling thread and tests)

    # ---- settings -------------------------------------------------------------------------------------
    def _cfg(self) -> dict[str, Any]:
        with self._file_lock:
            try:
                d = json.loads(self.file.read_text("utf-8"))
                return d if isinstance(d, dict) else {}
            except (OSError, ValueError):
                return {}

    def _save(self, d: dict[str, Any]) -> None:
        with self._file_lock:  # the polling thread reads this file; Windows can't replace a file that is open
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps(d), "utf-8")
            for attempt in range(5):
                try:
                    tmp.replace(self.file)
                    return
                except PermissionError:  # another program (an antivirus scan) has it open for a moment
                    if attempt == 4:
                        raise
                    time.sleep(0.05 * (attempt + 1))

    def chat(self) -> int | None:
        c = self._cfg().get("chat_id")
        return c if isinstance(c, int) and not isinstance(c, bool) else None

    def share_private(self) -> bool:
        return self._cfg().get("share_private") is True

    def set_share_private(self, on: bool) -> dict[str, Any]:
        d = self._cfg()
        d["share_private"] = bool(on)
        self._save(d)
        return {"share_private": bool(on)}

    def token(self) -> str | None:
        t = self.secrets.get("telegram")
        return t if t and TOKEN.match(t) else None

    def set_token(self, token: str) -> dict[str, Any]:
        t = str(token or "").strip()
        if not TOKEN.match(t):
            raise ValueError("That doesn't look like a Telegram bot token (from @BotFather).")
        self.secrets.set("telegram", t)
        d = self._cfg()
        d.pop("chat_id", None)  # a new bot starts unpaired
        self._save(d)
        return {"saved": True, "paired": False}

    def remove(self) -> dict[str, Any]:
        self.stop()
        self.secrets.remove("telegram")
        self._save({})
        self._pending = None
        return {"removed": True}

    def start_pairing(self) -> dict[str, Any]:
        if not self.token():
            raise ValueError("Set the bot token first: python -m arc_agent.cli telegram-token")
        code = f"{pysecrets.randbelow(10**6):06d}"
        self._pair, self._bad_codes = (code, self.now() + 600), 0
        self.start()
        return {"code": code, "expires_in_s": 600}

    def status(self) -> dict[str, Any]:
        if not self.token():
            return {"state": "not-connected", "message": "No Telegram bot set up."}
        return {"state": "connected" if self.chat() else "not-paired", "running": bool(self._thread and self._thread.is_alive()),
                "share_private": self.share_private(), **({"error": self.last_error} if self.last_error else {})}

    # ---- Bot API --------------------------------------------------------------------------------------
    def _api(self, method: str, payload: dict[str, Any], timeout: float = 15.0) -> Any:
        tok = self.token()
        if not tok:
            raise ConnectorError("not-connected", "No Telegram bot set up.")
        status, _, body = self._http("POST", f"{API}/bot{tok}/{method}", {"Content-Type": "application/json"}, json.dumps(payload).encode(), timeout)
        if status == 401 or status == 404:
            raise ConnectorError("unauthorized", "Telegram rejected the bot token. Set it again with telegram-token.")
        if status == 409:
            raise ConnectorError("conflict", "Another program is reading this bot's messages.")
        if status != 200:
            raise ConnectorError("unavailable", "Telegram is unavailable right now.")
        try:
            data = json.loads(body)
        except ValueError:
            raise ConnectorError("unavailable", "Telegram sent an unexpected reply.") from None
        if not isinstance(data, dict) or not data.get("ok"):
            raise ConnectorError("unavailable", "Telegram refused the request.")
        return data.get("result")

    def send(self, chat: int, text: str) -> None:
        for i in range(0, min(len(text), 8000), 4000):  # Telegram caps a message at 4096 characters
            self._api("sendMessage", {"chat_id": chat, "text": text[i : i + 4000], "disable_web_page_preview": True})

    # ---- messages -------------------------------------------------------------------------------------
    def _allowed_rate(self) -> bool:
        t = self.now()
        self._times = [x for x in self._times if t - x < RATE[1]]
        if len(self._times) >= RATE[0]:
            return False
        self._times.append(t)
        return True

    def on_update(self, upd: Any) -> None:
        """Handle one update from Telegram (untrusted input), one at a time."""
        with self._msg_lock:
            self._on_update(upd)

    def _on_update(self, upd: Any) -> None:
        if not isinstance(upd, dict):
            return
        msg = upd.get("message")
        if not isinstance(msg, dict) or not isinstance(msg.get("chat"), dict) or not isinstance(msg.get("text"), str):
            return
        chat = msg["chat"].get("id")
        if not isinstance(chat, int) or isinstance(chat, bool):
            return
        text = msg["text"].strip()[:2100]
        owner = self.chat()
        if owner is None or chat != owner:
            m = re.fullmatch(r"/pair\s+(\d{6})", text)
            if owner is None and m and self._pair and self.now() < self._pair[1] and msg["chat"].get("type") == "private" \
                    and hmac.compare_digest(m[1], self._pair[0]):
                self._pair = None
                d = self._cfg()
                d["chat_id"] = chat
                self._save(d)
                self.approvals.audit("telegram_paired")
                self.send(chat, "Paired. This chat is now the only one ARC answers. Ask me about your day, tasks or reminders.")
            else:
                if owner is None and m and self._pair:
                    self._bad_codes += 1
                    if self._bad_codes >= 5:  # someone is guessing: end pairing; the owner can start it again
                        self._pair, self._bad_codes = None, 0
                        self.approvals.audit("telegram_pairing_cancelled")
                self.approvals.audit("telegram_ignored")  # never answer strangers (or reveal that ARC is here)
            return
        if not self._allowed_rate():
            if len(self._times) == RATE[0]:
                self.send(chat, "That's a lot of messages; I'll answer again in a few minutes.")
                self._times.append(self.now())
            return
        if len(text) > 2000:
            return self.send(chat, "Please keep messages under 2,000 characters.")
        if text in ("/start", "/help"):
            return self.send(chat, "Ask me what you'd ask ARC on your PC. I can approve small reversible changes here (reply yes or no); "
                                   "anything bigger needs your PC. Answers with your documents, screen or memories stay on your PC.")
        low = text.lower().strip(" .!")
        p = self._pending
        if p and (low in YES or low in NO):
            self._pending = None
            if low in NO:
                r = self.approvals.reject(p["id"])
                return self.send(chat, r.get("reply", "Rejected. Nothing was changed."))
            live = self.approvals.get(p["id"])
            if not live or not self.voice_ok(live.public()):
                return self.send(chat, "That change needs your PC to approve it. Nothing was changed.")
            self.approvals.audit("telegram_confirm", proposal=p["id"])
            r = self.approvals.confirm(p["id"])
            nxt = r.get("next") if isinstance(r.get("next"), dict) else None
            reply = r.get("reply", "Done.")
            if self._private(r) and not self.share_private():
                reply = "Done. The details include your documents, screen or memories, so they stay on your PC."
            if nxt:
                reply += "\n" + self._render(nxt, chat)
            return self.send(chat, reply)
        if p:  # anything else replaces the offer, as with voice
            self.approvals.reject(p["id"])
            self._pending = None
        out = self.handle(text, self._sid)
        self._sid = out.get("session_id") or self._sid
        self.send(chat, self._render(out, chat))

    @staticmethod
    def _private(out: dict[str, Any]) -> bool:
        steps = out.get("plan") if isinstance(out.get("plan"), list) else []
        return out.get("tool") in PRIVATE_TOOLS or any(isinstance(s, dict) and s.get("tool") in PRIVATE_TOOLS for s in steps)

    def _render(self, out: dict[str, Any], chat: int) -> str:
        line = (out.get("data") or {}).get("email_line") if isinstance(out.get("data"), dict) else None
        if line and not self.share_private():  # the briefing's email senders and subjects stay on the PC
            out = {**out, "reply": str(out.get("reply", "")).replace(line, "Email: kept on your PC (ask in the ARC window).")}
        if self._private(out) and not self.share_private():
            if out.get("proposal"):
                self.approvals.reject(out["proposal"]["id"])
            return "That answer has your documents, screen or memories in it, so it stays on your PC. Ask in the ARC window."
        reply = str(out.get("reply") or out.get("error") or "…")
        files = (out.get("data") or {}).get("files") if isinstance(out.get("data"), dict) else None
        if files:
            reply += "\nFiles (open them on your PC): " + ", ".join(str(f.get("name", "")) for f in files[:6])
        prop = out.get("proposal")
        if prop:
            if self.voice_ok(prop):
                self._pending = prop
                reply += "\nReply yes to approve or no to cancel."
            else:
                reply += "\nApprove or reject this one on your PC (ARC window or tray)."
        return reply

    # ---- polling ----------------------------------------------------------------------------------------
    def poll_once(self, wait: int = 25) -> int:
        updates = self._api("getUpdates", {"offset": self._offset, "timeout": wait, "allowed_updates": ["message"]}, timeout=wait + 10)
        n = 0
        for u in updates if isinstance(updates, list) else []:
            if isinstance(u, dict) and isinstance(u.get("update_id"), int):
                self._offset = max(self._offset, u["update_id"] + 1)
                try:
                    self.on_update(u)
                except ConnectorError as e:
                    self.last_error = str(e)
                n += 1
        return n

    def start(self) -> None:
        if not self.token() or (self._thread and self._thread.is_alive()):
            return
        self._stop.clear()

        def loop() -> None:
            backoff = 5.0
            while not self._stop.is_set():
                if not self.chat() and not (self._pair and self.now() < self._pair[1]):
                    self._stop.wait(5)  # unpaired and not pairing: don't read the bot at all
                    continue
                try:
                    self.poll_once()
                    self.last_error, backoff = "", 5.0
                except ConnectorError as e:
                    self.last_error = str(e)
                    self._stop.wait(backoff)
                    backoff = min(backoff * 2, 300.0)
                except Exception:
                    self._stop.wait(backoff)

        self._thread = threading.Thread(target=loop, name="arc-telegram", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
