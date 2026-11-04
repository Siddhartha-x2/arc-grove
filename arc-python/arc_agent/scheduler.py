"""Daily jobs with run receipts, for future proactive work. A run is claimed
before it starts so restarts never repeat it, a crash leaves it "uncertain",
and missed days are not replayed. No job is registered by default; the Node
ARC still owns the daily briefing during the migration."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone, tzinfo
from pathlib import Path
from typing import Callable
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

# Windows Python ships no time-zone database. Zones without DST can use a fixed
# offset; others need the optional `tzdata` package (pip install arc-agent[tz]).
_FIXED = {"Asia/Kolkata": timedelta(hours=5, minutes=30), "UTC": timedelta(0)}


def zone(name: str) -> tzinfo:
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError:
        if name in _FIXED:
            return timezone(_FIXED[name], name)
        raise ValueError(f"Time zone {name} needs the tzdata package on this PC.") from None


@dataclass
class Job:
    name: str
    minute_of_day: int
    run: Callable[[], object]


class Scheduler:
    def __init__(self, data_dir: Path, time_zone: str, now: Callable[[], float] = time.time) -> None:
        self.file = data_dir / "schedule.json"
        self.zone = zone(time_zone)
        self.now = now
        self.jobs: dict[str, Job] = {}
        receipts = self._read()
        for name, r in receipts.items():
            if r.get("status") == "claimed":
                r["status"] = "uncertain"
        self._write(receipts)

    def _read(self) -> dict[str, dict]:
        try:
            return json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            return {}

    def _write(self, data: dict) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2), "utf-8")
        tmp.replace(self.file)

    def register(self, job: Job) -> None:
        if not 0 <= job.minute_of_day < 1440:
            raise ValueError("minute_of_day must be 0-1439.")
        self.jobs[job.name] = job

    def tick(self) -> dict[str, str]:
        local = datetime.fromtimestamp(self.now(), self.zone)
        date, minute = local.date().isoformat(), local.hour * 60 + local.minute
        results: dict[str, str] = {}
        for job in self.jobs.values():
            receipts = self._read()
            if minute < job.minute_of_day or receipts.get(job.name, {}).get("date") == date:
                continue
            receipts[job.name] = {"date": date, "status": "claimed"}
            self._write(receipts)
            try:
                job.run()
                status = "done"
            except Exception:
                status = "failed"
            receipts = self._read()
            receipts[job.name] = {"date": date, "status": status}
            self._write(receipts)
            results[job.name] = status
        return results
