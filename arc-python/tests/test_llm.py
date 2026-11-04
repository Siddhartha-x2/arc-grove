"""LM Studio adapter against a fake LM Studio: ready/unloaded/offline status,
structured output, malformed replies, tool calls, truncation, timeouts."""

from __future__ import annotations

import unittest

from arc_agent.llm import LMStudioProvider, ModelError

from .fakes import FakeLMStudio, free_port

SCHEMA = {"type": "object", "properties": {"tool": {"type": "string"}}, "required": ["tool"]}
MSG = [{"role": "user", "content": "hi"}]


class LLMTests(unittest.TestCase):
    def provider(self, srv: FakeLMStudio, timeout: float = 5) -> LMStudioProvider:
        self.addCleanup(srv.close)
        return LMStudioProvider(srv.port, timeout=timeout)

    def test_structured_output_and_request_shape(self) -> None:
        srv = FakeLMStudio("ok", '{"tool":"system.echo"}')
        p = self.provider(srv)
        self.assertEqual(p.status().state, "ready")
        self.assertEqual(p.complete(MSG, SCHEMA), {"tool": "system.echo"})
        body = srv.requests[-1]
        self.assertEqual(body["model"], "qwen3.5-9b")
        self.assertEqual(body["response_format"]["type"], "json_schema")
        self.assertFalse(body["store"])

    def test_plain_text(self) -> None:
        self.assertEqual(self.provider(FakeLMStudio("ok", "  hello  ")).complete(MSG), "hello")

    def test_unloaded_and_offline(self) -> None:
        p = self.provider(FakeLMStudio("unloaded"))
        self.assertEqual(p.status().state, "unloaded")
        with self.assertRaises(ModelError) as e:
            p.complete(MSG)
        self.assertEqual(e.exception.code, "model_unloaded")
        off = LMStudioProvider(free_port())
        self.assertEqual(off.status().state, "offline")
        with self.assertRaises(ModelError) as e:
            off.complete(MSG)
        self.assertEqual(e.exception.code, "model_offline")

    def test_failures_map_to_stable_codes(self) -> None:
        cases = {"malformed": "malformed", "tool_calls": "malformed", "length": "malformed", "http500": "error"}
        for mode, code in cases.items():
            with self.subTest(mode=mode), self.assertRaises(ModelError) as e:
                self.provider(FakeLMStudio(mode)).complete(MSG, SCHEMA)
            self.assertEqual(e.exception.code, code)
        with self.assertRaises(ModelError) as e:
            self.provider(FakeLMStudio("ok", "not json")).complete(MSG, SCHEMA)
        self.assertEqual(e.exception.code, "malformed")

    def test_timeout(self) -> None:
        with self.assertRaises(ModelError) as e:
            self.provider(FakeLMStudio("slow"), timeout=0.5).complete(MSG)
        self.assertEqual(e.exception.code, "timeout")


if __name__ == "__main__":
    unittest.main()
