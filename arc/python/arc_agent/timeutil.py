"""Time-zone helpers ARC owns (ported from arc/core/time.mjs): wall-clock
minutes in an IANA zone, DST-safe day windows and event clipping, and
free-window search. All instants are POSIX seconds; minutes are of the day.

Windows Python ships no zone database. Zones without DST work through a fixed
offset; others need the optional `tzdata` package (pip install arc-agent[tz])."""

from __future__ import annotations

import math
from datetime import date as Date, datetime, time, timedelta, timezone, tzinfo
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

_FIXED = {"Asia/Kolkata": timedelta(hours=5, minutes=30), "UTC": timedelta(0), "Etc/UTC": timedelta(0)}


def zone(name: str) -> tzinfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        if name in _FIXED:
            return timezone(_FIXED[name], name)
        raise ValueError(f"Time zone {name} needs the tzdata package on this PC.") from None


def valid_zone(name: str) -> bool:
    try:
        zone(name)
        return True
    except ValueError:
        return False


def zoned(ts: float, tz: str) -> tuple[str, int]:
    """(YYYY-MM-DD, minute of day) of an instant in a zone."""
    d = datetime.fromtimestamp(ts, zone(tz))
    return d.date().isoformat(), d.hour * 60 + d.minute


def next_date(d: str, n: int = 1) -> str:
    return (Date.fromisoformat(d) + timedelta(days=n)).isoformat()


def zone_instant(d: str, minute: int, tz: str) -> float:
    """Instant of a local wall-clock minute. A time skipped by DST moves forward
    by the gap (PEP 495 fold=0 uses the offset in force before the change)."""
    base = datetime.combine(Date.fromisoformat(d), time(0), zone(tz))
    local = (base.replace(tzinfo=None) + timedelta(minutes=minute)).replace(tzinfo=zone(tz))
    return local.timestamp()


def day_window(d: str, tz: str) -> tuple[float, float]:
    return zone_instant(d, 0, tz), zone_instant(next_date(d), 0, tz)


def _parse_instant(s: str) -> float:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def event_bounds(e: dict, tz: str) -> tuple[float, float]:
    """Event: {start, end, all_day}; RFC 3339 instants or all-day dates (end exclusive)."""
    if e.get("all_day"):
        return zone_instant(e["start"], 0, tz), zone_instant(e["end"], 0, tz)
    return _parse_instant(e["start"]), _parse_instant(e["end"])


def event_minutes(e: dict, d: str, tz: str) -> tuple[int, int] | None:
    w0, w1 = day_window(d, tz)
    s, t = event_bounds(e, tz)
    if t <= w0 or s >= w1:
        return None
    start = 0 if s <= w0 else zoned(s, tz)[1]
    end = 1440 if t >= w1 else zoned(t, tz)[1]
    if end <= start:
        end = start + math.ceil((min(t, w1) - max(s, w0)) / 60)
    return start, min(1440, end)


def free_windows(start: int, end: int, busy: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Free windows inside [start, end) after removing busy intervals."""
    segments = [(start, end)] if start < end else []
    for s, e in busy:
        nxt: list[tuple[int, int]] = []
        for x, y in segments:
            if e <= x or s >= y:
                nxt.append((x, y))
                continue
            if x < s:
                nxt.append((x, s))
            if e < y:
                nxt.append((e, y))
        segments = nxt
    return segments


def clock(m: int) -> str:
    return f"{m // 60:02d}:{m % 60:02d}"


def zone_label(tz: str) -> str:
    return "IST" if tz == "Asia/Kolkata" else tz
