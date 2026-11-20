"""Other local model servers: any OpenAI-compatible server on 127.0.0.1 (Ollama, llama.cpp...), chosen by the
owner; LM Studio stays the default, and a bad setting falls back to it. A fake server on loopback only."""

from __future__ import annotations

import json
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from arc_agent import cli
from arc_agent.config import Settings
from arc_agent.llm import LMStudioProvider, ModelError, OpenAICompatProvider, model_config, save_model_config
from arc_agent.service import make_provider

from .fakes import free_port


class FakeOpenAI:
    def __init__(self, models: list[str]) -> None:
        self.models, self.bodies = models, []
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):  # noqa: D401
                pass

            def _json(self, code, value):
                b = json.dumps(value).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def do_GET(self):
                if self.path == "/v1/models":
                    return self._json(200, {"object": "list", "data": [{"id": m, "object": "model"} for m in outer.models]})
                self._json(404, {})

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                outer.bodies.append((self.path, body))
                if self.path == "/v1/chat/completions":
                    content = json.dumps({"tool": "chat"}) if body.get("response_format") else "Hi there."
                    return self._json(200, {"choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}]})
                if self.path == "/v1/embeddings":
                    return self._json(200, {"data": [{"index": i, "embedding": [0.1, 0.2, 0.3]} for i, _ in enumerate(body["input"])]})
                self._json(404, {})

        self.port = free_port()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", self.port), H)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


class ModelServerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.srv = FakeOpenAI(["qwen3:8b", "nomic-embed-text:latest"])
        self.addCleanup(self.srv.close)
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)

    def test_status_finds_the_named_model(self) -> None:
        self.assertEqual(OpenAICompatProvider(self.srv.port, "qwen3:8b").status().state, "ready")
        self.assertEqual(OpenAICompatProvider(self.srv.port, "qwen3").status().model_id, "qwen3:8b", "a name without its tag matches")
        self.assertEqual(OpenAICompatProvider(self.srv.port, "llama3.2").status().state, "unloaded", "ARC never pulls a model")
        self.assertEqual(OpenAICompatProvider(self.srv.port, "").status().model_id, "qwen3:8b", "the only chat model is used")
        self.assertEqual(OpenAICompatProvider(free_port(), "qwen3:8b").status().state, "offline")

    def test_chat_json_and_embeddings_on_loopback(self) -> None:
        m = OpenAICompatProvider(self.srv.port, "qwen3:8b", embedding_model="nomic-embed-text:latest")
        self.assertEqual(m.base, f"http://127.0.0.1:{self.srv.port}")
        self.assertEqual(m.complete([{"role": "user", "content": "hi"}]), "Hi there.")
        out = m.complete([{"role": "user", "content": "route"}], schema={"type": "object", "properties": {"tool": {"type": "string"}}})
        self.assertEqual(out, {"tool": "chat"})
        path, body = self.srv.bodies[-1]
        self.assertEqual((path, body["model"], body["response_format"]["type"]), ("/v1/chat/completions", "qwen3:8b", "json_schema"))
        self.assertEqual(m.embed(["a", "b"]), [[0.1, 0.2, 0.3]] * 2)
        with self.assertRaises(ModelError):
            OpenAICompatProvider(self.srv.port, "qwen3:8b").embed(["a"])  # no embedding model chosen: word matching

    def test_setting_is_validated_and_falls_back_to_lm_studio(self) -> None:
        self.assertEqual(model_config(self.data), {"kind": "lmstudio"})
        save_model_config(self.data, "openai", self.srv.port, "qwen3:8b", "nomic-embed-text:latest")
        self.assertEqual(model_config(self.data)["model"], "qwen3:8b")
        for port, name, emb in ((80, "qwen3", ""), (70000, "qwen3", ""), (11434, "", ""), (11434, "qwen 3", ""), (11434, "q;rm -rf", ""), (11434, "qwen3", "a b")):
            with self.assertRaises(ValueError, msg=(port, name, emb)):
                save_model_config(self.data, "openai", port, name, emb)
        self.assertEqual(model_config(self.data)["model"], "qwen3:8b", "a refused change keeps the working setting")
        (self.data / "model.json").write_text(json.dumps({"kind": "openai", "port": "11434", "model": "x"}))
        self.assertEqual(model_config(self.data), {"kind": "lmstudio"}, "a bad file means LM Studio")
        (self.data / "model.json").write_text("not json")
        self.assertEqual(model_config(self.data), {"kind": "lmstudio"})

    def test_service_uses_the_chosen_server(self) -> None:
        settings = Settings(data_dir=self.data, port=free_port())
        self.assertIsInstance(make_provider(settings), LMStudioProvider)
        self.assertNotIsInstance(make_provider(settings), OpenAICompatProvider)
        save_model_config(self.data, "openai", self.srv.port, "qwen3:8b")
        p = make_provider(settings)
        self.assertIsInstance(p, OpenAICompatProvider)
        self.assertEqual(p.status().state, "ready")

    def test_cli_sets_and_resets(self) -> None:
        import contextlib
        import io

        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            self.assertEqual(cli.main(["--data-dir", str(self.data), "model-server", "ollama", str(self.srv.port), "qwen3:8b"]), 0)
            self.assertEqual(cli.main(["--data-dir", str(self.data), "model-server", "ollama", "abc", "qwen3:8b"]), 2)
        self.assertIn(f"127.0.0.1:{self.srv.port}, model qwen3:8b", buf.getvalue())
        with contextlib.redirect_stdout(io.StringIO()):
            cli.main(["--data-dir", str(self.data), "model-server", "lmstudio"])
        self.assertEqual(model_config(self.data), {"kind": "lmstudio"})


if __name__ == "__main__":
    unittest.main()
