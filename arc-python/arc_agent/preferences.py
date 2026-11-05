"""ARC's own day preferences (ported from arc/core/settings.mjs), not Grove's:
the time zone used when no connector supplies one, the waking window for the
free-time search, a default focus length and the daily briefing time (off by
default). Stored in preferences.json in ARC's data folder."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, replace
from pathlib import Path
from typing import Any

from .timeutil import valid_zone


@dataclass(frozen=True)
class Preferences:
    time_zone: str = "Asia/Kolkata"
    day_start: int = 7 * 60
    day_end: int = 22 * 60
    focus_minutes: int = 45
    briefing_time: int | None = None  # minutes from midnight, or None (off)
    wrapup_time: int | None = None  # evening wrap-up notification, minutes from midnight, or None (off)
    display_name: str = ""  # how ARC greets you; empty = no name
    screen_reading: bool = False  # look at the screen when asked; off until the owner turns it on

    def validate(self) -> "Preferences":
        minute = lambda v: isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 1440  # noqa: E731
        ok = (
            isinstance(self.time_zone, str) and valid_zone(self.time_zone)
            and minute(self.day_start) and minute(self.day_end) and self.day_end > self.day_start
            and isinstance(self.focus_minutes, int) and not isinstance(self.focus_minutes, bool) and 15 <= self.focus_minutes <= 120
            and (self.briefing_time is None or minute(self.briefing_time))
            and (self.wrapup_time is None or minute(self.wrapup_time))
            and isinstance(self.display_name, str) and len(self.display_name) <= 40
            and all(c.isprintable() for c in self.display_name)
            and isinstance(self.screen_reading, bool)
        )
        if not ok:
            raise ValueError("Those settings are not valid.")
        return self


class PreferenceStore:
    def __init__(self, data_dir: Path) -> None:
        self.file = data_dir / "preferences.json"

    def get(self) -> Preferences:
        try:
            raw = json.loads(self.file.read_text("utf-8"))
            return replace(Preferences(), **raw).validate()
        except (OSError, ValueError, TypeError):
            return Preferences()

    def set(self, changes: dict[str, Any]) -> Preferences:
        if not isinstance(changes, dict) or set(changes) - set(Preferences.__dataclass_fields__):
            raise ValueError("Those settings are not valid.")
        try:
            nxt = replace(self.get(), **changes).validate()
        except TypeError:
            raise ValueError("Those settings are not valid.") from None
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(asdict(nxt), indent=2), "utf-8")
        tmp.replace(self.file)
        return nxt
