"""ARC-owned persistent memory (SQLite). Every query is scoped to one ARC
profile, so profiles never see each other's records. Only the user confirms a
record; model output never becomes memory on its own.

Schema v2 (P8) adds, without changing that rule:
* `origin`: where a record came from (for example the Node ARC record id and
  its original source), so migrated and corrected records keep provenance;
* `superseded_by`: a correction never edits history in place. The new record
  replaces the old one for retrieval, and the old one stays, marked outdated,
  until the user deletes it;
* the `plan` kind (a plan the user approved) and the `correction` source.
A v1 store is upgraded in one transaction the first time this ARC opens it.
"""

from __future__ import annotations

import json
import re
import sqlite3
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

KINDS = ("goal", "project", "preference", "routine", "commitment", "learning", "decision", "context", "plan")
SOURCES = ("user", "import", "migration", "correction")
SCHEMA_VERSION = 2
MAX_RECORDS = 500
# How long a kind of memory stays fresh before ARC says it may be outdated (days).
FRESH_DAYS = {"context": 30, "commitment": 60, "plan": 90, "routine": 180, "learning": 180, "project": 180}
DEFAULT_FRESH_DAYS = 365


def _table(name: str) -> str:
    return f"""CREATE TABLE IF NOT EXISTS {name} (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ({",".join(repr(k) for k in KINDS)})),
  text TEXT NOT NULL CHECK (length(trim(text)) BETWEEN 1 AND 240),
  status TEXT NOT NULL CHECK (status = 'confirmed'),
  share INTEGER NOT NULL CHECK (share IN (0, 1)),
  source_kind TEXT NOT NULL CHECK (source_kind IN ({",".join(repr(s) for s in SOURCES)})),
  source_ref TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT '' CHECK (length(origin) <= 400),
  superseded_by TEXT
)"""


_SCHEMA = "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);\n" + _table("memories") + ";\nCREATE INDEX IF NOT EXISTS memories_profile ON memories(profile_id);"
_COLUMNS = "id, kind, text, share, source_kind, source_ref, created_at, updated_at, origin, superseded_by"
_WORDS = re.compile(r"[^\W_]{3,}", re.U)
_STOP = {"the", "and", "for", "with", "that", "this", "what", "should", "about", "have", "from", "into", "your", "you",
         "are", "can", "how", "want", "need", "like", "today", "work", "make", "get", "arc", "please", "will", "would"}


def stem(w: str) -> str:
    """A light stem so 'projects'/'project' and 'learning'/'learn' meet."""
    w = w.lower()
    for suffix in ("ings", "ing", "ies", "es", "ed", "s"):
        if len(w) > len(suffix) + 3 and w.endswith(suffix):
            return w[: -len(suffix)] + ("y" if suffix == "ies" else "")
    return w


def terms(text: str) -> set[str]:
    return {stem(w) for w in _WORDS.findall(text)} - _STOP


class MemoryStoreError(ValueError):
    pass


@dataclass(frozen=True)
class MemoryRecord:
    id: str
    kind: str
    text: str
    share: bool
    source_kind: str
    source_ref: str
    created_at: str
    updated_at: str
    origin: str = ""
    superseded_by: str | None = None

    @property
    def current(self) -> bool:
        return self.superseded_by is None

    def age_days(self, now: float | None = None) -> int:
        try:
            t = datetime.fromisoformat(self.updated_at).timestamp()
        except ValueError:
            return 0
        return max(0, int(((now or time.time()) - t) // 86400))

    def stale(self, now: float | None = None) -> bool:
        return self.age_days(now) > FRESH_DAYS.get(self.kind, DEFAULT_FRESH_DAYS)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _stamp(s: str | None) -> str | None:
    """An ISO timestamp from a source record, normalised to UTC, or None if it isn't one."""
    if not isinstance(s, str) or len(s) > 40:
        return None
    try:
        d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.astimezone(timezone.utc).isoformat()


def _clean(text: str) -> str:
    t = str(text).strip()
    if not t or len(t) > 240 or any(ord(c) < 32 and c not in "\t\n\r" for c in t):
        raise MemoryStoreError("Memory text must be 1-240 characters without control characters.")
    return t


class MemoryStore:
    def __init__(self, path: Path, profile_id: str) -> None:
        uuid.UUID(profile_id)
        self.path = path
        self.profile_id = profile_id
        self.recovered_from: Path | None = None
        self.upgraded_from: int | None = None
        self._db = self._open()

    def _open(self) -> sqlite3.Connection:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            db = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
            if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise sqlite3.DatabaseError("integrity check failed")
        except sqlite3.DatabaseError:
            # Controlled recovery: keep the damaged file aside and start a clean store.
            try:
                db.close()
            except Exception:
                pass
            aside = self.path.with_name(f"{self.path.name}.damaged-{int(time.time())}")
            self.path.replace(aside)
            self.recovered_from = aside
            db = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        row = db.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()
        version = int(row[0]) if row else None
        if version is not None and version > SCHEMA_VERSION:
            raise MemoryStoreError(f"Memory store schema {version} is newer than this ARC ({SCHEMA_VERSION}).")
        if version == 1:
            self._upgrade_v1(db)
        db.executescript(_SCHEMA)
        db.execute("INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', ?)", (str(SCHEMA_VERSION),))
        return db

    def _upgrade_v1(self, db: sqlite3.Connection) -> None:
        """v1 -> v2 in one transaction: rebuild the table with the wider CHECKs and the new columns, copy every
        row, and swap. If anything fails, the v1 table is untouched."""
        db.execute("BEGIN IMMEDIATE")
        try:
            db.execute(_table("memories_v2"))
            db.execute(
                "INSERT INTO memories_v2 (id, profile_id, kind, text, status, share, source_kind, source_ref, created_at, updated_at) "
                "SELECT id, profile_id, kind, text, status, share, source_kind, source_ref, created_at, updated_at FROM memories"
            )
            before = db.execute("SELECT COUNT(*) FROM memories").fetchone()[0]
            after = db.execute("SELECT COUNT(*) FROM memories_v2").fetchone()[0]
            if before != after:
                raise MemoryStoreError("Memory upgrade lost records; nothing was changed.")
            db.execute("DROP TABLE memories")
            db.execute("ALTER TABLE memories_v2 RENAME TO memories")
            db.execute("CREATE INDEX IF NOT EXISTS memories_profile ON memories(profile_id)")
            db.execute("UPDATE meta SET value=? WHERE key='schema_version'", (str(SCHEMA_VERSION),))
            db.execute("COMMIT")
            self.upgraded_from = 1
        except Exception:
            db.execute("ROLLBACK")
            raise

    def close(self) -> None:
        self._db.close()

    def _rows(self, sql: str, args: tuple = ()) -> list[MemoryRecord]:
        return [MemoryRecord(r[0], r[1], r[2], bool(r[3]), r[4], r[5], r[6], r[7], r[8], r[9]) for r in self._db.execute(sql, args).fetchall()]

    def list(self, include_superseded: bool = False) -> list[MemoryRecord]:
        where = "" if include_superseded else " AND superseded_by IS NULL"
        return self._rows(f"SELECT {_COLUMNS} FROM memories WHERE profile_id=?{where} ORDER BY created_at", (self.profile_id,))

    def get(self, record_id: str) -> MemoryRecord | None:
        rows = self._rows(f"SELECT {_COLUMNS} FROM memories WHERE profile_id=? AND id=?", (self.profile_id, record_id))
        return rows[0] if rows else None

    def changed_since(self, iso: str) -> list[MemoryRecord]:
        return self._rows(f"SELECT {_COLUMNS} FROM memories WHERE profile_id=? AND updated_at > ? ORDER BY updated_at", (self.profile_id, iso))

    def _insert_rows(self, rows: list[tuple]) -> None:
        count = self._db.execute("SELECT COUNT(*) FROM memories WHERE profile_id=?", (self.profile_id,)).fetchone()[0]
        if count + len(rows) > MAX_RECORDS:
            raise MemoryStoreError(f"Memory is full ({MAX_RECORDS} records). Delete something first.")
        self._db.executemany(
            "INSERT INTO memories (id, profile_id, kind, text, status, share, source_kind, source_ref, created_at, updated_at, origin, superseded_by) "
            "VALUES (?,?,?,?,'confirmed',?,?,?,?,?,?,NULL)", rows)

    def _row(self, kind: str, text: str, share: bool, source_kind: str, source_ref: str, created: str | None = None,
             updated: str | None = None, origin: str = "") -> tuple:
        if kind not in KINDS:
            raise MemoryStoreError(f"Unknown memory kind: {kind}")
        if source_kind not in SOURCES:
            raise MemoryStoreError(f"Unknown memory source: {source_kind}")
        now = _now()
        c = _stamp(created) or now
        u = _stamp(updated) or c
        return (str(uuid.uuid4()), self.profile_id, kind, _clean(text), int(share), source_kind, source_ref[:120], c, max(u, c), origin[:400])

    def add(self, kind: str, text: str, share: bool = True, source_kind: str = "user", source_ref: str = "told ARC", origin: str = "") -> MemoryRecord:
        row = self._row(kind, text, share, source_kind, source_ref, origin=origin)
        with self._tx():
            self._insert_rows([row])
        return self.get(row[0])  # type: ignore[return-value]

    def add_many(self, items: list[tuple], source_kind: str, source_ref: str) -> list[str]:
        """Insert records atomically: all or none. Each item is (kind, text, share) or
        (kind, text, share, {"created_at", "updated_at", "origin"}) to keep a source record's provenance."""
        rows = []
        for item in items:
            kind, text, share = item[:3]
            meta = item[3] if len(item) > 3 and isinstance(item[3], dict) else {}
            rows.append(self._row(kind, text, share, source_kind, source_ref, meta.get("created_at"), meta.get("updated_at"), meta.get("origin", "")))
        with self._tx():
            self._insert_rows(rows)
        return [r[0] for r in rows]

    def update(self, record_id: str, *, text: str | None = None, share: bool | None = None, kind: str | None = None) -> MemoryRecord:
        current = self.get(record_id)
        if not current:
            raise MemoryStoreError("That memory no longer exists.")
        new_kind = kind or current.kind
        if new_kind not in KINDS:
            raise MemoryStoreError(f"Unknown memory kind: {new_kind}")
        with self._tx():
            self._db.execute(
                "UPDATE memories SET text=?, share=?, kind=?, updated_at=? WHERE profile_id=? AND id=?",
                (_clean(text) if text is not None else current.text, int(share if share is not None else current.share), new_kind, _now(), self.profile_id, record_id),
            )
        return self.get(record_id)  # type: ignore[return-value]

    def supersede(self, record_id: str, text: str, kind: str | None = None) -> MemoryRecord:
        """A correction: the new text replaces the old record for retrieval; the old one stays as history."""
        old = self.get(record_id)
        if not old or not old.current:
            raise MemoryStoreError("That memory no longer exists or was already replaced.")
        row = self._row(kind or old.kind, text, old.share, "correction", "corrected by the user", origin=json.dumps({"corrects": old.id}))
        with self._tx():
            self._insert_rows([row])
            self._db.execute("UPDATE memories SET superseded_by=? WHERE profile_id=? AND id=?", (row[0], self.profile_id, record_id))
        return self.get(row[0])  # type: ignore[return-value]

    def remove(self, record_id: str) -> bool:
        with self._tx():
            cur = self._db.execute("DELETE FROM memories WHERE profile_id=? AND id=?", (self.profile_id, record_id))
            # A record whose replacement is deleted is not resurrected: it stays outdated history.
            # Its search vector (if any) goes with it at once: forgetting leaves nothing behind.
            if self._db.execute("SELECT 1 FROM sqlite_master WHERE name='memory_vectors'").fetchone():
                self._db.execute("DELETE FROM memory_vectors WHERE profile_id=? AND id=?", (self.profile_id, record_id))
        return cur.rowcount == 1

    def relevant(self, query: str, limit: int = 8, kinds: tuple[str, ...] | None = None, boost: tuple[str, ...] = (),
                 include_private: bool = False, now: float | None = None) -> list[MemoryRecord]:
        """Current, shared records that relate to the request; never the whole store.

        Score: overlapping stemmed terms, plus a little for kinds the request is about (`boost`), minus a little
        when a record is stale. Records with no overlap only count when their kind is boosted and the request
        names no specific subject (for example "what should I work on?" may use goals)."""
        q = terms(query)
        scored = []
        for r in self.list():
            if (not r.share and not include_private) or (kinds and r.kind not in kinds):
                continue
            overlap = len(q & terms(r.text))
            score = overlap * 2.0 + (1.0 if r.kind in boost else 0.0) - (0.5 if r.stale(now) else 0.0)
            if overlap or (r.kind in boost and score > 0):
                scored.append((score, r.updated_at, r))
        scored.sort(key=lambda x: x[1], reverse=True)  # newest first among equals
        scored.sort(key=lambda x: -x[0])
        return [r for _, _, r in scored[:limit]]

    def best_match(self, query: str) -> MemoryRecord | str:
        """The one current record a correction or deletion request is about, or a question back."""
        q = terms(query)
        scored = sorted(((len(q & terms(r.text)), r) for r in self.list()), key=lambda x: -x[0])
        scored = [s for s in scored if s[0]]
        if not scored:
            return "I couldn't find a saved memory matching that."
        if len(scored) > 1 and scored[1][0] == scored[0][0]:
            return "More than one memory matches: " + "; ".join(f"“{r.text}”" for s, r in scored[:3] if s == scored[0][0]) + ". Which one?"
        return scored[0][1]

    def _tx(self):
        db = self._db

        class _Tx:
            def __enter__(self_inner):
                db.execute("BEGIN IMMEDIATE")

            def __exit__(self_inner, exc_type, exc, tb):
                db.execute("ROLLBACK" if exc_type else "COMMIT")
                return False

        return _Tx()
