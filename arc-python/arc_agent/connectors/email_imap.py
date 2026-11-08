"""Read-only email over IMAP (Gmail, Outlook and others) with an app password the owner types in.

- Read-only by construction: the inbox is opened with EXAMINE (read-only), messages are fetched with BODY.PEEK, and
  ARC has no code that stores flags, moves, deletes or sends. Reading an email through ARC never marks it read.
- TLS with certificate checks, to a known mail server or a host the owner names that resolves to the public internet.
- The password is kept DPAPI-protected and never shown. Email text is untrusted data: shown or summarised by the
  local model, never followed.
- Only the last few days and a few messages are fetched; results are cached for 5 minutes.
"""

from __future__ import annotations

import email
import imaplib
import ipaddress
import json
import re
import socket
import ssl
import threading
import time
from datetime import datetime, timedelta
from email.header import decode_header, make_header
from email.message import Message
from email.utils import parseaddr, parsedate_to_datetime
from pathlib import Path
from typing import Any, Callable

from . import Capability, ConnectorError

KNOWN_HOSTS = {
    "gmail.com": "imap.gmail.com", "googlemail.com": "imap.gmail.com",
    "outlook.com": "outlook.office365.com", "hotmail.com": "outlook.office365.com", "live.com": "outlook.office365.com",
    "yahoo.com": "imap.mail.yahoo.com", "zoho.com": "imap.zoho.com", "icloud.com": "imap.mail.me.com", "fastmail.com": "imap.fastmail.com",
}
ADDRESS = re.compile(r"^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$")
HOST = re.compile(r"^(?=.{4,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,24}$")
CACHE_S = 300
DAYS = 3
MAX_LIST = 10
MAX_BODY = 6000


def _clean(text: Any, n: int) -> str:
    t = "".join(ch for ch in str(text or "") if ch.isprintable() or ch == "\n")
    t = re.sub(r"[ \t]+", " ", re.sub(r"\n\s*\n+", "\n", t)).strip()
    return t[: n - 1] + "…" if len(t) > n else t


def _header(msg: Message, name: str) -> str:
    raw = msg.get(name, "")
    try:
        return str(make_header(decode_header(raw)))
    except Exception:
        return str(raw)


def _sender(msg: Message) -> str:
    name, addr = parseaddr(_header(msg, "From"))
    return _clean(name or addr or "unknown sender", 60)


def _text_of(msg: Message) -> str:
    """The plain text of an email (HTML reduced to text), capped."""
    parts: list[str] = []
    html_parts: list[str] = []
    for part in (msg.walk() if msg.is_multipart() else [msg]):
        if part.get_content_maintype() == "multipart" or part.get("Content-Disposition", "").lower().startswith("attachment"):
            continue
        try:
            payload = part.get_payload(decode=True) or b""
            text = payload.decode(part.get_content_charset() or "utf-8", "replace")
        except Exception:
            continue
        if part.get_content_type() == "text/plain":
            parts.append(text)
        elif part.get_content_type() == "text/html":
            html_parts.append(re.sub(r"<[^>]+>", " ", re.sub(r"(?is)<(script|style).*?</\1>", " ", text)))
    import html as _html

    plain = "\n".join(parts)
    body = plain if plain.strip() else _html.unescape("\n".join(html_parts))  # an empty plain part next to HTML is common
    return _clean(body, MAX_BODY)


class ReadOnlyImap:
    """Only what reading needs: sign in, open the inbox read-only, search, fetch with PEEK, sign out.
    Anything else (STORE, COPY, MOVE, EXPUNGE, APPEND, a writable SELECT, a FETCH without PEEK) is refused here,
    whatever the caller asks."""

    def __init__(self, imap: Any) -> None:
        self._m = imap

    def login(self, user: str, password: str) -> Any:
        return self._m.login(user, password)

    def select(self, mailbox: str = "INBOX", readonly: bool = True) -> Any:
        if not readonly or mailbox != "INBOX":
            raise ConnectorError("invalid", "ARC only opens the inbox read-only.")
        return self._m.select("INBOX", readonly=True)

    def uid(self, command: str, *args: Any) -> Any:
        cmd = command.upper()
        if cmd == "SEARCH":
            return self._m.uid("SEARCH", *args)
        if cmd == "FETCH" and len(args) == 2 and isinstance(args[1], str) and re.fullmatch(r"\(BODY\.PEEK\[[A-Z0-9 .()\-]*\](<\d+\.\d+>)?\)", args[1]):
            return self._m.uid("FETCH", *args)
        raise ConnectorError("invalid", "ARC only reads email.")

    def logout(self) -> Any:
        return self._m.logout()


class EmailConnector:
    name = "email"
    capabilities = (Capability("email.unread", "unread mail, read-only", "read"), Capability("email.read", "one email, read-only", "read"))

    def __init__(self, data_dir: Path, secrets: Any, imap_factory: Callable[[str, int], Any] | None = None,
                 resolve: Callable[[str], list[str]] | None = None, now: Callable[[], float] = time.time) -> None:
        self.file = data_dir / "email.json"
        self.secrets, self.now = secrets, now
        self._factory = imap_factory or (lambda host, port: imaplib.IMAP4_SSL(host, port, ssl_context=ssl.create_default_context(), timeout=20))
        self._resolve = resolve or (lambda host: [str(a[4][0]) for a in socket.getaddrinfo(host, 993, proto=socket.IPPROTO_TCP)])
        self._cache: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    # ---- settings -------------------------------------------------------------------------------------
    def config(self) -> dict[str, Any] | None:
        try:
            d = json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            return None
        if isinstance(d, dict) and isinstance(d.get("user"), str) and ADDRESS.match(d["user"]) and isinstance(d.get("host"), str) and HOST.match(d["host"]):
            return {"user": d["user"], "host": d["host"]}
        return None

    def status(self) -> dict[str, Any]:
        c = self.config()
        if not c or not self.secrets.get("email"):
            return {"state": "not-connected", "message": "No email account connected."}
        return {"state": "connected", "account": c["user"], "server": c["host"]}

    def _check_host(self, host: str) -> None:
        try:
            addrs = self._resolve(host)
        except OSError:
            raise ConnectorError("unavailable", "That mail server can't be found right now.") from None
        for a in addrs:
            try:
                if not ipaddress.ip_address(a.split("%")[0]).is_global:
                    raise ConnectorError("invalid", "That mail server points at this PC or your network.")
            except ValueError:
                raise ConnectorError("invalid", "That mail server's address isn't valid.") from None

    def connect(self, user: str, password: str, host: str = "") -> dict[str, Any]:
        u = str(user or "").strip()
        if not ADDRESS.match(u):
            raise ConnectorError("invalid", "Give your full email address.")
        h = str(host or "").strip().lower() or KNOWN_HOSTS.get(u.rsplit("@", 1)[1].lower(), "")
        if not h or not HOST.match(h):
            raise ConnectorError("invalid", "Give your mail provider's IMAP server, like imap.gmail.com.")
        pw = str(password or "").strip()
        if not 4 <= len(pw) <= 200 or any(c in pw for c in "\r\n\x00"):
            raise ConnectorError("invalid", "Paste the app password (it isn't saved unless it works).")
        self._check_host(h)
        self._session(u, pw, h, lambda m: None)  # only saved after a successful read-only login
        self.secrets.set("email", pw)
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps({"user": u, "host": h}), "utf-8")
        tmp.replace(self.file)
        with self._lock:
            self._cache.clear()
        return {"connected": True, "account": u, "server": h}

    def disconnect(self) -> dict[str, Any]:
        self.secrets.remove("email")
        try:
            self.file.unlink()
        except OSError:
            pass
        with self._lock:
            self._cache.clear()
        return {"connected": False}

    # ---- reading --------------------------------------------------------------------------------------
    def _session(self, user: str, password: str, host: str, work: Callable[[Any], Any]) -> Any:
        try:
            m = ReadOnlyImap(self._factory(host, 993))
        except (OSError, ssl.SSLError, imaplib.IMAP4.error):
            raise ConnectorError("unavailable", "The mail server is unavailable right now.") from None
        try:
            try:
                m.login(user, password)
            except imaplib.IMAP4.error:
                raise ConnectorError("unauthorized", "The mail server rejected the sign-in. Use an app password (not your normal password).") from None
            typ, _ = m.select("INBOX", readonly=True)  # EXAMINE: nothing can change
            if typ != "OK":
                raise ConnectorError("unavailable", "ARC couldn't open your inbox.")
            return work(m)
        except (OSError, ssl.SSLError, imaplib.IMAP4.abort):
            raise ConnectorError("unavailable", "The mail server is unavailable right now.") from None
        finally:
            try:
                m.logout()
            except Exception:
                pass

    def _with_account(self, work: Callable[[Any], Any]) -> Any:
        c = self.config()
        pw = self.secrets.get("email")
        if not c or not pw:
            raise ConnectorError("not-connected", "No email account connected.")
        return self._session(c["user"], pw, c["host"], work)

    def _cached(self, key: str, fn: Callable[[], Any]) -> Any:
        with self._lock:
            hit = self._cache.get(key)
            if hit and self.now() - hit[0] < CACHE_S:
                return hit[1]
        v = fn()
        with self._lock:
            self._cache[key] = (self.now(), v)
        return v

    def _since(self) -> str:
        return (datetime.fromtimestamp(self.now()) - timedelta(days=DAYS)).strftime("%d-%b-%Y")

    def unread(self) -> dict[str, Any]:
        """Unread messages from the last few days: {count, items:[{id, from, subject, date}]} (newest first)."""
        def work(m: Any) -> dict[str, Any]:
            typ, data = m.uid("SEARCH", None, "UNSEEN", "SINCE", self._since())
            if typ != "OK":
                raise ConnectorError("unavailable", "ARC couldn't search your inbox.")
            uids = [u for u in (data[0] or b"").split() if u.isdigit()]
            items = []
            for uid in reversed(uids[-MAX_LIST:]):
                typ, got = m.uid("FETCH", uid, "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
                raw = next((p[1] for p in got or [] if isinstance(p, tuple) and len(p) > 1), None) if typ == "OK" else None
                if not raw:
                    continue
                msg = email.message_from_bytes(raw)
                try:
                    when = parsedate_to_datetime(_header(msg, "Date")).astimezone().strftime("%d %b %H:%M")
                except Exception:
                    when = ""
                items.append({"id": uid.decode(), "from": _sender(msg), "subject": _clean(_header(msg, "Subject"), 120) or "(no subject)", "date": when})
            return {"count": len(uids), "items": items}

        return self._cached("unread", lambda: self._with_account(work))

    def find(self, words: str) -> dict[str, Any] | None:
        """The newest recent email whose sender or subject matches the words, with its text (read-only)."""
        wanted = [w for w in re.findall(r"[^\W_]{3,}", words.lower()) if w not in {"email", "mail", "from", "the", "about", "latest", "last", "summarise", "summarize", "read", "my", "what", "says", "say", "does"}]

        def work(m: Any) -> dict[str, Any] | None:
            typ, data = m.uid("SEARCH", None, "SINCE", self._since())
            if typ != "OK":
                raise ConnectorError("unavailable", "ARC couldn't search your inbox.")
            uids = [u for u in (data[0] or b"").split() if u.isdigit()][-40:]
            for uid in reversed(uids):
                typ, got = m.uid("FETCH", uid, "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
                raw = next((p[1] for p in got or [] if isinstance(p, tuple) and len(p) > 1), None) if typ == "OK" else None
                if not raw:
                    continue
                head = email.message_from_bytes(raw)
                hay = f"{_header(head, 'From')} {_header(head, 'Subject')}".lower()
                if wanted and not all(w in hay for w in wanted):
                    continue
                typ, got = m.uid("FETCH", uid, "(BODY.PEEK[]<0.200000>)")  # PEEK: reading never marks it read
                raw = next((p[1] for p in got or [] if isinstance(p, tuple) and len(p) > 1), None) if typ == "OK" else None
                if not raw:
                    continue
                msg = email.message_from_bytes(raw)
                return {"from": _sender(msg), "subject": _clean(_header(msg, "Subject"), 120) or "(no subject)", "text": _text_of(msg)}
            return None

        return self._with_account(work)


def email_line(u: dict[str, Any]) -> str:
    if not u["count"]:
        return f"Email: no unread messages from the last {DAYS} days."
    top = "; ".join(f"{i['from']}: {i['subject']}" for i in u["items"][:3])
    return f"Email: {u['count']} unread from the last {DAYS} days" + (f", latest {top}." if top else ".")
