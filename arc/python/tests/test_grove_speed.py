"""Opening ARC must not wait on a Grove that isn't running: refused connections aren't retried, and reads (and
status) fail fast for a while afterwards. Writes always try the network."""

from __future__ import annotations

import json
import socket
import time
import unittest
import urllib.error

from arc_agent.connectors import ConnectorError
from arc_agent.connectors.grove import GroveConnector

from .fakes import free_port

TOKEN = "gv1.dGVzdA.0123456789abcdef.synthetic-secret"


class Opener:
    def __init__(self) -> None:
        self.calls = 0
        self.mode = "refused"

    def __call__(self, req, timeout=None):
        self.calls += 1
        if self.mode == "refused":
            raise urllib.error.URLError(ConnectionRefusedError(10061, "refused"))
        if self.mode == "timeout":
            raise urllib.error.URLError(socket.timeout("timed out"))
        body = json.dumps({"revision": 1, "timeZone": "Asia/Kolkata", "tasks": []}).encode()

        class R:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self, n=-1):
                return body

        return R()


class GroveSpeedTests(unittest.TestCase):
    def setUp(self) -> None:
        self.op = Opener()
        self.g = GroveConnector("http://localhost:3000", TOKEN, opener=self.op)

    def test_refused_is_not_retried_and_reads_fail_fast(self) -> None:
        with self.assertRaises(ConnectorError):
            self.g.list_tasks()
        self.assertEqual(self.op.calls, 1, "nothing is listening: no retry")
        t = time.perf_counter()
        for _ in range(5):
            with self.assertRaises(ConnectorError):
                self.g.list_tasks()
        self.assertEqual(self.op.calls, 1, "reads fail fast without touching the network")
        self.assertLess(time.perf_counter() - t, 0.05)
        self.g._down_until = 0.0  # 30 seconds later
        self.op.mode = "ok"
        self.assertEqual(list(self.g.list_tasks().tasks), [])
        self.assertEqual(self.g._down_until, 0.0)

    def test_timeouts_are_still_retried(self) -> None:
        self.op.mode = "timeout"
        self.g.READ_RETRY_DELAY = 0
        with self.assertRaises(ConnectorError):
            self.g.list_tasks()
        self.assertEqual(self.op.calls, 2, "a slow network gets one more try")
        self.assertEqual(self.g._down_until, 0.0)

    def test_status_is_live_and_fast_when_grove_is_down(self) -> None:
        self.assertEqual(self.g.status()["state"], "unavailable")
        n = self.op.calls
        t = time.perf_counter()
        self.assertEqual(self.g.status()["state"], "unavailable")
        self.assertEqual(self.op.calls, n, "while failing fast, status doesn't wait on the network")
        self.assertLess(time.perf_counter() - t, 0.05)
        self.g._down_until = 0.0
        self.op.mode = "ok"
        self.assertEqual(self.g.status()["state"], "connected", "and shows the change as soon as Grove is back")

    def test_real_refused_port_is_fast_after_the_first_try(self) -> None:
        g = GroveConnector(f"http://127.0.0.1:{free_port()}", TOKEN, timeout=5)
        with self.assertRaises(ConnectorError):
            g.list_tasks()
        t = time.perf_counter()
        with self.assertRaises(ConnectorError):
            g.schedule("2026-11-08")
        self.assertLess(time.perf_counter() - t, 0.05)


if __name__ == "__main__":
    unittest.main()
