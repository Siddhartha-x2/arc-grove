"""One ARC tray per data folder: a second `python -m arc_agent.assistant` exits quietly instead of adding a second
icon, and the tray can start again once the first one is gone (the OS frees the lock, even after a crash)."""

from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from arc_agent.assistant import __main__ as tray_main
from arc_agent.instance import InstanceLock


@unittest.skipUnless(sys.platform == "win32", "the tray is Windows-only")
class TrayLockTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)

    def test_second_tray_exits_without_starting(self) -> None:
        first = InstanceLock(self.data, tray_main.TRAY_LOCK)
        first.acquire()
        self.addCleanup(first.release)
        with mock.patch("arc_agent.assistant.app.Assistant") as assistant:
            self.assertEqual(tray_main.main(["--data-dir", str(self.data)]), 0)
        assistant.assert_not_called()

    def test_starts_once_the_first_is_gone_and_releases_after(self) -> None:
        first = InstanceLock(self.data, tray_main.TRAY_LOCK)
        first.acquire()
        first.release()
        with mock.patch("arc_agent.assistant.app.Assistant") as assistant:
            self.assertEqual(tray_main.main(["--data-dir", str(self.data)]), 0)
        assistant.return_value.run.assert_called_once()
        again = InstanceLock(self.data, tray_main.TRAY_LOCK)
        again.acquire()  # released when the tray finished
        again.release()

    def test_tray_lock_does_not_block_the_service_lock(self) -> None:
        tray = InstanceLock(self.data, tray_main.TRAY_LOCK)
        tray.acquire()
        self.addCleanup(tray.release)
        service = InstanceLock(self.data)
        service.acquire()  # the tray starts the service while holding its own lock
        service.release()

    def test_lock_held_by_a_killed_process_is_freed(self) -> None:
        code = ("import sys, time; from pathlib import Path; from arc_agent.instance import InstanceLock; "
                f"lock = InstanceLock(Path(sys.argv[1]), {tray_main.TRAY_LOCK!r}); lock.acquire(); print('held', flush=True); time.sleep(60)")
        p = subprocess.Popen([sys.executable, "-c", code, str(self.data)], stdout=subprocess.PIPE, text=True, cwd=Path(__file__).parents[1])
        try:
            self.assertEqual(p.stdout.readline().strip(), "held")
            with mock.patch("arc_agent.assistant.app.Assistant") as assistant:
                tray_main.main(["--data-dir", str(self.data)])
            assistant.assert_not_called()
        finally:
            p.kill()
            p.wait()
            p.stdout.close()
        with mock.patch("arc_agent.assistant.app.Assistant") as assistant:
            tray_main.main(["--data-dir", str(self.data)])
        assistant.return_value.run.assert_called_once()


if __name__ == "__main__":
    unittest.main()
