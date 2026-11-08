"""Finding the owner's files the way a person asks for them, not by exact file name.

Three signals, combined:
- **Names, loosely:** related words ("resume" finds a CV), partial words ("assign" finds "Assignment"), small
  typos ("assigment"), names written together ("myResume_v2"), and Roman numerals ("unit 3" finds "UNIT-III").
- **What documents say:** a private index on this PC of the text in PDFs, Word, PowerPoint, OpenDocument, RTF and
  text files in the shared folders, searched by keywords.
- **What they mean:** the same index searched by meaning with the local embedding model in LM Studio, so "my resume"
  finds the document listing your education and skills even if "resume" appears nowhere.

The index lives in ARC's data folder, covers only the shared folders, skips secret-looking files and tool folders
(the same rules as reading), refreshes in the background, and forgets files that are gone or unshared.
"""

from __future__ import annotations

import os
import re
import sqlite3
import struct
import threading
import time
from pathlib import Path
from typing import Any, Callable

from .connectors.files import FilesConnector
from .doc_text import DOC_TYPES, extract

# Words people use for the same kind of file.
SYNONYMS: list[set[str]] = [
    {"resume", "cv", "vitae", "biodata"},
    {"notes", "note", "lecture", "lectures"},
    {"assignment", "assignments", "assgn", "homework", "hw"},
    {"presentation", "ppt", "pptx", "slides", "slide", "deck"},
    {"spreadsheet", "sheet", "excel", "xlsx", "xls"},
    {"photo", "photos", "pic", "pics", "picture", "pictures", "image", "images", "img", "screenshot", "jpg", "png"},
    {"video", "videos", "clip", "recording", "mp4"},
    {"certificate", "certificates", "cert", "certification"},
    {"marksheet", "marks", "grades", "gradesheet", "transcript", "result", "results"},
    {"timetable", "schedule"},
    {"question", "questions", "ques", "qp", "pyq", "paper", "papers"},
    {"answer", "answers", "ans", "solution", "solutions", "key"},
    {"invoice", "bill", "receipt"},
    {"unit", "chapter", "module"},
    {"report", "reports"},
    {"project", "projects"},
    {"syllabus", "curriculum"},
]
_SYN = {w: g for g in SYNONYMS for w in g}
# What a word implies about the file type.
EXT_HINTS = {"pdf": {".pdf"}, "word": {".doc", ".docx"}, "doc": {".doc", ".docx"}, "docx": {".docx"}, "ppt": {".ppt", ".pptx"},
             "pptx": {".pptx"}, "slides": {".ppt", ".pptx"}, "presentation": {".ppt", ".pptx"}, "excel": {".xls", ".xlsx", ".csv"},
             "spreadsheet": {".xls", ".xlsx", ".csv"}, "photo": {".jpg", ".jpeg", ".png", ".heic", ".webp"}, "image": {".jpg", ".jpeg", ".png", ".webp"},
             "video": {".mp4", ".mkv", ".mov", ".webm"}, "screenshot": {".png", ".jpg"}}
FILLER = {"my", "the", "a", "an", "file", "files", "document", "open", "find", "show", "me", "please", "where", "is", "of", "for",
          "from", "in", "on", "that", "this", "i", "want", "get", "pull", "up", "folder", "can", "you", "with", "and", "to", "it", "some"}
_ROMAN = {"i": "1", "ii": "2", "iii": "3", "iv": "4", "v": "5", "vi": "6", "vii": "7", "viii": "8", "ix": "9", "x": "10"}
_NUMBERS = {w: str(i) for i, ws in enumerate([(), ("one", "first", "1st"), ("two", "second", "2nd"), ("three", "third", "3rd"), ("four", "fourth", "4th"),
            ("five", "fifth", "5th"), ("six", "sixth", "6th"), ("seven", "seventh", "7th"), ("eight", "eighth", "8th"), ("nine", "ninth", "9th"),
            ("ten", "tenth", "10th")]) for w in ws}


def tokens(text: str, roman: bool = True) -> list[str]:
    """Lowercase word pieces, splitting camelCase, digits and separators; Roman numerals become digits."""
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    text = re.sub(r"([A-Za-z])(\d)|(\d)([A-Za-z])", lambda m: f"{m.group(1) or m.group(3)} {m.group(2) or m.group(4)}", text)
    out = []
    for t in re.findall(r"[^\W_]+", text.lower()):
        out.append(_NUMBERS.get(t, _ROMAN.get(t, t) if roman else t))
    return out


def _lev(a: str, b: str, cap: int = 3) -> int:
    if abs(len(a) - len(b)) > cap:
        return cap + 1
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def word_match(q: str, t: str) -> float:
    if q == t:
        return 1.0
    if q in _SYN and t in _SYN[q]:
        return 0.95
    if len(q) >= 3 and t.startswith(q):
        return 0.85
    if len(t) >= 3 and q.startswith(t) and len(t) >= len(q) - 3:
        return 0.75
    if len(q) >= 4 and len(t) >= 4:
        d = _lev(q, t, 2)
        if d == 1:
            return 0.8
        if d == 2 and min(len(q), len(t)) >= 7:
            return 0.65
    if len(q) >= 4 and q in t:
        return 0.7
    if len(t) == 1 and t.isalpha() and q.startswith(t) and len(q) >= 3:
        return 0.6  # a one-letter abbreviation, as in "2M" for "2 mark"
    return 0.0


def query_words(query: str) -> list[str]:
    return [w for w in tokens(query) if w not in FILLER]


def name_score(words: list[str], name: str) -> float:
    """How well a file name answers the query words (0..1)."""
    if not words:
        return 0.0
    stem, ext = os.path.splitext(name)
    toks = tokens(stem)
    if not toks:
        return 0.0
    total = 0.0
    hinted = False
    covered: set[int] = set()
    # initials: "NF" answers "normal form", "OS" answers "operating system"
    acronyms = set()  # written in capitals, like NF or COA (but not pieces of hex codes such as CA1AE517)
    for chunk in re.findall(r"[A-Za-z0-9]+", stem):
        if len(chunk) >= 6 and re.fullmatch(r"[0-9A-Fa-f]+", chunk) and re.search(r"\d", chunk):
            continue
        acronyms |= {m.lower() for m in re.findall(r"(?<![A-Za-z])[A-Z]{2,5}(?![a-z])", chunk)}
    for t in acronyms:
        if True:
            for i in range(len(words) - len(t) + 1):
                if "".join(w[0] for w in words[i : i + len(t)]) == t and all(len(w) > 1 for w in words[i : i + len(t)]):
                    covered.update(range(i, i + len(t)))
    for i, w in enumerate(words):
        if i in covered:
            total += 0.95
            continue
        if w in EXT_HINTS and ext.lower() in EXT_HINTS[w]:
            total += 1.0
            hinted = True
            continue
        total += max((word_match(w, t) for t in toks), default=0.0)
    score = total / len(words)
    return min(1.0, score + (0.05 if hinted else 0.0))


def _pack(v: list[float]) -> bytes:
    return struct.pack(f"{len(v)}f", *v)


def _unpack(b: bytes) -> list[float]:
    return list(struct.unpack(f"{len(b) // 4}f", b))


def _cos(a: list[float], b: list[float]) -> float:
    if len(a) != len(b) or not a:
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = sum(x * x for x in a) ** 0.5
    nb = sum(y * y for y in b) ** 0.5
    return dot / (na * nb) if na and nb else 0.0


class FileIndex:
    """A private, on-PC index of document text (and meaning vectors) for the shared folders."""

    MAX_DOCS = 5000

    def __init__(self, path: Path, files: FilesConnector, embed: Callable[[list[str]], list[list[float]]] | None = None) -> None:
        self.path = path
        self.files = files
        self.embed = embed
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.last_refresh = 0.0
        self._repo: dict[str, bool] = {}
        with self._db() as db:
            db.execute("CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY, root TEXT, name TEXT, mtime REAL, size INTEGER, text TEXT, vec BLOB)")

    def _db(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.path, timeout=10)
        db.execute("PRAGMA journal_mode=WAL")
        return db

    def _in_repo(self, folder: str) -> bool:
        """Inside a code project (a folder tree with .git)? Its README and notes are project docs, not the owner's."""
        chain = []
        d = folder
        while d and d not in self._repo:
            chain.append(d)
            if os.path.isdir(os.path.join(d, ".git")):
                self._repo.update({c: True for c in chain})
                return True
            parent = os.path.dirname(d)
            if parent == d:
                break
            d = parent
        result = self._repo.get(d, False)
        self._repo.update({c: result for c in chain})
        return result

    def count(self) -> tuple[int, int]:
        with self._db() as db:
            n = db.execute("SELECT COUNT(*), SUM(vec IS NOT NULL) FROM docs").fetchone()
        return int(n[0] or 0), int(n[1] or 0)

    def refresh(self, budget_s: float = 120.0) -> int:
        """Bring the index up to date: add new or changed documents, drop gone or unshared ones. Returns how many
        documents were (re)read."""
        start = time.monotonic()
        with self._lock:
            seen: dict[str, tuple[str, float, int]] = {}
            for root in self.files.folders():
                for full in self.files._walk(root, any_type=True, dirs=False, cap=80000):
                    ext = os.path.splitext(full)[1].lower()
                    if ext in DOC_TYPES and not (ext in (".md", ".markdown", ".txt") and self._in_repo(os.path.dirname(full))):
                        try:
                            st = os.stat(full)
                        except OSError:
                            continue
                        seen[full] = (root, st.st_mtime, st.st_size)
                        if len(seen) >= self.MAX_DOCS:
                            break
            read = 0
            with self._db() as db:
                have = {p: (m, s) for p, m, s in db.execute("SELECT path, mtime, size FROM docs")}
                gone = [p for p in have if p not in seen]
                db.executemany("DELETE FROM docs WHERE path = ?", [(p,) for p in gone])
                for full, (root, mtime, size) in seen.items():
                    if have.get(full) == (mtime, size):
                        continue
                    text = extract(full)
                    db.execute("INSERT OR REPLACE INTO docs VALUES (?,?,?,?,?,?,NULL)", (full, root, os.path.basename(full), mtime, size, text))
                    read += 1
                    if time.monotonic() - start > budget_s:
                        break
            self._embed_missing(start, budget_s)
            self.last_refresh = time.time()
            return read

    def _embed_missing(self, start: float, budget_s: float) -> None:
        if not self.embed:
            return
        with self._db() as db:
            rows = db.execute("SELECT path, name, text FROM docs WHERE vec IS NULL LIMIT 4000").fetchall()
            for i in range(0, len(rows), 16):
                batch = rows[i : i + 16]
                try:
                    vecs = self.embed([f"{name}\n{(text or '')[:1500]}" for _, name, text in batch])
                except Exception:
                    return  # the embedding model is unavailable: keep word search, try again next refresh
                db.executemany("UPDATE docs SET vec = ? WHERE path = ?", [(_pack(v), p) for v, (p, _, _) in zip(vecs, batch)])
                db.commit()
                if time.monotonic() - start > budget_s:
                    return

    def start(self, every_s: float = 1200.0) -> None:
        def loop() -> None:
            while not self._stop.is_set():
                try:
                    self.refresh()
                except Exception:
                    pass
                self._stop.wait(every_s)

        self._thread = threading.Thread(target=loop, name="arc-file-index", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def rows(self) -> list[tuple[str, str, str, str, bytes | None]]:
        with self._db() as db:
            return db.execute("SELECT path, root, name, text, vec FROM docs").fetchall()

    def text_of(self, path: str) -> str | None:
        with self._db() as db:
            r = db.execute("SELECT text FROM docs WHERE path = ?", (path,)).fetchone()
        return r[0] if r else None


class FileFinder:
    """Ranks files and folders in the shared folders against a request, by name, content and meaning."""

    def __init__(self, files: FilesConnector, index: FileIndex | None = None, embed: Callable[[list[str]], list[list[float]]] | None = None) -> None:
        self.files = files
        self.index = index
        self.embed = embed

    def search(self, query: str, limit: int = 8, dirs: bool = True) -> list[dict[str, Any]]:
        words = query_words(query)
        if not words:
            return []
        expanded = set(words) | {s for w in words for s in _SYN.get(w, ())}
        scored: dict[str, dict[str, Any]] = {}

        def put(full: str, root: str, score: float, why: str) -> None:
            cur = scored.get(full)
            if cur is None or score > cur["score"]:
                scored[full] = {"full": full, "root": root, "score": score, "why": why}

        # 1. names, loosely
        for root in self.files.folders():
            for full in self.files._walk(root, any_type=True, dirs=dirs, cap=40000):
                s = name_score(words, os.path.basename(full))
                if s >= (0.5 if len(words) == 1 else 0.6):
                    put(full, root, s, "name")
        # 2 and 3. what documents say and mean
        if self.index:
            rows = self.index.rows()
            qvec = None
            if self.embed and any(r[4] for r in rows):
                try:
                    qvec = self.embed([query])[0]
                except Exception:
                    qvec = None
            for full, root, name, text, vec in rows:
                if not os.path.exists(full):
                    continue
                low = (text or "").lower()
                head = low[:300]  # the title area: a word here says what the document is about
                kw = 0.0
                for w in expanded:
                    pat = r"\b" + re.escape(w) + r"\b"
                    if len(w) >= 3 and re.search(pat, low):
                        kw += 1.0 if re.search(pat, head) else 0.5
                kw = min(1.0, kw / max(1, len(words)))
                sem = 0.0
                if qvec is not None and vec:
                    sem = max(0.0, min(1.0, (_cos(qvec, _unpack(vec)) - 0.5) / 0.25))
                ns = name_score(words, name)
                best = max(ns, 0.8 * sem, 0.6 * kw)
                if best < 0.35:
                    continue
                combined = best + 0.12 * (ns + sem + kw) / 3
                why = "name" if ns >= max(0.8 * sem, 0.6 * kw) else "meaning" if sem * 0.8 >= 0.6 * kw else "content"
                put(full, root, combined, why)
        out = []
        for h in sorted(scored.values(), key=lambda h: (-h["score"], len(h["full"])))[:limit]:
            try:
                st = os.stat(h["full"])
            except OSError:
                continue
            snippet = ""
            if h["why"] in ("content", "meaning") and self.index:
                txt = self.index.text_of(h["full"]) or ""
                line = next((ln for ln in txt.split("\n") if any(w in ln.lower() for w in expanded if len(w) >= 3)), "") or txt.split("\n")[0] if txt else ""
                snippet = line.strip()[:90]
            out.append({**h, "dir": os.path.isdir(h["full"]), "name": os.path.basename(h["full"]), "relative": os.path.relpath(h["full"], h["root"]),
                        "size": st.st_size, "modified": time.strftime("%Y-%m-%d", time.localtime(st.st_mtime)), "snippet": snippet})
        return out
