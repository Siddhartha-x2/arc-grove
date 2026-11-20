"""Habits: "track a habit of reading every day", "I went to the gym", "how are my habits?".

Names, how often and which day are read from the user's words by code here, never from model output; matching a
check-in to a habit is word overlap against the user's own habit names. Every change is proposed, confirmed and
undoable by the agent. Everything lives in habits.json in ARC's data folder.
"""

from __future__ import annotations

import json
import re
import threading
import uuid
from datetime import date, timedelta
from pathlib import Path
from typing import Any

MAX_HABITS = 20
MAX_DAYS = 800  # check-ins kept per habit (over two years)
_WORD = re.compile(r"[^\W_]{2,}", re.U)
_FILLER = {"the", "my", "a", "an", "to", "of", "for", "and", "i", "me", "did", "do", "done", "went", "go", "had", "have", "today", "yesterday",
           "just", "going", "doing", "finished", "completed", "habit", "habits", "this", "morning", "evening", "night", "some", "with", "at", "in", "on", "it",
           "every", "day", "daily", "week", "times", "per", "track", "tracking", "mark", "log", "check", "off", "again", "already", "got"}
_NUMBERS = {"once": 1, "one": 1, "twice": 2, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7}
_LEAD = re.compile(r"^(please\s+)?(can you\s+)?(start|begin|add|create|set up|make|track|build|new)\s+(tracking\s+)?(a\s+|an\s+|my\s+|the\s+)?"
                   r"(new\s+)?(daily\s+|weekly\s+)?(habit\s+)?(of|to|for|called|named|:)?\s*|^(i\s+want\s+to\s+(start\s+)?)(build\s+a\s+habit\s+of\s+)?", re.I)
_FREQ = re.compile(r"\s*\b(every\s*day|everyday|daily|each\s+day|(\d|once|twice|one|two|three|four|five|six|seven)\s*(times?|x|days?)?\s*"
                   r"(a|per|each|every|in\s+a)\s+week|weekly|every\s+week|once\s+a\s+week)\b.*$", re.I)


def words(s: str) -> set[str]:
    return {w.lower() for w in _WORD.findall(s)} - _FILLER


def _stem(w: str) -> str:
    w = w.lower()
    for suf in ("ing", "ed", "es", "s"):
        if len(w) > len(suf) + 3 and w.endswith(suf):
            return w[: -len(suf)]
    return w


def matches(text: str, name: str) -> int:
    """How many of the habit name's words the text mentions (stem or 4-letter prefix match)."""
    said = {_stem(w) for w in words(text)} | {w.replace(" ", "") for w in re.findall(r"work\s*out", text.lower())}
    hit = 0
    for w in {_stem(x) for x in words(name)}:
        if any(s == w or (len(w) >= 4 and len(s) >= 4 and (s.startswith(w[:4]) and w.startswith(s[:4]))) for s in said):
            hit += 1
    return hit


def same(a: str, b: str) -> bool:
    """The same habit under another wording ("gym" and "going to the gym")."""
    wa, wb = {_stem(w) for w in words(a)}, {_stem(w) for w in words(b)}
    return bool(wa) and wa == wb


def per_week(text: str) -> int:
    """7 for daily (the default); 1-6 for "4 times a week", "twice a week", "weekly"."""
    low = text.lower()
    m = re.search(r"\b(\d|once|twice|one|two|three|four|five|six|seven)\s*(times?|x|days?)?\s*(a|per|each|every|in\s+a)\s+week\b", low)
    if m:
        n = int(m[1]) if m[1].isdigit() else _NUMBERS[m[1]]
        return max(1, min(7, n))
    if re.search(r"\b(weekly|every week|once a week)\b", low):
        return 1
    return 7


def name_from(text: str) -> str:
    t = _FREQ.sub("", text.strip())
    t = re.sub(r"^(please\s+)?(add\s+|create\s+)?(a\s+)?(new\s+)?habit\s*:\s*", "", t, flags=re.I)
    t = _LEAD.sub("", t).strip(" .!?:\"'“”")
    t = re.sub(r"^(habit\s+)?(of|to|for|called|named)\s+", "", t, flags=re.I).strip()
    t = re.sub(r"\s+habit$", "", t, flags=re.I)
    return re.sub(r"\s+", " ", t)[:40]


def day_of(text: str, today: str) -> str:
    if re.search(r"\b(yesterday|last night)\b", text, re.I):
        return (date.fromisoformat(today) - timedelta(days=1)).isoformat()
    return today


def often(n: int) -> str:
    return "every day" if n >= 7 else "once a week" if n == 1 else "twice a week" if n == 2 else f"{n} times a week"


def _monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def streak(h: dict[str, Any], days: set[str], today: str) -> tuple[int, str]:
    """(length, unit): consecutive days for daily habits (counting from yesterday if today isn't done yet), or
    consecutive weeks that met the target for weekly ones (this week counts once it's met)."""
    t = date.fromisoformat(today)
    if h["per_week"] >= 7:
        d = t if today in days else t - timedelta(days=1)
        n = 0
        while d.isoformat() in days:
            n += 1
            d -= timedelta(days=1)
        return n, "day"
    week = _monday(t)

    def count(start: date) -> int:
        return sum(1 for i in range(7) if (start + timedelta(days=i)).isoformat() in days)

    n = 0
    if count(week) >= h["per_week"]:
        n = 1
    week -= timedelta(days=7)
    created = date.fromisoformat(h.get("created", today))
    while week + timedelta(days=6) >= created and count(week) >= h["per_week"]:
        n += 1
        week -= timedelta(days=7)
    return n, "week"


class HabitStore:
    def __init__(self, data_dir: Path) -> None:
        self.file = data_dir / "habits.json"
        self._lock = threading.Lock()

    def read(self) -> dict[str, Any]:
        try:
            d = json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            d = {}
        if not isinstance(d, dict):
            d = {}
        habits = [h for h in d.get("habits", []) if isinstance(h, dict) and isinstance(h.get("id"), str) and isinstance(h.get("name"), str)
                  and isinstance(h.get("per_week"), int) and 1 <= h["per_week"] <= 7][:MAX_HABITS]
        raw = d.get("log") if isinstance(d.get("log"), dict) else {}
        log = {h["id"]: sorted({x for x in raw.get(h["id"], []) if isinstance(x, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", x)})[-MAX_DAYS:]
               for h in habits}
        return {"habits": habits, "log": log}

    def _write(self, d: dict[str, Any]) -> None:
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, indent=1, ensure_ascii=False), "utf-8")
        tmp.replace(self.file)

    def add(self, name: str, per: int, today: str) -> dict[str, Any]:
        h = {"id": uuid.uuid4().hex[:10], "name": name[:40], "per_week": per, "created": today}
        with self._lock:
            d = self.read()
            if len(d["habits"]) >= MAX_HABITS:
                raise ValueError(f"You already track {MAX_HABITS} habits; stop one first.")
            d["habits"].append(h)
            d["log"][h["id"]] = []
            self._write(d)
        return h

    def remove(self, habit_id: str) -> tuple[dict[str, Any], list[str]] | None:
        with self._lock:
            d = self.read()
            h = next((x for x in d["habits"] if x["id"] == habit_id), None)
            if not h:
                return None
            days = d["log"].pop(habit_id, [])
            d["habits"] = [x for x in d["habits"] if x["id"] != habit_id]
            self._write(d)
            return h, days

    def restore(self, h: dict[str, Any], days: list[str]) -> None:
        with self._lock:
            d = self.read()
            if not any(x["id"] == h["id"] for x in d["habits"]) and len(d["habits"]) < MAX_HABITS:
                d["habits"].append(h)
                d["log"][h["id"]] = days
                self._write(d)

    def mark(self, habit_id: str, day: str, done: bool = True) -> bool:
        """Add (or remove) a check-in; False if nothing changed (already marked, or the habit is gone)."""
        with self._lock:
            d = self.read()
            if habit_id not in d["log"]:
                return False
            days = set(d["log"][habit_id])
            if (day in days) == done:
                return False
            days = days | {day} if done else days - {day}
            d["log"][habit_id] = sorted(days)[-MAX_DAYS:]
            self._write(d)
            return True


def week_count(days: set[str], today: str) -> int:
    start = _monday(date.fromisoformat(today))
    return sum(1 for i in range(7) if (start + timedelta(days=i)).isoformat() in days and (start + timedelta(days=i)).isoformat() <= today)


def status(store: HabitStore, today: str, only: str = "") -> str:
    d = store.read()
    if not d["habits"]:
        return "You're not tracking any habits yet. Say “track a habit of reading every day” or “gym 4 times a week”."
    habits = d["habits"]
    if only:
        best = max(habits, key=lambda h: matches(only, h["name"]))
        if matches(only, best["name"]):
            habits = [best]
    parts, left = [], []
    for h in habits:
        days = set(d["log"].get(h["id"], []))
        n, unit = streak(h, days, today)
        done_today = today in days
        if h["per_week"] >= 7:
            line = f"{h['name']}: {'done today' if done_today else 'not yet today'}, {n}-{unit} streak"
            if not done_today:
                left.append(h["name"])
        else:
            c = week_count(days, today)
            line = f"{h['name']}: {c} of {h['per_week']} this week" + (f", {n}-{unit} streak" if n else "")
            if c < h["per_week"] and not done_today:
                left.append(f"{h['name']} ({c} of {h['per_week']} this week)")
        parts.append(line)
    out = "Habits: " + "; ".join(parts) + "."
    if left and not only:
        out += " Still open today: " + ", ".join(left) + "."
    elif not only:
        out += " All done for today."
    return out


def briefing_line(store: HabitStore, today: str) -> str | None:
    d = store.read()
    left = []
    for h in d["habits"]:
        days = set(d["log"].get(h["id"], []))
        if today in days:
            continue
        if h["per_week"] >= 7:
            n, _ = streak(h, days, today)
            left.append(h["name"] + (f" ({n}-day streak)" if n >= 2 else ""))
        elif week_count(days, today) < h["per_week"]:
            left.append(f"{h['name']} ({week_count(days, today)} of {h['per_week']} this week)")
    return "Habits for today: " + ", ".join(left) + "." if left else None
