"""Memory search by meaning: hybrid recall, fallbacks, vector lifecycle, isolation, and the agent end to end.
A deterministic concept embedder stands in for nomic-embed; the real model runs only with ARC_REAL_MODEL=1."""

from __future__ import annotations

import os
import tempfile
import unittest
import uuid
from pathlib import Path

from arc_agent.config import Settings
from arc_agent.context import ContextBuilder
from arc_agent.llm import LMStudioProvider, ModelError
from arc_agent.memory import MemoryStore
from arc_agent.semantic import SemanticIndex, best_by_meaning, cosine, hybrid
from arc_agent.service import ArcService

from .fakes import ScriptedModel, fixture_router, free_port
from .test_service import call

CONCEPTS = [
    {"car", "vehicle", "automobile", "drive", "driving"},
    {"backend", "api", "apis", "database", "databases", "server"},
    {"birthday", "sister", "family"},
    {"focus", "focused", "deep", "study", "concentrate"},
]


class ConceptEmbedder:
    """Words in the same concept get similar vectors; everything else is near-orthogonal."""

    embedding_model = "fake-concepts"

    def __init__(self) -> None:
        self.calls = 0
        self.down = False

    def embed(self, texts: list[str]) -> list[list[float]]:
        self.calls += 1
        if self.down:
            raise ModelError("offline", "embedding model offline")
        out = []
        for t in texts:
            words = {w.strip(".,?!'").lower() for w in t.split(":", 1)[-1].split()}
            v = [0.05] * (len(CONCEPTS) + 1)
            for i, c in enumerate(CONCEPTS):
                v[i] += 1.0 * len(words & c)
            out.append(v)
        return out


class EmbeddingModel(ScriptedModel):
    embedding_model = "fake-concepts"

    def __init__(self, **kw) -> None:
        super().__init__(fixture_router, **kw)
        self.embedder = ConceptEmbedder()

    def embed(self, texts: list[str]) -> list[list[float]]:
        return self.embedder.embed(texts)


def store(test: unittest.TestCase, d: Path | None = None, profile: str | None = None) -> MemoryStore:
    if d is None:
        t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        test.addCleanup(t.cleanup)
        d = Path(t.name)
    s = MemoryStore(d / "m.sqlite3", profile or str(uuid.uuid4()))
    test.addCleanup(s.close)
    return s


class SemanticTests(unittest.TestCase):
    def setUp(self) -> None:
        self.mem = store(self)
        self.emb = ConceptEmbedder()
        self.clock = [0.0]
        self.index = SemanticIndex(self.mem, self.emb, now=lambda: self.clock[0])
        self.vehicle = self.mem.add("goal", "Buy a new vehicle next year")
        self.backend = self.mem.add("goal", "Become a strong backend developer")
        self.mem.add("preference", "My sister's birthday is in March")

    def test_meaning_finds_what_words_miss(self) -> None:
        self.assertEqual(self.mem.relevant("thinking about getting a car"), [], "no shared words")
        found = hybrid(self.mem, self.index, "thinking about getting a car", 3)
        self.assertEqual([r.id for r in found], [self.vehicle.id])
        found = hybrid(self.mem, self.index, "help me with APIs and databases", 3)
        self.assertEqual(found[0].id, self.backend.id)
        self.assertEqual(self.index.state, "ready")

    def test_words_still_rank_and_unrelated_stays_out(self) -> None:
        found = hybrid(self.mem, self.index, "backend developer roadmap", 5)
        self.assertEqual(found[0].id, self.backend.id)
        self.assertNotIn(self.vehicle.id, [r.id for r in found], "below the threshold, meaning adds nothing")

    def test_fallback_when_embeddings_are_down(self) -> None:
        self.emb.down = True
        self.assertEqual(hybrid(self.mem, self.index, "backend developer", 3)[0].id, self.backend.id, "word matching still works")
        self.assertEqual(self.index.state, "unavailable")
        calls = self.emb.calls
        hybrid(self.mem, self.index, "car", 3)
        self.assertEqual(self.emb.calls, calls, "no retry storm: waits before trying again")
        self.emb.down = False
        self.clock[0] += 121
        self.assertEqual([r.id for r in hybrid(self.mem, self.index, "my car", 3)], [self.vehicle.id])
        self.assertEqual(self.index.state, "ready")

    def test_vector_lifecycle_and_privacy(self) -> None:
        secret = self.mem.add("context", "Private note about my car loan", share=False)
        self.index.sync()
        ids = lambda: {r[0] for r in self.mem._db.execute("SELECT id FROM memory_vectors")}  # noqa: E731
        self.assertNotIn(secret.id, ids(), "private records are never embedded")
        self.assertIn(self.vehicle.id, ids())
        self.mem.remove(self.vehicle.id)
        self.assertNotIn(self.vehicle.id, ids(), "forgetting deletes the vector at once")
        new = self.mem.supersede(self.backend.id, "Become a strong backend and database developer")
        self.index.sync()
        self.assertNotIn(self.backend.id, ids(), "a superseded record's vector is dropped")
        self.assertIn(new.id, ids())
        before = self.emb.calls
        self.index.sync()
        self.assertEqual(self.emb.calls, before, "unchanged records aren't embedded again")

    def test_profiles_never_see_each_others_vectors(self) -> None:
        other = store(self, self.mem.path.parent)
        other_index = SemanticIndex(other, self.emb)
        other.add("goal", "Learn to drive this summer")
        self.assertEqual([r.text for r in hybrid(other, other_index, "car", 5)], ["Learn to drive this summer"])
        self.assertEqual([r.id for r in hybrid(self.mem, self.index, "car", 5)], [self.vehicle.id])

    def test_off_without_an_embedder(self) -> None:
        idx = SemanticIndex(self.mem, ScriptedModel())
        self.assertEqual(idx.state, "off")
        self.assertEqual(hybrid(self.mem, idx, "car", 3), [])
        self.assertIsNone(best_by_meaning(idx, "car"))

    def test_best_by_meaning_needs_a_clear_winner(self) -> None:
        self.assertEqual(best_by_meaning(self.index, "my car plans").id, self.vehicle.id)
        self.assertIsNone(best_by_meaning(self.index, "weather"), "nothing close: ask instead of guessing")

    def test_context_uses_hybrid_recall(self) -> None:
        ctx = ContextBuilder(self.mem, index=self.index).build("should I get a car?", "chat")
        self.assertIn("Buy a new vehicle next year", [i["text"] for i in ctx["context"]])

    def test_cosine(self) -> None:
        self.assertAlmostEqual(cosine([1, 0], [1, 0]), 1.0)
        self.assertEqual(cosine([0, 0], [1, 0]), 0.0)

    def test_setting_turns_it_off(self) -> None:
        old = os.environ.get("ARC_EMBED_MODEL")
        os.environ["ARC_EMBED_MODEL"] = "off"
        try:
            self.assertEqual(Settings.from_env().embedding_model, "")
        finally:
            if old is None:
                os.environ.pop("ARC_EMBED_MODEL", None)
            else:
                os.environ["ARC_EMBED_MODEL"] = old
        p = LMStudioProvider(free_port(), embedding_model="")
        with self.assertRaises(ModelError):
            p.embed(["x"])


class AgentSemanticTests(unittest.TestCase):
    def setUp(self) -> None:
        t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(t.cleanup)
        self.port = free_port()
        self.svc = ArcService(Settings(data_dir=Path(t.name), port=self.port), model=EmbeddingModel(), protect_secrets=False)
        self.svc.start()
        self.addCleanup(lambda: self.svc._server and self.svc.stop())

    def say(self, text: str) -> dict:
        return call(self.port, "POST", "/v1/message", self.svc.control_token, {"text": text})[1]

    def test_recall_and_forget_by_meaning(self) -> None:
        self.svc.memory.add("goal", "Buy a new vehicle next year")
        self.svc.memory.add("goal", "Become a strong backend developer")
        out = self.say("do you remember anything about my car?")
        self.assertIn("Buy a new vehicle next year", out["reply"])
        self.assertNotIn("backend", out["reply"])
        f = self.say("forget my car plans")
        self.assertEqual(f["proposal"]["tool"], "memory.forget")
        self.assertIn("vehicle", f["proposal"]["preview"]["delete"])
        call(self.port, "POST", f"/v1/proposals/{f['proposal']['id']}/confirm", self.svc.control_token, {})
        self.assertEqual([r.text for r in self.svc.memory.list()], ["Become a strong backend developer"])
        self.assertEqual(self.svc.memory._db.execute("SELECT COUNT(*) FROM memory_vectors").fetchone()[0], 1)


@unittest.skipUnless(os.environ.get("ARC_REAL_MODEL") == "1", "set ARC_REAL_MODEL=1 to use LM Studio's real embedding model")
class RealEmbeddingTests(unittest.TestCase):
    def test_nomic_finds_by_meaning(self) -> None:
        p = LMStudioProvider(int(os.environ.get("ARC_LM_PORT", "1235")), timeout=90)
        mem = store(self)
        idx = SemanticIndex(mem, p)
        vehicle = mem.add("goal", "I want to buy a new vehicle next year")
        backend = mem.add("goal", "Become a strong backend developer")
        mem.add("preference", "My sister's birthday is in March")
        deep = mem.add("preference", "I prefer deep work in the evening")
        self.assertEqual(hybrid(mem, idx, "thinking about getting a car", 1)[0].id, vehicle.id)
        self.assertEqual(hybrid(mem, idx, "help me get better at APIs and databases", 1)[0].id, backend.id)
        self.assertEqual(hybrid(mem, idx, "when should I do focused study?", 1)[0].id, deep.id)
        self.assertEqual(idx.state, "ready")


if __name__ == "__main__":
    unittest.main()
