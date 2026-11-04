"""ARC-owned persistent memory (SQLite). Every query is scoped to one ARC
profile, so profiles never see each other's records. Only the user confirms a
record; model output never becomes memory on its own."""

from __future__ import annotations

import re
import sqlite3
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

KINDS = ("goal", "project", "preference", "routine", "commitment", "learning", "decision", "context")
SCHEMA_VERSION = 1
MAX_RECORDS = 500
_SCHEMA = f"""
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ({",".join(repr(k) for k in KINDS)})),
  text TEXT NOT NULL CHECK (length(trim(text)) BETWEEN 1 AND 240),
  status TEXT NOT NULL CHECK (status = 'confirmed'),
  share INTEGER NOT NULL CHECK (share IN (0, 1)),
  source_kind TEXT NOT NULL CHECK (source_kind IN ('user', 'import', 'migration')),
  source_ref TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS memories_profile ON memories(profile_id);
"""
_WORDS = re.compile(r"[^\W_]{3,}", re.U)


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


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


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
        db.executescript(_SCHEMA)
        db.execute("INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', ?)", (str(SCHEMA_VERSION),))
        version = int(db.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()[0])
        if version > SCHEMA_VERSION:
            raise MemoryStoreError(f"Memory store schema {version} is newer than this ARC ({SCHEMA_VERSION}).")
        return db

    def close(self) -> None:
        self._db.close()

    def _rows(self, sql: str, args: tuple = ()) -> list[MemoryRecord]:
        cur = self._db.execute(sql, args)
        return [
            MemoryRecord(r[0], r[1], r[2], bool(r[3]), r[4], r[5], r[6], r[7])
            for r in cur.fetchall()
        ]

    def list(self) -> list[MemoryRecord]:
        return self._rows(
            "SELECT id, kind, text, share, source_kind, source_ref, created_at, updated_at FROM memories WHERE profile_id=? ORDER BY created_at",
            (self.profile_id,),
        )

    def get(self, record_id: str) -> MemoryRecord | None:
        rows = self._rows(
            "SELECT id, kind, text, share, source_kind, source_ref, created_at, updated_at FROM memories WHERE profile_id=? AND id=?",
            (self.profile_id, record_id),
        )
        return rows[0] if rows else None

    def add(self, kind: str, text: str, share: bool = True, source_kind: str = "user", source_ref: str = "told ARC") -> MemoryRecord:
        if kind not in KINDS:
            raise MemoryStoreError(f"Unknown memory kind: {kind}")
        clean = _clean(text)
        now = _now()
        rid = str(uuid.uuid4())
        with self._tx():
            count = self._db.execute("SELECT COUNT(*) FROM memories WHERE profile_id=?", (self.profile_id,)).fetchone()[0]
            if count >= MAX_RECORDS:
                raise MemoryStoreError(f"Memory is full ({MAX_RECORDS} records).")
            self._db.execute(
                "INSERT INTO memories VALUES (?,?,?,?,'confirmed',?,?,?,?,?)",
                (rid, self.profile_id, kind, clean, int(share), source_kind, source_ref[:120], now, now),
            )
        return self.get(rid)  # type: ignore[return-value]

    def add_many(self, items: list[tuple[str, str, bool]], source_kind: str, source_ref: str) -> list[str]:
        """Insert (kind, text, share) records atomically: all or none."""
        now = _now()
        rows = []
        for kind, text, share in items:
            if kind not in KINDS:
                raise MemoryStoreError(f"Unknown memory kind: {kind}")
            rows.append((str(uuid.uuid4()), self.profile_id, kind, _clean(text), int(share), source_kind, source_ref[:120], now, now))
        with self._tx():
            count = self._db.execute("SELECT COUNT(*) FROM memories WHERE profile_id=?", (self.profile_id,)).fetchone()[0]
            if count + len(rows) > MAX_RECORDS:
                raise MemoryStoreError(f"Memory would exceed {MAX_RECORDS} records.")
            self._db.executemany("INSERT INTO memories VALUES (?,?,?,?,'confirmed',?,?,?,?,?)", rows)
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
                (
                    _clean(text) if text is not None else current.text,
                    int(share if share is not None else current.share),
                    new_kind,
                    _now(),
                    self.profile_id,
                    record_id,
                ),
            )
        return self.get(record_id)  # type: ignore[return-value]

    def remove(self, record_id: str) -> bool:
        with self._tx():
            cur = self._db.execute("DELETE FROM memories WHERE profile_id=? AND id=?", (self.profile_id, record_id))
        return cur.rowcount == 1

    def relevant(self, query: str, limit: int = 8) -> list[MemoryRecord]:
        """Shared records ranked by keyword overlap; never the whole store."""
        words = set(w.lower() for w in _WORDS.findall(query))
        scored = []
        for r in self.list():
            if not r.share:
                continue
            score = len(words & set(w.lower() for w in _WORDS.findall(r.text)))
            if score:
                scored.append((score, r.updated_at, r))
        scored.sort(key=lambda x: x[1], reverse=True)  # newest first among equals
        scored.sort(key=lambda x: -x[0])
        return [r for _, _, r in scored[:limit]]

    def _tx(self):
        db = self._db

        class _Tx:
            def __enter__(self_inner):
                db.execute("BEGIN IMMEDIATE")

            def __exit__(self_inner, exc_type, exc, tb):
                db.execute("ROLLBACK" if exc_type else "COMMIT")
                return False

        return _Tx()
