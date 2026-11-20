"""Daily jobs with run receipts and a local notification list (ported from
arc/core/scheduler.mjs). A run is claimed before it starts so restarts never
repeat it, a crash leaves it "uncertain" and is not retried, missed days are
not replayed, and a failure is recorded rather than retried in a burst. A
job's time can come from settings, so it can be changed or switched off
(None) while ARC runs. Text a job returns becomes a notification clients can
fetch; scheduled jobs never leave proposals waiting."""

from __future__ import annotations

import json
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Union

from .timeutil import zone, zoned

__all__ = ["Job", "Scheduler", "zone"]

Minute = Union[int, None, Callable[[], Union[int, None]]]


@dataclass
class Job:
    name: str
    minute_of_day: Minute
    run: Callable[[], object]

    def when(self) -> int | None:
        m = self.minute_of_day() if callable(self.minute_of_day) else self.minute_of_day
        if m is not None and not 0 <= m <= 1440:
            raise ValueError("minute_of_day must be 0-1440 or None.")
        return m


class Scheduler:
    def __init__(self, data_dir: Path, time_zone: str | Callable[[], str], now: Callable[[], float] = time.time) -> None:
        self.file = data_dir / "schedule.json"
        self.notes_file = data_dir / "notifications.json"
        self._zone = time_zone
        zone(self.time_zone)  # validate early
        self.now = now
        self.jobs: dict[str, Job] = {}
        # Periodic checks (proactive reminders and watchers): name -> (fn returning texts, every seconds).
        self.periodic: dict[str, tuple[Callable[[], list[str]], float]] = {}
        self._last_periodic: dict[str, float] = {}
        self.on_notify: Callable[[dict], None] | None = None  # e.g. publish to ARC's live event feed
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        receipts = self._read(self.file, {})
        for r in receipts.values():
            if r.get("status") == "claimed":
                r["status"] = "uncertain"
        self._write(self.file, receipts)

    @property
    def time_zone(self) -> str:
        return self._zone() if callable(self._zone) else self._zone

    @staticmethod
    def _read(path: Path, fallback):
        try:
            return json.loads(path.read_text("utf-8"))
        except (OSError, ValueError):
            return fallback

    @staticmethod
    def _write(path: Path, data) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2), "utf-8")
        tmp.replace(path)

    def _stamp(self) -> str:
        return datetime.fromtimestamp(self.now(), timezone.utc).isoformat()

    def register(self, job: Job) -> None:
        job.when()
        self.jobs[job.name] = job

    def add_periodic(self, name: str, fn: Callable[[], list[str]], every: float) -> None:
        self.periodic[name] = (fn, max(5.0, every))

    def notify(self, kind: str, text: str) -> dict:
        note = {"id": str(uuid.uuid4()), "at": self._stamp(), "kind": kind, "text": text[:4000]}
        notes = self._read(self.notes_file, [])
        notes.append(note)
        self._write(self.notes_file, notes[-50:])
        if self.on_notify:
            try:
                self.on_notify(note)
            except Exception:
                pass
        return note

    def receipt(self, name: str) -> dict | None:
        return self._read(self.file, {}).get(name)

    def notifications(self, after: str | None = None) -> list[dict]:
        notes = self._read(self.notes_file, [])
        i = next((k for k, n in enumerate(notes) if n["id"] == after), -1) if after else -1
        return notes[i + 1 :]

    def tick(self) -> dict[str, str]:
        if not self._lock.acquire(blocking=False):
            return {}  # a run is already in progress
        try:
            day, minute = zoned(self.now(), self.time_zone)
            results: dict[str, str] = {}
            for job in list(self.jobs.values()):
                at = job.when()
                receipts = self._read(self.file, {})
                if at is None or minute < at or receipts.get(job.name, {}).get("date") == day:
                    continue  # off, not yet, or already handled today whatever happened
                receipts[job.name] = {"date": day, "status": "claimed", "at": self._stamp()}
                self._write(self.file, receipts)
                try:
                    out = job.run()
                    status = "done"
                    if isinstance(out, str) and out:
                        self.notify(job.name, out)
                except Exception:
                    status = "failed"
                receipts = self._read(self.file, {})
                receipts[job.name] = {"date": day, "status": status, "at": self._stamp()}
                self._write(self.file, receipts)
                results[job.name] = status
            mono = time.monotonic()
            for name, (fn, every) in list(self.periodic.items()):
                if mono - self._last_periodic.get(name, -1e9) < every:
                    continue
                self._last_periodic[name] = mono
                try:
                    texts = fn() or []
                    for text in texts:
                        self.notify(name, text)
                    if texts:  # report a periodic check only when it said something
                        results[name] = "done"
                except Exception:
                    results[name] = "failed"
            return results
        finally:
            self._lock.release()

    def start(self, every: float = 30.0) -> None:
        if self._thread:
            return
        self._stop.clear()

        def loop() -> None:
            while not self._stop.wait(every):
                try:
                    self.tick()
                except Exception:
                    pass  # never let the loop die

        self._thread = threading.Thread(target=loop, name="arc-scheduler", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(5)
            self._thread = None
