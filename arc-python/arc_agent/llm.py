"""LLM provider interface and the LM Studio adapter for the existing local
Qwen3.5 9B. ARC never loads, downloads or replaces a model."""

from __future__ import annotations

import json
import re
import socket
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable, Protocol

QWEN = re.compile(r"qwen3[\W_]*5[\W_]*9b", re.I)


class ModelError(Exception):
    """A failure the user can understand; `code` is stable for callers."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class ModelStatus:
    state: str  # ready | unloaded | offline | error
    model_id: str | None = None
    name: str | None = None


class ModelProvider(Protocol):
    def status(self) -> ModelStatus: ...

    def complete(
        self, messages: list[dict[str, str]], schema: dict[str, Any] | None = None, max_tokens: int = 300
    ) -> Any: ...


Opener = Callable[..., Any]


class LMStudioProvider:
    def __init__(self, port: int = 1235, api_key: str = "", timeout: float = 60.0, opener: Opener = urllib.request.urlopen) -> None:
        self.base = f"http://127.0.0.1:{port}"
        self.api_key = api_key
        self.timeout = timeout
        self._open = opener

    def _request(self, path: str, body: dict[str, Any] | None, timeout: float) -> dict[str, Any]:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method="POST" if data else "GET")
        try:
            with self._open(req, timeout=timeout) as res:
                raw = res.read(200_000)
        except urllib.error.HTTPError as e:
            raise ModelError("error", f"The local model returned HTTP {e.code}.") from None
        except (socket.timeout, TimeoutError):
            raise ModelError("timeout", "The local model took too long to answer.") from None
        except (urllib.error.URLError, ConnectionError, OSError):
            raise ModelError("offline", "LM Studio is not reachable on this PC.") from None
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            raise ModelError("malformed", "The local model returned an unreadable response.") from None

    def status(self) -> ModelStatus:
        try:
            data = self._request("/api/v1/models", None, 5.0)
        except ModelError as e:
            return ModelStatus("offline" if e.code in ("offline", "timeout") else "error")
        for m in data.get("models", []):
            if m.get("type") == "llm" and m.get("loaded_instances") and QWEN.search(f"{m.get('key')} {m.get('display_name')}"):
                return ModelStatus("ready", m["loaded_instances"][0].get("id"), m.get("display_name"))
        return ModelStatus("unloaded")

    def complete(self, messages: list[dict[str, str]], schema: dict[str, Any] | None = None, max_tokens: int = 300) -> Any:
        st = self.status()
        if st.state != "ready":
            raise ModelError(f"model_{st.state}", "The local model is not available.")
        body: dict[str, Any] = {
            "model": st.model_id,
            "messages": messages,
            "temperature": 0.1,
            "max_tokens": max_tokens,
            "stream": False,
            "store": False,
            "reasoning_effort": "none",
        }
        if schema:
            body["response_format"] = {"type": "json_schema", "json_schema": {"name": "arc_output", "strict": True, "schema": schema}}
        data = self._request("/v1/chat/completions", body, self.timeout)
        choice = (data.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        if not message or choice.get("finish_reason") == "length" or message.get("tool_calls") or message.get("function_call"):
            raise ModelError("malformed", "The local model returned an unusable reply.")
        content = message.get("content") or ""
        if not schema:
            return str(content).strip()
        try:
            return json.loads(content)
        except json.JSONDecodeError:
            raise ModelError("malformed", "The local model did not return valid JSON.") from None
