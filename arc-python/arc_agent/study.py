"""Study quizzes from the owner's own notes: questions come only from passages of their shared documents, answers are
checked leniently, and progress is kept so ARC can suggest what to revise (spaced repetition).

Reads documents only (through the private passage index); nothing in the files changes. Progress lives in
study.json in ARC's data folder: topics, scores, dates and the questions missed (with their short answers).
"""

from __future__ import annotations

import json
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

QUIZ_SIZE = 5
MAX_MISSED = 30
# After a good score, revise again after these many days, growing with each good attempt in a row.
INTERVALS = (1, 3, 7, 14, 30)
STOP = re.compile(r"^(stop|end|quit|exit|cancel)(\s+(the\s+)?(quiz|test|it))?[.!]*$|^(i'?m done|that'?s enough|no more)[.!]*$", re.I)
SKIP = re.compile(r"^(skip|next|pass|i don'?t know|idk|no idea|dunno|show (me )?(the )?answer)[.!]*$", re.I)
HINT = re.compile(r"^(hint|give me a hint|clue|help)[.!?]*$", re.I)
REPEAT = re.compile(r"^(repeat|again|say (it|that) again|what was the question)[.!?]*$", re.I)
RESUME = re.compile(r"^(continue|resume)(\s+(the\s+|my\s+)?(quiz|test))?[.!]*$", re.I)
# Messages during a quiz that are clearly something else: answered normally, and the quiz pauses.
COMMAND = re.compile(r"^(please\s+)?(open|close|launch|remind|search|look\s+up|find|move|rename|tidy|brief|show|play|pause|start|stop\s+the\s+music|set|"
                     r"cancel|add|mark|delete|remove|schedule|block|summari[sz]e|what'?s\s+(the\s+)?(weather|news|time|date)|any\s+(news|email)|"
                     r"what\s+do\s+my\s+notes|how\s+am\s+i\s+doing|quiz\s+me)\b", re.I)
MISTAKES = re.compile(r"\b(my\s+)?(mistakes|what\s+i\s+(got|get)\s+wrong|wrong\s+answers|missed\s+questions)\b", re.I)
_TOPIC_LEAD = re.compile(r"^(please\s+)?(can\s+you\s+)?(quiz|test)\s+me\s+(on|about|in)?\s*|^(ask\s+me\s+(some\s+)?questions\s+(on|about))\s*|"
                         r"^(give\s+me\s+(a\s+)?(quiz|test)\s+(on|about))\s*", re.I)
_WORDS = re.compile(r"[^\W_]{3,}", re.U)
_STOPWORDS = {"the", "and", "for", "are", "was", "with", "that", "this", "from", "into", "which", "what", "its", "their", "there", "they", "has",
              "have", "had", "can", "will", "not", "but", "you", "your", "all", "any", "each", "one", "two", "also", "than", "then", "used"}


def topic_from(text: str) -> tuple[str, str]:
    """(topic, file words) from "quiz me on normalization from my DBMS notes"."""
    t = _TOPIC_LEAD.sub("", text.strip()).strip(" ?.!")
    m = re.search(r"\s+(from|in|using)\s+(my\s+)?(.+?)(\s+(notes|pdf|file|slides|document))?$", t, re.I)
    if m and len(t[: m.start()].split()) >= 1:
        return t[: m.start()].strip()[:80], (m[3] + (" " + m[5] if m[5] else "")).strip()[:120]
    return t[:80], ""


def key_of(topic: str) -> str:
    return " ".join(sorted({w.lower() for w in _WORDS.findall(topic)} - _STOPWORDS))[:80] or topic.lower()[:80]


def overlap_grade(answer: str, expected: str) -> str:
    """Grading without the model: how much of the expected answer's key words the answer contains."""
    want = {w.lower() for w in _WORDS.findall(expected)} - _STOPWORDS
    got = {w.lower() for w in _WORDS.findall(answer)} - _STOPWORDS
    if not want:
        return "partly"
    hit = sum(1 for w in want if w in got or any(g.startswith(w[:5]) and len(w) >= 5 for g in got)) / len(want)
    return "correct" if hit >= 0.6 else "partly" if hit >= 0.3 else "wrong"


class StudyStore:
    def __init__(self, data_dir: Path) -> None:
        self.file = data_dir / "study.json"
        self._lock = threading.Lock()

    def read(self) -> dict[str, Any]:
        try:
            d = json.loads(self.file.read_text("utf-8"))
            return d if isinstance(d, dict) and isinstance(d.get("topics"), dict) else {"topics": {}}
        except (OSError, ValueError):
            return {"topics": {}}

    def _write(self, d: dict[str, Any]) -> None:
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, indent=1), "utf-8")
        tmp.replace(self.file)

    def record(self, label: str, score: float, total: int, missed: list[dict[str, str]], got_right: list[str], now: float) -> dict[str, Any]:
        with self._lock:
            d = self.read()
            t = d["topics"].setdefault(key_of(label), {"label": label[:80], "attempts": [], "missed": []})
            t["label"] = label[:80]
            t["attempts"] = (t.get("attempts", []) + [{"at": datetime.fromtimestamp(now, timezone.utc).isoformat(), "score": score, "total": total}])[-20:]
            kept = [m for m in t.get("missed", []) if m.get("q") not in got_right]
            seen = {m.get("q") for m in kept}
            t["missed"] = (kept + [m for m in missed if m["q"] not in seen])[-MAX_MISSED:]
            self._write(d)
            return t

    def record_mistakes_review(self, got_right: list[str]) -> None:
        """Questions answered right in a mistakes quiz leave the mistakes list."""
        with self._lock:
            d = self.read()
            for t in d["topics"].values():
                t["missed"] = [m for m in t.get("missed", []) if m.get("q") not in got_right]
            self._write(d)

    def mistakes(self, limit: int = QUIZ_SIZE) -> list[dict[str, str]]:
        out = []
        for t in self.read()["topics"].values():
            for m in t.get("missed", []):
                out.append({**m, "topic": t.get("label", "")})
        return out[-limit:]

    def summary(self, now: float) -> list[dict[str, Any]]:
        """Each topic with its last score and whether it's due for revision."""
        rows = []
        for t in self.read()["topics"].values():
            att = t.get("attempts", [])
            if not att:
                continue
            last = att[-1]
            pct = round(100 * last["score"] / max(1, last["total"]))
            streak = 0
            for a in reversed(att):
                if a["score"] / max(1, a["total"]) >= 0.7:
                    streak += 1
                else:
                    break
            try:
                days = (now - datetime.fromisoformat(last["at"]).timestamp()) / 86400
            except ValueError:
                days = 0
            due_after = INTERVALS[min(streak, len(INTERVALS)) - 1] if streak else 0
            rows.append({"topic": t.get("label", ""), "last_pct": pct, "attempts": len(att), "days_ago": int(days),
                         "missed": len(t.get("missed", [])), "due": pct < 70 or days >= due_after, "next_in_days": max(0, round(due_after - days))})
        rows.sort(key=lambda r: (not r["due"], r["last_pct"]))
        return rows


def ask_line(quiz: dict[str, Any]) -> str:
    i = quiz["i"]
    q = quiz["questions"][i]
    return f"Question {i + 1} of {len(quiz['questions'])}: {q['question']}"


def now_s() -> float:
    return time.time()
