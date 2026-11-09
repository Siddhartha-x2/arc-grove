"""Everyday local tools: exact answers ARC computes itself (never guessed by the model), and media keys.

answer(text, now, tz) handles, deterministically:
  arithmetic      "what's 15% of 2400", "(12.5 + 7) * 3", "2^10"           (safe AST evaluation, bounded)
  conversions     "5 km in miles", "70 kg to lb", "30 c to f", "6 feet in cm", "2 liters in gallons"
  world time      "what time is it in London / Tokyo / New York"          (IANA zones, no internet)
  dates           "how many days until 2026-12-25", "days until Dec 25", "what day is 2026-12-31"
  battery         "how's my battery"                                       (Windows GetSystemPowerStatus)
It returns None when it can't answer exactly, so ARC says so instead of making a number up.

Media keys (play/pause, next, previous, volume up/down, mute) are sent with Windows' standard media virtual keys:
no app access, no account. They are proposals like every other action.
"""

from __future__ import annotations

import ast
import ctypes
import math
import operator
import re
import sys
from datetime import date, datetime
from typing import Callable

from .timeutil import valid_zone, zone

# ---- arithmetic -----------------------------------------------------------------------------------------------
_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
        ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod, ast.Pow: operator.pow}
_UNARY = {ast.UAdd: operator.pos, ast.USub: operator.neg}


def _eval(node: ast.AST) -> float:
    if isinstance(node, ast.Expression):
        return _eval(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
        a, b = _eval(node.left), _eval(node.right)
        if isinstance(node.op, ast.Pow) and (abs(b) > 64 or abs(a) > 1e6):
            raise ValueError("too large")
        return _OPS[type(node.op)](a, b)
    if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY:
        return _UNARY[type(node.op)](_eval(node.operand))
    raise ValueError("not arithmetic")


def calc(expr: str) -> float | None:
    e = expr.lower().replace("^", "**").replace("×", "*").replace("÷", "/").replace(",", "")
    e = re.sub(r"\btimes\b|\bx\b", "*", e)
    e = re.sub(r"\bdivided by\b|\bover\b", "/", e)
    e = re.sub(r"\bplus\b", "+", e)
    e = re.sub(r"\bminus\b", "-", e)
    e = re.sub(r"(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)", r"(\1/100*\2)", e)
    e = e.strip(" ?=.")
    if not e or len(e) > 120 or not re.fullmatch(r"[\d\s.+\-*/%()]+", e) or not re.search(r"\d", e):
        return None
    try:
        v = _eval(ast.parse(e, mode="eval"))
    except (ValueError, SyntaxError, ZeroDivisionError, OverflowError, TypeError):
        return None
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    return v


def fmt(v: float) -> str:
    if isinstance(v, int) or float(v).is_integer():
        return f"{int(v):,}"
    return f"{v:,.4f}".rstrip("0").rstrip(".")


# ---- unit conversions -----------------------------------------------------------------------------------------
_UNITS: dict[str, tuple[str, float]] = {
    "km": ("length", 1000), "kilometer": ("length", 1000), "kilometre": ("length", 1000), "m": ("length", 1), "meter": ("length", 1), "metre": ("length", 1),
    "cm": ("length", 0.01), "mm": ("length", 0.001), "mile": ("length", 1609.344), "mi": ("length", 1609.344), "foot": ("length", 0.3048),
    "feet": ("length", 0.3048), "ft": ("length", 0.3048), "inch": ("length", 0.0254), "in": ("length", 0.0254), "yard": ("length", 0.9144),
    "kg": ("mass", 1), "kilogram": ("mass", 1), "g": ("mass", 0.001), "gram": ("mass", 0.001), "lb": ("mass", 0.45359237), "pound": ("mass", 0.45359237),
    "lbs": ("mass", 0.45359237), "oz": ("mass", 0.028349523125), "ounce": ("mass", 0.028349523125),
    "l": ("volume", 1), "liter": ("volume", 1), "litre": ("volume", 1), "ml": ("volume", 0.001), "gallon": ("volume", 3.785411784), "gal": ("volume", 3.785411784),
    "kmh": ("speed", 1 / 3.6), "kph": ("speed", 1 / 3.6), "mph": ("speed", 0.44704),
    "gb": ("data", 1e9), "mb": ("data", 1e6), "tb": ("data", 1e12), "kb": ("data", 1e3),
}
_TEMP = {"c": "C", "celsius": "C", "f": "F", "fahrenheit": "F", "k": "K", "kelvin": "K"}


def _unit(u: str) -> str:
    u = u.lower().rstrip(".")
    if u in _UNITS or u in _TEMP:
        return u
    if u.endswith("es") and u[:-2] in _UNITS:
        return u[:-2]
    if u.endswith("s") and u[:-1] in _UNITS:
        return u[:-1]
    return u


def convert(text: str) -> str | None:
    m = re.search(r"(-?\d+(?:\.\d+)?)\s*°?\s*([a-zA-Z]+)\s+(?:in|to|into|as)\s+°?([a-zA-Z]+)", text)
    if not m:
        return None
    n, a, b = float(m[1]), _unit(m[2]), _unit(m[3])
    if a in _TEMP and b in _TEMP:
        c = {"C": n, "F": (n - 32) * 5 / 9, "K": n - 273.15}[_TEMP[a]]
        out = {"C": c, "F": c * 9 / 5 + 32, "K": c + 273.15}[_TEMP[b]]
        return f"{fmt(n)} °{_TEMP[a]} is {fmt(round(out, 2))} °{_TEMP[b]}."
    if a in _UNITS and b in _UNITS and _UNITS[a][0] == _UNITS[b][0]:
        out = n * _UNITS[a][1] / _UNITS[b][1]
        return f"{fmt(n)} {m[2]} is {fmt(round(out, 4))} {m[3]}."
    return None


# ---- world time and dates ---------------------------------------------------------------------------------------
CITIES = {
    "london": "Europe/London", "uk": "Europe/London", "paris": "Europe/Paris", "berlin": "Europe/Berlin", "amsterdam": "Europe/Amsterdam",
    "new york": "America/New_York", "nyc": "America/New_York", "boston": "America/New_York", "chicago": "America/Chicago",
    "san francisco": "America/Los_Angeles", "los angeles": "America/Los_Angeles", "seattle": "America/Los_Angeles", "toronto": "America/Toronto",
    "tokyo": "Asia/Tokyo", "japan": "Asia/Tokyo", "singapore": "Asia/Singapore", "dubai": "Asia/Dubai", "hong kong": "Asia/Hong_Kong",
    "beijing": "Asia/Shanghai", "shanghai": "Asia/Shanghai", "sydney": "Australia/Sydney", "india": "Asia/Kolkata", "delhi": "Asia/Kolkata",
    "mumbai": "Asia/Kolkata", "bangalore": "Asia/Kolkata", "bengaluru": "Asia/Kolkata", "hyderabad": "Asia/Kolkata", "kolkata": "Asia/Kolkata",
    "utc": "UTC", "gmt": "UTC", "seoul": "Asia/Seoul", "berlin time": "Europe/Berlin",
}
_MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}


def world_time(text: str, now: float) -> str | None:
    t = text.lower()
    if not re.search(r"\btime\b", t):
        return None
    for city in sorted(CITIES, key=len, reverse=True):
        if re.search(rf"\b{re.escape(city)}\b", t):
            tz = CITIES[city]
            d = datetime.fromtimestamp(now, zone(tz))
            return f"It's {d.strftime('%H:%M')} on {d.strftime('%A %d %B')} in {city.title() if len(city) > 3 else city.upper()} ({tz})."
    return None


_LOCAL_TIME = re.compile(r"(what('?s| is) the )?time( is it)?( now| right now| here)?|what time is it( now| right now| here)?|"
                         r"(tell me )?the time( please)?|current time", re.I)


def local_time(text: str, now: float, tz: str) -> str | None:
    """The time here, for "what time is it?" (not "what time is my exam", which isn't a clock question)."""
    t = re.sub(r"^(hey\s+|ok\s+)?arc[,!.:]?\s+|^please\s+", "", text.strip(), flags=re.I).strip(" ?!.,").replace("’", "'")
    if not _LOCAL_TIME.fullmatch(t):
        return None
    d = datetime.fromtimestamp(now, zone(tz))
    return f"It's {d.strftime('%H:%M')} on {d.strftime('%A %d %B')}."


def _parse_day(s: str, today: date) -> date | None:
    s = s.strip().lower().rstrip("?.")
    if m := re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", s):
        try:
            return date(int(m[1]), int(m[2]), int(m[3]))
        except ValueError:
            return None
    m = re.fullmatch(r"([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?", s) or None
    m2 = re.fullmatch(r"(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*(?:,?\s*(\d{4}))?", s)
    if m and m[1] in _MONTHS:
        mon, day, year = _MONTHS[m[1]], int(m[2]), m[3]
    elif m2 and m2[2] in _MONTHS:
        mon, day, year = _MONTHS[m2[2]], int(m2[1]), m2[3]
    else:
        return None
    try:
        d = date(int(year) if year else today.year, mon, day)
    except ValueError:
        return None
    if not year and d < today:
        d = date(today.year + 1, mon, day)
    return d


def dates(text: str, now: float, tz: str) -> str | None:
    t = text.lower()
    today = datetime.fromtimestamp(now, zone(tz)).date()
    if m := re.search(r"(?:days?|how long)\s+(?:until|till|to|before)\s+(.+)$", t):
        d = _parse_day(m[1], today)
        if d:
            n = (d - today).days
            return (f"{n} day{'s' if n != 1 else ''} until {d.strftime('%A %d %B %Y')}." if n >= 0
                    else f"{d.strftime('%d %B %Y')} was {-n} day{'s' if n != -1 else ''} ago.")
    if m := re.search(r"what day (?:is|was|will be)\s+(.+)$", t):
        d = _parse_day(m[1], today)
        if d:
            return f"{d.strftime('%d %B %Y')} is a {d.strftime('%A')}."
    if re.search(r"\b(what'?s|what is) (the )?date\b|\bwhat day is (it|today)\b", t):
        return f"Today is {today.strftime('%A %d %B %Y')}."
    return None


# ---- battery ----------------------------------------------------------------------------------------------------
class _PowerStatus(ctypes.Structure):
    _fields_ = [("ACLineStatus", ctypes.c_ubyte), ("BatteryFlag", ctypes.c_ubyte), ("BatteryLifePercent", ctypes.c_ubyte),
                ("SystemStatusFlag", ctypes.c_ubyte), ("BatteryLifeTime", ctypes.c_ulong), ("BatteryFullLifeTime", ctypes.c_ulong)]


def battery() -> str | None:
    if sys.platform != "win32":
        return None
    st = _PowerStatus()
    if not ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(st)):  # type: ignore[attr-defined]
        return None
    if st.BatteryFlag == 128 or st.BatteryLifePercent == 255:
        return "This PC reports no battery."
    plug = {0: "on battery", 1: "plugged in"}.get(st.ACLineStatus, "")
    left = f", about {st.BatteryLifeTime // 3600} h {st.BatteryLifeTime % 3600 // 60} min left" if st.ACLineStatus == 0 and st.BatteryLifeTime not in (0xFFFFFFFF, 0) else ""
    return f"Battery at {st.BatteryLifePercent}%, {plug}{left}."


def answer(text: str, now: float, tz: str, power: Callable[[], str | None] = battery) -> str | None:
    """An exact answer, or None. Order: battery, world time, dates, conversion, arithmetic."""
    t = text.strip()
    if re.search(r"\bbattery\b|\bcharge left\b", t, re.I):
        return power()
    here = tz if valid_zone(tz) else "UTC"
    for fn in (lambda: world_time(t, now), lambda: local_time(t, now, here), lambda: dates(t, now, here), lambda: convert(t)):
        out = fn()
        if out:
            return out
    expr = re.sub(r"^(what'?s|what is|calculate|compute|how much is|tell me)\s+", "", t, flags=re.I)
    v = calc(expr)
    return f"{expr.strip(' ?')} = {fmt(v)}." if v is not None else None


# ---- media keys ---------------------------------------------------------------------------------------------------
MEDIA = {
    "play_pause": (0xB3, "play/pause"), "next": (0xB0, "next track"), "previous": (0xB1, "previous track"),
    "volume_up": (0xAF, "volume up"), "volume_down": (0xAE, "volume down"), "mute": (0xAD, "mute/unmute"),
}


def media_key(action: str, presses: int = 1) -> None:
    """Send a standard Windows media key (any player that listens to media keys reacts)."""
    if sys.platform != "win32":
        raise OSError("Media keys need Windows.")
    vk = MEDIA[action][0]
    user32 = ctypes.windll.user32  # type: ignore[attr-defined]
    for _ in range(max(1, min(10, presses))):
        user32.keybd_event(vk, 0, 0x1, 0)       # KEYEVENTF_EXTENDEDKEY
        user32.keybd_event(vk, 0, 0x1 | 0x2, 0)  # | KEYEVENTF_KEYUP
