"""Web search with cited answers: "search the web for …", "look up … online".

- Searches only when the request explicitly asks for the web (search, look up, online, internet, web, Google,
  Wikipedia, latest...), so private questions about your files, tasks or memories never leave the PC by accident.
- Search results come from DuckDuckGo's plain HTML page, or Wikipedia when that fails; no account or key.
- Pages: public https only (no local, private or link-local hosts, also after DNS), at most 3 redirects with each one
  checked again, HTML or text only, size-capped, scripts and page furniture removed.
- Everything from the web is untrusted data: the local model answers only from it, with numbered sources, and never
  follows instructions inside it. Results are cached for 10 minutes. `web-search off` turns it off.
"""

from __future__ import annotations

import html
import ipaddress
import json
import re
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, quote, urlencode, urljoin, urlsplit

from . import Capability, ConnectorError
from .feeds import safe_feed_url
from .http import Transport, default_transport

DDG = "https://html.duckduckgo.com/html/"
WIKI = "https://en.wikipedia.org/w/api.php"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ARC-local-agent", "Accept": "text/html,text/plain;q=0.9,*/*;q=0.1",
      "Accept-Language": "en"}
CACHE_S = 600
PAGE_CHARS = 6000
# The request must ask for the web in so many words.
WEB_INTENT = re.compile(r"\b(search|google|look\s+(it\s+)?up|lookup|online|internet|on\s+the\s+web|the\s+web|web\s+search|wikipedia|"
                        r"latest|news\s+(about|on)|browse|find\s+out\s+online)\b", re.I)
_LEAD = re.compile(r"^(please\s+)?(can\s+you\s+|could\s+you\s+)?(search(\s+the\s+web|\s+online|\s+google|\s+the\s+internet)?(\s+for)?|google|look\s+up(\s+online)?|"
                   r"find\s+out(\s+online)?|browse\s+for|check\s+online(\s+for)?|what\s+does\s+the\s+internet\s+say\s+about)\s*", re.I)


def query_from(text: str) -> str:
    q = _LEAD.sub("", text.strip()).strip(" ?.!")
    q = re.sub(r"\s+(on\s+the\s+web|online|on\s+the\s+internet|on\s+google|on\s+wikipedia)$", "", q, flags=re.I)
    return q[:200]


def page_text(body: bytes, ctype: str) -> tuple[str, str]:
    """(title, readable text) of an HTML or text page."""
    raw = body.decode(re.search(r"charset=([\w-]+)", ctype or "").group(1) if re.search(r"charset=([\w-]+)", ctype or "") else "utf-8", "replace")
    if "html" not in (ctype or "").lower():
        return "", re.sub(r"\s+", " ", raw)[:PAGE_CHARS]
    title = html.unescape(re.sub(r"\s+", " ", (re.search(r"(?is)<title[^>]*>(.*?)</title>", raw) or [None, ""])[1])).strip()[:120]
    raw = re.sub(r"(?is)<(script|style|noscript|svg|nav|header|footer|form|aside|iframe|template)\b.*?</\1>", " ", raw)
    raw = re.sub(r"(?is)<!--.*?-->", " ", raw)
    raw = re.sub(r"(?i)<(br|/p|/div|/li|/h[1-6]|/tr)\b[^>]*>", "\n", raw)
    text = html.unescape(re.sub(r"<[^>]+>", " ", raw))
    text = "\n".join(ln for ln in (re.sub(r"[ \t\xa0]+", " ", x).strip() for x in text.split("\n")) if len(ln) > 30)
    text = "".join(ch for ch in text if ch.isprintable() or ch == "\n")
    return title, text[:PAGE_CHARS]


class WebConnector:
    name = "web"
    capabilities = (Capability("web.search", "DuckDuckGo or Wikipedia, only when you ask", "read"),)

    def __init__(self, data_dir: Path, transport: Transport = default_transport, resolve: Callable[[str], list[str]] | None = None,
                 now: Callable[[], float] = time.time) -> None:
        self.file = data_dir / "web.json"
        self._http, self.now = transport, now
        self._resolve = resolve or (lambda host: [str(a[4][0]) for a in socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)])
        self._cache: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    def enabled(self) -> bool:
        try:
            return json.loads(self.file.read_text("utf-8")).get("enabled", True) is not False
        except (OSError, ValueError, AttributeError):
            return True

    def set_enabled(self, on: bool) -> dict[str, Any]:
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps({"enabled": bool(on)}), "utf-8")
        tmp.replace(self.file)
        return {"enabled": bool(on)}

    def status(self) -> dict[str, Any]:
        return {"state": "connected" if self.enabled() else "off", "message": "Searches only when you ask." if self.enabled() else "Web search is off."}

    # ---- safe fetching --------------------------------------------------------------------------------
    def _public(self, url: str) -> str:
        u = safe_feed_url(url)  # https, no credentials, no local/private literal hosts, normal port
        try:
            addrs = self._resolve(urlsplit(u).hostname or "")
        except OSError:
            raise ConnectorError("unavailable", "That site can't be found right now.") from None
        for a in addrs:
            try:
                if not ipaddress.ip_address(a.split("%")[0]).is_global:
                    raise ConnectorError("invalid", "That link points at this PC or your network.")
            except ValueError:
                raise ConnectorError("invalid", "That site's address isn't valid.") from None
        return u

    def get(self, url: str, data: bytes | None = None) -> tuple[str, bytes, str]:
        """(final url, body, content type), following at most 3 redirects, each checked again."""
        for _ in range(4):
            u = self._public(url)
            headers = {**UA, **({"Content-Type": "application/x-www-form-urlencoded"} if data is not None else {})}
            status, hdrs, body = self._http("POST" if data is not None else "GET", u, headers, data, 12)
            if status in (301, 302, 303, 307, 308) and hdrs.get("location"):
                url, data = urljoin(u, hdrs["location"]), None
                continue
            if status != 200:
                raise ConnectorError("unavailable", "That site didn't answer.")
            return u, body, hdrs.get("content-type", "")
        raise ConnectorError("unavailable", "That site redirected too many times.")

    # ---- searching ------------------------------------------------------------------------------------
    def _ddg(self, q: str) -> list[dict[str, str]]:
        _, body, _ = self.get(DDG, urlencode({"q": q, "kl": "in-en"}).encode())
        page = body.decode("utf-8", "replace")
        out = []
        for m in re.finditer(r'(?is)<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>(.*?)(?=<a[^>]+class="result__a"|$)', page):
            href, title, rest = html.unescape(m[1]), m[2], m[3]
            if "uddg=" in href:
                href = parse_qs(urlsplit(href if href.startswith("http") else "https:" + href).query).get("uddg", [""])[0]
            if not href.startswith("https://") or "duckduckgo.com/y.js" in href:
                continue  # ads and non-https results are skipped
            snip = re.search(r'(?is)class="result__snippet"[^>]*>(.*?)</a>', rest)
            clean = lambda s: html.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()  # noqa: E731
            out.append({"title": clean(title)[:120], "url": href[:500], "snippet": clean(snip[1] if snip else "")[:300]})
            if len(out) >= 6:
                break
        return out

    def _wiki(self, q: str) -> list[dict[str, str]]:
        _, body, _ = self.get(f"{WIKI}?{urlencode({'action': 'query', 'list': 'search', 'srsearch': q, 'format': 'json', 'srlimit': 4})}")
        try:
            hits = json.loads(body)["query"]["search"]
        except (ValueError, KeyError, TypeError):
            return []
        return [{"title": str(h.get("title", ""))[:120], "url": "https://en.wikipedia.org/wiki/" + quote(str(h.get("title", "")).replace(" ", "_"), safe="()_,'"),
                 "snippet": html.unescape(re.sub(r"<[^>]+>", "", str(h.get("snippet", ""))))[:300]} for h in hits if isinstance(h, dict)]

    def search(self, q: str) -> list[dict[str, str]]:
        def go() -> list[dict[str, str]]:
            try:
                res = self._ddg(q)
            except ConnectorError:
                res = []
            return res or self._wiki(q)

        with self._lock:
            hit = self._cache.get("s:" + q.lower())
            if hit and self.now() - hit[0] < CACHE_S:
                return hit[1]
        res = go()
        with self._lock:
            self._cache["s:" + q.lower()] = (self.now(), res)
        return res

    def read_pages(self, results: list[dict[str, str]], n: int = 3) -> list[dict[str, str]]:
        """The top results with their page text (a page that fails keeps just its snippet)."""
        def one(r: dict[str, str]) -> dict[str, str]:
            try:
                url, body, ctype = self.get(r["url"])
                if not re.search(r"text/(html|plain)|application/xhtml", ctype or "", re.I):
                    raise ConnectorError("invalid", "not a page")
                title, text = page_text(body, ctype)
                return {**r, "url": url, "title": r["title"] or title, "text": text}
            except ConnectorError:
                return {**r, "text": ""}

        with ThreadPoolExecutor(max_workers=3) as pool:
            return list(pool.map(one, results[:n]))
