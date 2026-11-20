"""Weather and news for the briefing (opt-in, read-only, no keys).

- **Weather:** Open-Meteo (api.open-meteo.com), for one place the owner sets by name. Setting it looks the name up
  once with Open-Meteo's geocoder; after that only the coordinates are sent.
- **News:** headlines from RSS or Atom feeds the owner adds (https only, at most 6).

Rules: only GET; redirects refused and responses size-capped (the shared transport); no credentials in URLs; no
local, private or link-local hosts (so a feed can't point ARC at this PC or the home network); XML with a DOCTYPE or
entities is refused before parsing; only headline titles are kept, cleaned and length-capped. Headlines are
untrusted text: ARC shows them, never acts on them. Results are cached for 30 minutes.
"""

from __future__ import annotations

import html
import ipaddress
import socket
import json
import re
import threading
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Callable
from urllib.parse import quote, urlsplit

from . import Capability, ConnectorError
from .http import Transport, default_transport

GEO = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST = "https://api.open-meteo.com/v1/forecast"
MAX_FEEDS = 6
CACHE_S = 1800
UA = {"User-Agent": "ARC-local-agent", "Accept": "application/json, application/rss+xml, application/atom+xml, application/xml, text/xml"}
# WMO weather codes, as words.
WMO = {0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "fog", 51: "light drizzle", 53: "drizzle",
       55: "heavy drizzle", 56: "freezing drizzle", 57: "freezing drizzle", 61: "light rain", 63: "rain", 65: "heavy rain",
       66: "freezing rain", 67: "freezing rain", 71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains",
       80: "light showers", 81: "showers", 82: "heavy showers", 85: "snow showers", 86: "snow showers", 95: "thunderstorms",
       96: "thunderstorms with hail", 99: "thunderstorms with hail"}
_PLACE = re.compile(r"^[^\W\d_][\w .,'()-]{1,79}$", re.U)
_BLOCKED_HOSTS = {"localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback"}


def safe_feed_url(url: str) -> str:
    """The feed URL if it is a plain public https URL; raises ConnectorError otherwise."""
    u = (url or "").strip()
    if len(u) > 400 or any(c.isspace() for c in u):
        raise ConnectorError("invalid", "Give a feed URL under 400 characters, without spaces.")
    p = urlsplit(u)
    if p.scheme != "https" or not p.hostname:
        raise ConnectorError("invalid", "Feeds must be https:// links.")
    if p.username or p.password:
        raise ConnectorError("invalid", "Feed links can't contain a user name or password.")
    host = p.hostname.lower().rstrip(".")
    if host in _BLOCKED_HOSTS or host.endswith((".local", ".localhost", ".internal", ".lan", ".home", ".arpa")) or "." not in host:
        raise ConnectorError("invalid", "Feeds must be on the public internet, not this PC or your network.")
    try:
        ip = ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        ip = None
    if ip is not None and not ip.is_global:
        raise ConnectorError("invalid", "Feeds must be on the public internet, not this PC or your network.")
    if p.port not in (None, 443):
        raise ConnectorError("invalid", "Feeds must use the normal https port.")
    return u


def _clean(text: str, n: int = 140) -> str:
    t = html.unescape(re.sub(r"<[^>]*>", " ", text or ""))
    t = "".join(ch for ch in t if ch.isprintable())
    t = re.sub(r"\s+", " ", t).strip()
    return (t[: n - 1].rstrip() + "…") if len(t) > n else t


def parse_feed(body: bytes, limit: int = 3) -> tuple[str, list[str]]:
    """(feed title, headline titles) from RSS or Atom. Refuses DOCTYPE/entities (no entity expansion attacks)."""
    head = body[:4096].lower()
    if b"<!doctype" in body.lower() or b"<!entity" in head or b"<!entity" in body.lower():
        raise ConnectorError("invalid", "That feed uses XML features ARC doesn't accept.")
    try:
        root = ET.fromstring(body)
    except ET.ParseError:
        raise ConnectorError("invalid", "That link isn't an RSS or Atom feed.") from None

    def local(tag: str) -> str:
        return tag.rsplit("}", 1)[-1].lower()

    title = ""
    items: list[str] = []
    for el in root.iter():
        name = local(el.tag)
        if name in ("item", "entry"):
            t = next((c for c in el if local(c.tag) == "title"), None)
            if t is not None:
                text = _clean("".join(t.itertext()))
                if text and text not in items:
                    items.append(text)
            if len(items) >= limit:
                break
        elif name == "title" and not title:
            title = _clean("".join(el.itertext()), 60)
    if not items and local(root.tag) not in ("rss", "feed", "rdf"):
        raise ConnectorError("invalid", "That link isn't an RSS or Atom feed.")
    return title, items


class FeedsConnector:
    name = "feeds"
    capabilities = (Capability("weather.today", "Open-Meteo, one place you set", "read"), Capability("news.headlines", "feeds you add", "read"))

    def __init__(self, data_dir: Path, transport: Transport = default_transport, now: Callable[[], float] = time.time) -> None:
        self.file = data_dir / "feeds.json"
        self._http, self.now = transport, now
        self._cache: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    # ---- settings ---------------------------------------------------------------------------------
    def _read(self) -> dict[str, Any]:
        try:
            d = json.loads(self.file.read_text("utf-8"))
            return d if isinstance(d, dict) else {}
        except (OSError, ValueError):
            return {}

    def _write(self, d: dict[str, Any]) -> None:
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, indent=2), "utf-8")
        tmp.replace(self.file)
        with self._lock:
            self._cache.clear()

    def place(self) -> dict[str, Any] | None:
        w = self._read().get("weather")
        if isinstance(w, dict) and isinstance(w.get("name"), str) and all(isinstance(w.get(k), (int, float)) for k in ("lat", "lon")):
            if -90 <= w["lat"] <= 90 and -180 <= w["lon"] <= 180:
                return {"name": w["name"][:80], "lat": float(w["lat"]), "lon": float(w["lon"])}
        return None

    def feeds(self) -> list[str]:
        out = []
        for u in self._read().get("news", []) if isinstance(self._read().get("news"), list) else []:
            try:
                out.append(safe_feed_url(u))
            except ConnectorError:
                continue
        return out[:MAX_FEEDS]

    def status(self) -> dict[str, Any]:
        p, f = self.place(), self.feeds()
        if not p and not f:
            return {"state": "not-connected", "message": "No weather place or news feeds set."}
        return {"state": "connected", "weather": p["name"] if p else None, "feeds": len(f)}

    def _get_json(self, url: str) -> Any:
        status, _, body = self._http("GET", url, UA, None, 10)
        if status != 200:
            raise ConnectorError("unavailable", "The weather service is unavailable right now.")
        try:
            return json.loads(body)
        except ValueError:
            raise ConnectorError("unavailable", "The weather service sent an unexpected reply.") from None

    def set_place(self, name: str) -> dict[str, Any]:
        n = (name or "").strip()
        if not _PLACE.match(n):
            raise ConnectorError("invalid", "Give a town or city name, like “Hyderabad”.")
        data = self._get_json(f"{GEO}?name={quote(n.split(',')[0].strip())}&count=5&language=en&format=json")
        results = data.get("results") if isinstance(data, dict) else None
        if not isinstance(results, list) or not results:
            raise ConnectorError("not-found", f"Open-Meteo doesn't know a place called “{n}”.")
        want = [x.strip().lower() for x in n.split(",")[1:]]
        pick = next((r for r in results if isinstance(r, dict) and all(any(w in str(r.get(k, "")).lower() for k in ("admin1", "country", "country_code")) for w in want)), results[0])
        try:
            lat, lon = float(pick["latitude"]), float(pick["longitude"])
        except (KeyError, TypeError, ValueError):
            raise ConnectorError("unavailable", "The weather service sent an unexpected reply.") from None
        label = ", ".join(_clean(str(pick.get(k, "")), 40) for k in ("name", "admin1", "country") if pick.get(k))
        d = self._read()
        d["weather"] = {"name": label, "lat": round(lat, 3), "lon": round(lon, 3)}
        self._write(d)
        return {"weather": label}

    def clear_place(self) -> dict[str, Any]:
        d = self._read()
        d.pop("weather", None)
        self._write(d)
        return {"weather": None}

    def add_feed(self, url: str) -> dict[str, Any]:
        u = safe_feed_url(url)
        d = self._read()
        cur = [x for x in d.get("news", []) if isinstance(x, str)] if isinstance(d.get("news"), list) else []
        if u in cur:
            return {"feeds": self.feeds()}
        if len(cur) >= MAX_FEEDS:
            raise ConnectorError("invalid", f"ARC keeps at most {MAX_FEEDS} news feeds. Remove one first.")
        title, items = self._fetch_feed(u)  # check it really is a feed before saving it
        if not items:
            raise ConnectorError("invalid", "That feed has no headlines right now.")
        d["news"] = cur + [u]
        self._write(d)
        return {"feeds": self.feeds(), "added": title or u}

    def remove_feed(self, url: str) -> dict[str, Any]:
        d = self._read()
        cur = [x for x in d.get("news", []) if isinstance(x, str)] if isinstance(d.get("news"), list) else []
        d["news"] = [x for x in cur if x != (url or "").strip()]
        self._write(d)
        return {"removed": len(cur) != len(d["news"]), "feeds": self.feeds()}

    @staticmethod
    def _resolve(host: str) -> list[str]:
        try:
            return [str(a[4][0]) for a in socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)]
        except OSError:
            raise ConnectorError("unavailable", "That feed's site can't be found right now.") from None

    def check_host(self, host: str) -> None:
        """A feed's name must point at the public internet, not at this PC or the home network (DNS tricks)."""
        addrs = self._resolve(host)
        for a in addrs:
            try:
                ip = ipaddress.ip_address(a.split("%")[0])
            except ValueError:
                raise ConnectorError("invalid", "That feed's address isn't valid.") from None
            if not ip.is_global:
                raise ConnectorError("invalid", "That feed points at this PC or your network, so ARC won't read it.")

    # ---- reading ----------------------------------------------------------------------------------
    def _cached(self, key: str, fn: Callable[[], Any]) -> Any:
        with self._lock:
            hit = self._cache.get(key)
            if hit and self.now() - hit[0] < CACHE_S:
                return hit[1]
        value = fn()
        with self._lock:
            self._cache[key] = (self.now(), value)
        return value

    def weather(self) -> dict[str, Any] | None:
        """Today's weather for the owner's place, or None when no place is set."""
        p = self.place()
        if not p:
            return None

        def fetch() -> dict[str, Any]:
            d = self._get_json(f"{FORECAST}?latitude={p['lat']}&longitude={p['lon']}&current=temperature_2m,weather_code"
                               "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=auto&forecast_days=1")
            try:
                cur, day = d["current"], d["daily"]
                out = {"place": p["name"], "now_c": round(float(cur["temperature_2m"])), "now": WMO.get(int(cur["weather_code"]), "mixed"),
                       "high_c": round(float(day["temperature_2m_max"][0])), "low_c": round(float(day["temperature_2m_min"][0])),
                       "rain_pct": int(day["precipitation_probability_max"][0] or 0), "day": WMO.get(int(day["weather_code"][0]), "mixed")}
            except (KeyError, TypeError, ValueError, IndexError):
                raise ConnectorError("unavailable", "The weather service sent an unexpected reply.") from None
            return out

        return self._cached("weather", fetch)

    def _fetch_feed(self, url: str) -> tuple[str, list[str]]:
        self.check_host(urlsplit(url).hostname or "")
        status, headers, body = self._http("GET", url, UA, None, 10)
        if status != 200:
            raise ConnectorError("unavailable", "That feed is unavailable right now.")
        return parse_feed(body)

    def headlines(self) -> list[dict[str, str]]:
        """Up to 3 headlines from each feed (6 at most), with the feed's name. Feeds that fail are skipped."""
        def fetch() -> list[dict[str, str]]:
            out: list[dict[str, str]] = []
            for u in self.feeds():
                try:
                    title, items = self._fetch_feed(u)
                except ConnectorError:
                    continue
                src = title or (urlsplit(u).hostname or "")
                out.extend({"source": src, "title": t} for t in items)
            return out[:6]

        return self._cached("news", fetch)


def weather_line(w: dict[str, Any]) -> str:
    rain = f", {w['rain_pct']}% chance of rain" if w.get("rain_pct", 0) >= 20 else ""
    return f"Weather in {w['place'].split(',')[0]}: {w['now_c']}°C and {w['now']} now; {w['day']} today, {w['low_c']}–{w['high_c']}°C{rain}."


def news_line(items: list[dict[str, str]]) -> str:
    """Four headlines for the briefing, taking turns between feeds so each one is heard."""
    by_source: dict[str, list[dict[str, str]]] = {}
    for i in items:
        by_source.setdefault(i["source"], []).append(i)
    picked: list[dict[str, str]] = []
    while len(picked) < 4 and any(by_source.values()):
        for q in by_source.values():
            if q and len(picked) < 4:
                picked.append(q.pop(0))
    return "Headlines: " + "; ".join(f"{i['title']} ({i['source']})" for i in picked) + "."
