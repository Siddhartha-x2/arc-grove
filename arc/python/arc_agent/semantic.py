"""Memory search by meaning: "thinking about getting a car" finds "I want to buy a new vehicle".

Vectors come from the embedding model already in LM Studio (nomic-embed-text-v1.5 by default). They are
stored next to the memory, in the same SQLite file (table `memory_vectors`), one per current, shared record,
keyed by profile. They are never sent anywhere else.

* Only current, shared records get a vector. Private, superseded and forgotten records don't, and a forgotten
  record's vector is deleted together with the record (MemoryStore.remove).
* Vectors are refreshed lazily before a search: new or edited records are embedded, and vectors for records
  that are gone are dropped. Each search embeds at most 32 records, so it stays quick.
* Retrieval is hybrid: word overlap (memory.relevant's scoring) plus a semantic bonus for records whose cosine
  similarity clears a threshold. A record can't get in on meaning alone unless it is clearly related.
* If the embedding model is unavailable, search falls back to word matching, waits 2 minutes before
  retrying, and says so in `state`. Nothing fails because of it.
"""

from __future__ import annotations

import hashlib
import math
import struct
import time
from typing import Any, Protocol

from .llm import ModelError
from .memory import MemoryRecord, MemoryStore, terms

DOC, QUERY = "search_document: ", "search_query: "  # nomic-embed task prefixes
THRESHOLD = 0.60  # measured on this PC: related pairs 0.63-0.74, unrelated <= 0.58
MAX_PER_SYNC = 32
RETRY_AFTER = 120.0

_VECTORS = """CREATE TABLE IF NOT EXISTS memory_vectors (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  model TEXT NOT NULL,
  text_hash TEXT NOT NULL,
  dim INTEGER NOT NULL CHECK (dim BETWEEN 1 AND 8192),
  vector BLOB NOT NULL
)"""


class Embedder(Protocol):
    embedding_model: str

    def embed(self, texts: list[str]) -> list[list[float]]: ...


def _hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:32]


def _pack(v: list[float]) -> bytes:
    return struct.pack(f"<{len(v)}f", *v)


def _unpack(b: bytes, dim: int) -> list[float]:
    return list(struct.unpack(f"<{dim}f", b))


def cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


class SemanticIndex:
    def __init__(self, memory: MemoryStore, embedder: Any, threshold: float = THRESHOLD, now: Any = time.monotonic) -> None:
        self.memory, self.threshold, self.now = memory, threshold, now
        model = getattr(embedder, "embedding_model", "") if hasattr(embedder, "embed") else ""
        self.embedder: Embedder | None = embedder if model else None
        self.model = model
        self.state = "ready" if self.embedder else "off"
        self._retry_at = 0.0
        if self.embedder:
            with memory._tx():
                memory._db.execute(_VECTORS)

    def _usable(self) -> bool:
        if not self.embedder:
            return False
        if self.state == "unavailable" and self.now() < self._retry_at:
            return False
        return True

    def _fail(self) -> None:
        self.state = "unavailable"
        self._retry_at = self.now() + RETRY_AFTER

    def sync(self) -> int:
        """Embed new or changed records and drop vectors for records that are gone. Returns how many were embedded."""
        if not self._usable():
            return 0
        db, pid = self.memory._db, self.memory.profile_id
        records = {r.id: r for r in self.memory.list() if r.share}
        have = {row[0]: (row[1], row[2]) for row in db.execute("SELECT id, model, text_hash FROM memory_vectors WHERE profile_id=?", (pid,))}
        gone = [i for i in have if i not in records]
        todo = [r for r in records.values() if have.get(r.id) != (self.model, _hash(r.text))][:MAX_PER_SYNC]
        done = 0
        try:
            for i in range(0, len(todo), 16):
                batch = todo[i : i + 16]
                vectors = self.embedder.embed([DOC + r.text for r in batch])  # type: ignore[union-attr]
                with self.memory._tx():
                    for r, v in zip(batch, vectors):
                        db.execute("INSERT OR REPLACE INTO memory_vectors VALUES (?,?,?,?,?,?)", (r.id, pid, self.model, _hash(r.text), len(v), _pack(v)))
                done += len(batch)
        except ModelError:
            self._fail()
        if gone:
            with self.memory._tx():
                db.executemany("DELETE FROM memory_vectors WHERE profile_id=? AND id=?", [(pid, i) for i in gone])
        if done and self.state == "unavailable":
            self.state = "ready"
        return done

    def search(self, query: str, limit: int = 6) -> list[tuple[MemoryRecord, float]]:
        """Current, shared records similar in meaning to the query, best first, above the threshold."""
        if not query.strip() or not self._usable():
            return []
        self.sync()
        if self.state == "unavailable":
            return []
        try:
            q = self.embedder.embed([QUERY + query[:1000]])[0]  # type: ignore[union-attr]
        except ModelError:
            self._fail()
            return []
        self.state = "ready"
        records = {r.id: r for r in self.memory.list() if r.share}
        out = []
        for rid, dim, blob, model, h in self.memory._db.execute(
            "SELECT id, dim, vector, model, text_hash FROM memory_vectors WHERE profile_id=?", (self.memory.profile_id,)
        ):
            r = records.get(rid)
            if not r or model != self.model or h != _hash(r.text) or dim != len(q):
                continue
            sim = cosine(q, _unpack(blob, dim))
            if sim >= self.threshold:
                out.append((r, sim))
        out.sort(key=lambda x: -x[1])
        return out[:limit]


def hybrid(memory: MemoryStore, index: SemanticIndex | None, query: str, limit: int = 8, boost: tuple[str, ...] = (),
           now: float | None = None) -> list[MemoryRecord]:
    """Word matching plus meaning. Without a usable index this is exactly memory.relevant()."""
    lexical = memory.relevant(query, max(limit, 8), boost=boost, now=now)
    semantic = index.search(query, max(limit, 8)) if index else []
    if not semantic:
        return lexical[:limit]
    q = terms(query)
    sims = {r.id: s for r, s in semantic}
    pool = {r.id: r for r in lexical} | {r.id: r for r, _ in semantic}
    scored = []
    for r in pool.values():
        score = len(q & terms(r.text)) * 2.0 + (1.0 if r.kind in boost else 0.0) - (0.5 if r.stale(now) else 0.0)
        if r.id in sims:
            score += 1.0 + 4.0 * (sims[r.id] - index.threshold) / (1.0 - index.threshold)  # type: ignore[union-attr]
        scored.append((score, r.updated_at, r))
    scored.sort(key=lambda x: x[1], reverse=True)
    scored.sort(key=lambda x: -x[0])
    return [r for _, _, r in scored[:limit]]


def best_by_meaning(index: SemanticIndex | None, query: str) -> MemoryRecord | None:
    """For "forget …" / "actually …" when no words match: the one clearly closest record, or None."""
    hits = index.search(query, 2) if index else []
    if not hits:
        return None
    if hits[0][1] < index.threshold + 0.05 or (len(hits) > 1 and hits[0][1] - hits[1][1] < 0.03):  # type: ignore[union-attr]
        return None
    return hits[0][0]
