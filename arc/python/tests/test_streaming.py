"""Streamed answers: the window gets partial text while the model writes; drafts pass the false-claim filter;
only the newest draft is kept in the event feed (decisions are never pushed out); routing never streams; and a
cut-off or tool-call stream is refused like a normal reply."""

from __future__ import annotations

import json
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler
from pathlib import Path

from arc_agent.config import Settings
from arc_agent.llm import LMStudioProvider, ModelError
from arc_agent.service import ArcService
from arc_agent.ui_support import EventFeed

from .fakes import FakeLMStudio, free_port


class StreamingLM(FakeLMStudio):
    """Streams `pieces` as SSE when asked to stream; routing (schema) calls get `route` as one JSON reply."""

    def __init__(self, pieces: list[str], route: str = '{"tool":"chat"}', finish: str = "stop", tool_call: bool = False) -> None:
        self.pieces, self.route, self.finish, self.tool_call, self.streamed = pieces, route, finish, tool_call, 0
        super().__init__(content=route)

    def _post(self, h: BaseHTTPRequestHandler) -> None:
        body = json.loads(h.rfile.read(int(h.headers["Content-Length"])))
        self.requests.append(body)
        if not body.get("stream"):
            return FakeLMStudio._json_reply(h, self.route)
        self.streamed += 1
        h.send_response(200)
        h.send_header("Content-Type", "text/event-stream")
        h.end_headers()
        for i, p in enumerate(self.pieces):
            delta: dict = {"content": p}
            if self.tool_call and i == 1:
                delta = {"tool_calls": [{"function": {"name": "x"}}]}
            h.wfile.write(f"data: {json.dumps({'choices': [{'delta': delta}]})}\n\n".encode())
            h.wfile.flush()
            time.sleep(0.25)
        h.wfile.write(f"data: {json.dumps({'choices': [{'delta': {}, 'finish_reason': self.finish}]})}\n\n".encode())
        h.wfile.write(f"data: {json.dumps({'choices': [], 'usage': {'prompt_tokens': 9, 'completion_tokens': len(self.pieces)}})}\n\ndata: [DONE]\n\n".encode())


def _json_reply(h: BaseHTTPRequestHandler, content: str) -> None:
    body = json.dumps({"choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}]}).encode()
    h.send_response(200)
    h.send_header("Content-Type", "application/json")
    h.send_header("Content-Length", str(len(body)))
    h.end_headers()
    h.wfile.write(body)


FakeLMStudio._json_reply = staticmethod(_json_reply)  # type: ignore[attr-defined]


class ProviderStreamTests(unittest.TestCase):
    def test_partials_arrive_before_the_end(self) -> None:
        srv = StreamingLM(["Normalization ", "removes ", "redundancy."])
        self.addCleanup(srv.close)
        p = LMStudioProvider(srv.port)
        seen: list[tuple[float, str]] = []
        t = time.perf_counter()
        out = p.stream_text([{"role": "user", "content": "q"}], 100, lambda s: seen.append((time.perf_counter() - t, s)))
        self.assertEqual(out, "Normalization removes redundancy.")
        self.assertEqual(seen[0][1], "Normalization ")
        self.assertLess(seen[0][0], time.perf_counter() - t - 0.3, "the first words came well before the end")
        self.assertTrue(p.calls[-1]["stream"])
        self.assertIsNotNone(p.calls[-1]["ttft_s"])

    def test_cut_off_or_tool_call_streams_are_refused(self) -> None:
        for kw in ({"finish": "length"}, {"tool_call": True}):
            srv = StreamingLM(["a", "b", "c"], **kw)
            self.addCleanup(srv.close)
            with self.assertRaises(ModelError):
                LMStudioProvider(srv.port).stream_text([{"role": "user", "content": "q"}], 100, lambda s: None)


class EventFeedTests(unittest.TestCase):
    def test_only_the_newest_partial_is_kept(self) -> None:
        f = EventFeed(size=5)
        f.publish("decision", proposal_id="p1", decision="confirm")
        for i in range(50):
            f.publish("partial", replace=True, text=f"draft {i}")
        evs = f.since(0)
        self.assertEqual([e["type"] for e in evs], ["decision", "partial"])
        self.assertEqual(evs[-1]["text"], "draft 49")


class ServiceStreamTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def service(self, srv: StreamingLM) -> ArcService:
        svc = ArcService(Settings(data_dir=self.dir, port=free_port(), lm_port=srv.port), protect_secrets=False)
        self.addCleanup(svc.stop)
        return svc

    def test_window_drafts_are_filtered_and_final_reply_matches(self) -> None:
        srv = StreamingLM(["Sure. ", "I've added the task to Grove. ", "Anything else?"])
        self.addCleanup(srv.close)
        svc = self.service(srv)
        drafts: list[str] = []
        sink = svc.partial_sink("window", "w1")
        out = svc.agent.handle("tell me something nice", on_text=lambda s: (sink(s), drafts.append(s)))
        partials = [e for e in svc.events.since(0) if e["type"] == "partial"]
        self.assertEqual(len(partials), 1, "only the newest draft is kept")
        self.assertNotIn("added the task", partials[0]["text"].lower(), "drafts pass the false-claim filter too")
        self.assertNotIn("added the task", out["reply"].lower())
        self.assertGreaterEqual(srv.streamed, 1)
        self.assertFalse(any(r.get("stream") for r in srv.requests if r.get("response_format")), "routing never streams")

    def test_no_listener_means_no_stream(self) -> None:
        srv = StreamingLM(["x"], route='{"tool":"chat"}')
        srv.content = "Plain answer."
        self.addCleanup(srv.close)
        svc = self.service(srv)
        svc.agent.handle("tell me something nice")
        self.assertEqual(srv.streamed, 0, "the tray and CLI get normal replies")


if __name__ == "__main__":
    unittest.main()
