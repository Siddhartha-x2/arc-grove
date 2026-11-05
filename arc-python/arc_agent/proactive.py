"""Proactive ARC: reminders and watchers you asked for, and nothing else.

* Nothing here starts on its own. Every reminder and watcher is created by your request and your approval
  (`reminder.create`, `watch.create`), is listed by `reminder.list` / `python -m arc_agent.cli reminders`, and
  can be cancelled at any time.
* Watchers are typed checks over data ARC can already read, never free-form instructions:
    overdue    tell me when an unfinished Grove task becomes overdue (once per task per day)
    due_today  each morning, after quiet hours, tell me what's due today in Grove (once a day)
* Quiet hours (default 22:30-07:00) hold notifications back until they end. Nothing is dropped.
* A notification is a short text: the tray shows it, `/v1/notifications` lists it, and nothing is spoken
  unprompted. Notifications never carry proposals, so nothing waits for an answer while you're away.
* Limits: 50 pending reminders, 5 watchers. Reminder text is at most 200 characters and is shown back exactly as
  you said it.
"""

from __future__ import annotations

import json
import re
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from .connectors import ConnectorError
from .timeutil import next_date, zone_instant, zoned

WATCH_KINDS = {
    "overdue": "tell you when an unfinished Grove task becomes overdue",
    "due_today": "each morning, tell you what's due today in Grove",
}
MAX_REMINDERS, MAX_WATCHERS = 50, 5
DEFAULT_QUIET = (22 * 60 + 30, 7 * 60)
_HM = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


def _ts(iso: str) -> float:
    return datetime.fromisoformat(iso).timestamp()


def parse_hm(s: str) -> int | None:
    m = _HM.match((s or "").strip())
    return int(m[1]) * 60 + int(m[2]) if m else None


def in_quiet(minute: int, quiet: tuple[int, int]) -> bool:
    start, end = quiet
    if start == end:
        return False
    return start <= minute or minute < end if start > end else start <= minute < end


class ProactiveStore:
    def __init__(self, data_dir: Path) -> None:
        self.file = data_dir / "proactive.json"
        self._lock = threading.RLock()

    def read(self) -> dict[str, Any]:
        try:
            d = json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            d = {}
        d.setdefault("reminders", [])
        d.setdefault("watchers", [])
        d.setdefault("quiet", list(DEFAULT_QUIET))
        d.setdefault("fired", {})
        return d

    def write(self, d: dict[str, Any]) -> None:
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, indent=2), "utf-8")
        tmp.replace(self.file)

    # ---- changes (called only from approved proposals or the owner's CLI) --------------------------
    def add_reminder(self, text: str, at_ts: float, now: float, kind: str = "reminder") -> dict[str, Any]:
        with self._lock:
            d = self.read()
            pending = [r for r in d["reminders"] if r["status"] == "pending"]
            if len(pending) >= MAX_REMINDERS:
                raise ValueError(f"You already have {MAX_REMINDERS} reminders waiting. Cancel some first.")
            r = {"id": str(uuid.uuid4()), "text": text[:200], "at": _iso(at_ts), "created": _iso(now), "status": "pending", "kind": kind}
            d["reminders"].append(r)
            d["reminders"] = [x for x in d["reminders"] if x["status"] == "pending"][-MAX_REMINDERS:] + \
                [x for x in d["reminders"] if x["status"] != "pending"][-20:]
            self.write(d)
            return r

    def add_watcher(self, kind: str, now: float) -> dict[str, Any]:
        if kind not in WATCH_KINDS:
            raise ValueError("Unknown watcher.")
        with self._lock:
            d = self.read()
            if any(w["kind"] == kind for w in d["watchers"]):
                raise ValueError("That watcher is already on.")
            if len(d["watchers"]) >= MAX_WATCHERS:
                raise ValueError(f"At most {MAX_WATCHERS} watchers.")
            w = {"id": str(uuid.uuid4()), "kind": kind, "created": _iso(now)}
            d["watchers"].append(w)
            self.write(d)
            return w

    def cancel(self, item_id: str) -> bool:
        with self._lock:
            d = self.read()
            for r in d["reminders"]:
                if r["id"] == item_id and r["status"] == "pending":
                    r["status"] = "cancelled"
                    self.write(d)
                    return True
            before = len(d["watchers"])
            d["watchers"] = [w for w in d["watchers"] if w["id"] != item_id]
            if len(d["watchers"]) != before:
                self.write(d)
                return True
            return False

    def set_quiet(self, start: int, end: int) -> None:
        with self._lock:
            d = self.read()
            d["quiet"] = [start, end]
            self.write(d)

    def pending(self) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        d = self.read()
        return sorted((r for r in d["reminders"] if r["status"] == "pending"), key=lambda r: r["at"]), d["watchers"]


class ProactiveEngine:
    """Runs from the scheduler's loop. Returns notification texts; delivery is the caller's job."""

    def __init__(self, store: ProactiveStore, grove: Callable[[], Any], tz: Callable[[], str], now: Callable[[], float]) -> None:
        self.store, self.grove, self.tz, self.now = store, grove, tz, now

    def tick(self) -> list[str]:
        now = self.now()
        tz = self.tz()
        day, minute = zoned(now, tz)
        out: list[str] = []
        with self.store._lock:
            d = self.store.read()
            quiet = in_quiet(minute, tuple(d["quiet"]))  # type: ignore[arg-type]
            if not quiet:
                for r in d["reminders"]:
                    if r["status"] == "pending" and _ts(r["at"]) <= now:
                        r["status"] = "done"
                        r["fired"] = _iso(now)
                        out.append(r["text"] if r.get("kind") == "focus" else f"Reminder: {r['text']}")
            kinds = {w["kind"] for w in d["watchers"]}
            if kinds and not quiet:
                grove = self.grove()
                tasks = None
                if grove is not None:
                    try:
                        tasks = [t for t in grove.list_tasks().tasks if not t.done]
                    except ConnectorError:
                        tasks = None  # Grove offline: try again next tick, never guess
                    except Exception:
                        tasks = None
                if tasks is not None:
                    fired = d["fired"]
                    if "overdue" in kinds:
                        new = [t for t in tasks if t.due < day and fired.get(f"overdue:{t.id}") != day]
                        for t in new:
                            fired[f"overdue:{t.id}"] = day
                        if new:
                            out.append("Overdue in Grove: " + "; ".join(f"{t.title[:80]} (due {t.due})" for t in new[:5])
                                       + (f" and {len(new) - 5} more" if len(new) > 5 else "") + ".")
                    if "due_today" in kinds and fired.get("due_today") != day:
                        fired["due_today"] = day
                        today = [t for t in tasks if t.due == day]
                        out.append(("Due today in Grove: " + "; ".join(f"{t.title[:80]} ({t.priority})" for t in today[:6]) + ".") if today
                                   else "Nothing is due today in Grove.")
                    # forget fired markers older than a week
                    d["fired"] = {k: v for k, v in fired.items() if v >= next_date(day, -7)}
            self.store.write(d)
        return out


# ---- parsing a reminder time from the router's typed fields -------------------------------------------
def reminder_time(now: float, tz: str, due: str = "", time: str = "", minutes: str = "") -> float | None:
    """When a reminder should fire: in N minutes, or at HH:MM on a date (today, or tomorrow if that time passed)."""
    if minutes.isdigit() and 1 <= int(minutes) <= 60 * 24 * 30:
        return now + int(minutes) * 60
    m = parse_hm(time)
    if m is None:
        return None
    today, minute = zoned(now, tz)
    day = due if re.match(r"^\d{4}-\d{2}-\d{2}$", due or "") else (today if m > minute else next_date(today, 1))
    at = zone_instant(day, m, tz)
    return at if at > now else None
