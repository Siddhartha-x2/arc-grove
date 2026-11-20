"""Small HTTP transport shared by connectors that call the internet (Google,
GitHub). Redirects are refused, responses are size-capped, and network
failures become ConnectorError("unavailable"). Tests pass a fake transport."""

from __future__ import annotations

import socket
import urllib.error
import urllib.request
from typing import Callable

from . import ConnectorError

Response = tuple[int, dict[str, str], bytes]
Transport = Callable[[str, str, dict[str, str], "bytes | None", float], Response]


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # type: ignore[no-untyped-def]
        return None  # a 3xx surfaces as an HTTPError instead of being followed


_opener = urllib.request.build_opener(_NoRedirect)


def default_transport(method: str, url: str, headers: dict[str, str], body: bytes | None, timeout: float) -> Response:
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with _opener.open(req, timeout=timeout) as r:
            return r.status, {k.lower(): v for k, v in r.headers.items()}, r.read(2_000_000)
    except urllib.error.HTTPError as e:
        return e.code, {k.lower(): v for k, v in (e.headers or {}).items()}, e.read(100_000) if e.fp else b""
    except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError, OSError):
        raise ConnectorError("unavailable", "The service is unavailable right now.") from None
