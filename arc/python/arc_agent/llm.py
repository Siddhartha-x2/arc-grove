"""LLM provider interface and the LM Studio adapter for the existing local
Qwen3.5 9B. ARC never downloads, installs or replaces a model. For memory
search it can use an embedding model that is already in LM Studio
(nomic-embed-text-v1.5 by default); LM Studio loads it on first use."""

from __future__ import annotations

import json
import re
import socket
import time
from collections import deque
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
    def __init__(self, port: int = 1235, api_key: str = "", timeout: float = 60.0, opener: Opener = urllib.request.urlopen,
                 embedding_model: str = "text-embedding-nomic-embed-text-v1.5") -> None:
        self.base = f"http://127.0.0.1:{port}"
        self.api_key = api_key
        self.timeout = timeout
        self._open = opener
        self.embedding_model = embedding_model
        # Timings and token counts of recent calls (never content): for `python -m tests.bench` and diagnostics.
        self.calls: deque[dict[str, Any]] = deque(maxlen=500)
        self._ok_at = 0.0  # last successful answer from the server (monotonic)
        self._ready: tuple[float, ModelStatus] | None = None  # a recent "ready" status, reused briefly

    def _listening(self) -> bool:
        """A quarter-second check that the model server accepts connections. On Windows a refused local connection
        is retried for ~2 seconds, which made every request wait that long when LM Studio was closed. Only for the
        real network opener (tests inject their own)."""
        if self._open is not urllib.request.urlopen or time.monotonic() - self._ok_at < self.TRUST_S:
            return True  # it answered moments ago: skip the probe (~15 ms); after any failure it probes again
        try:
            with socket.create_connection(("127.0.0.1", int(self.base.rsplit(":", 1)[1])), timeout=0.25):
                return True
        except OSError:
            return False

    def _request(self, path: str, body: dict[str, Any] | None, timeout: float, limit: int = 200_000) -> dict[str, Any]:
        if not self._listening():
            raise ModelError("offline", "LM Studio is not reachable on this PC.")
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method="POST" if data else "GET")
        try:
            with self._open(req, timeout=timeout) as res:
                raw = res.read(limit)
        except urllib.error.HTTPError as e:
            self._ok_at, self._ready = 0.0, None
            raise ModelError("error", f"The local model returned HTTP {e.code}.") from None
        except (socket.timeout, TimeoutError):
            self._ok_at, self._ready = 0.0, None
            raise ModelError("timeout", "The local model took too long to answer.") from None
        except (urllib.error.URLError, ConnectionError, OSError):
            self._ok_at, self._ready = 0.0, None
            raise ModelError("offline", "LM Studio is not reachable on this PC.") from None
        self._ok_at = time.monotonic()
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

    TRUST_S = 30.0  # skip the connect probe this long after a successful answer
    READY_S = 3.0  # reuse a "ready" status this long (a route and its chat reply check once, not twice)

    def _ready_status(self) -> ModelStatus:
        now = time.monotonic()
        if self._ready and now - self._ready[0] < self.READY_S:
            return self._ready[1]
        st = self.status()
        self._ready = (now, st) if st.state == "ready" else None
        return st

    def complete(self, messages: list[dict[str, str]], schema: dict[str, Any] | None = None, max_tokens: int = 300) -> Any:
        t0 = time.perf_counter()
        st = self._ready_status()
        t_status = time.perf_counter() - t0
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
        t1 = time.perf_counter()
        data = self._request("/v1/chat/completions", body, self.timeout)
        usage = data.get("usage") if isinstance(data.get("usage"), dict) else {}
        self.calls.append({"at": time.time(), "status_s": round(t_status, 4), "model_s": round(time.perf_counter() - t1, 4),
                           "schema": bool(schema), "max_tokens": max_tokens, "prompt_chars": sum(len(str(m.get("content", ""))) for m in messages),
                           "prompt_tokens": usage.get("prompt_tokens"), "completion_tokens": usage.get("completion_tokens"),
                           "cached_tokens": (usage.get("prompt_tokens_details") or {}).get("cached_tokens") if isinstance(usage.get("prompt_tokens_details"), dict) else None})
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

    def stream_text(self, messages: list[dict[str, str]], max_tokens: int, on_text: Callable[[str], None]) -> str:
        """A plain-text answer, streamed: on_text gets the text so far as it's written (the first words arrive in
        well under a second instead of after the whole answer). Same checks as complete(): a cut-off or tool-call
        reply is refused. Structured (schema) calls never stream."""
        t0 = time.perf_counter()
        st = self._ready_status()
        t_status = time.perf_counter() - t0
        if st.state != "ready":
            raise ModelError(f"model_{st.state}", "The local model is not available.")
        if not self._listening():
            raise ModelError("offline", "LM Studio is not reachable on this PC.")
        body = {"model": st.model_id, "messages": messages, "temperature": 0.1, "max_tokens": max_tokens, "stream": True, "store": False,
                "reasoning_effort": "none", "stream_options": {"include_usage": True}}
        headers = {"Content-Type": "application/json", **({"Authorization": f"Bearer {self.api_key}"} if self.api_key else {})}
        req = urllib.request.Request(self.base + "/v1/chat/completions", data=json.dumps(body).encode(), headers=headers, method="POST")
        parts: list[str] = []
        finish, usage, first = None, {}, None
        t1 = time.perf_counter()
        try:
            with self._open(req, timeout=self.timeout) as res:
                size = 0
                for raw in res:
                    size += len(raw)
                    if size > 400_000:
                        raise ModelError("malformed", "The local model returned an unusable reply.")
                    line = raw.decode("utf-8", "replace").strip()
                    if not line.startswith("data:") or line == "data: [DONE]":
                        continue
                    try:
                        ev = json.loads(line[5:])
                    except json.JSONDecodeError:
                        continue
                    if isinstance(ev.get("usage"), dict):
                        usage = ev["usage"]
                    choice = (ev.get("choices") or [{}])[0] if isinstance(ev.get("choices"), list) else {}
                    delta = choice.get("delta") or {}
                    if delta.get("tool_calls") or delta.get("function_call"):
                        raise ModelError("malformed", "The local model returned an unusable reply.")
                    finish = choice.get("finish_reason") or finish
                    if delta.get("content"):
                        first = first or time.perf_counter()
                        parts.append(str(delta["content"]))
                        try:
                            on_text("".join(parts))
                        except Exception:
                            pass  # a display problem never breaks the answer
        except ModelError:
            self._ok_at, self._ready = 0.0, None
            raise
        except urllib.error.HTTPError as e:
            self._ok_at, self._ready = 0.0, None
            raise ModelError("error", f"The local model returned HTTP {e.code}.") from None
        except (socket.timeout, TimeoutError):
            self._ok_at, self._ready = 0.0, None
            raise ModelError("timeout", "The local model took too long to answer.") from None
        except (urllib.error.URLError, ConnectionError, OSError):
            self._ok_at, self._ready = 0.0, None
            raise ModelError("offline", "LM Studio is not reachable on this PC.") from None
        self._ok_at = time.monotonic()
        self.calls.append({"at": time.time(), "status_s": round(t_status, 4), "model_s": round(time.perf_counter() - t1, 4), "schema": False,
                           "stream": True, "ttft_s": round(first - t1, 4) if first else None, "max_tokens": max_tokens,
                           "prompt_chars": sum(len(str(m.get("content", ""))) for m in messages),
                           "prompt_tokens": usage.get("prompt_tokens"), "completion_tokens": usage.get("completion_tokens"), "cached_tokens": None})
        if finish == "length":
            raise ModelError("malformed", "The local model returned an unusable reply.")
        return "".join(parts).strip()

    def embed(self, texts: list[str]) -> list[list[float]]:
        """Vectors for up to 16 short texts from the embedding model already in LM Studio. Raises ModelError
        when it isn't available; callers fall back to word matching."""
        if not self.embedding_model:
            raise ModelError("embeddings_off", "Memory search by meaning is turned off.")
        if not texts or len(texts) > 16:
            raise ModelError("invalid", "Embed 1-16 texts at a time.")
        data = self._request("/v1/embeddings", {"model": self.embedding_model, "input": [t[:2000] for t in texts]}, min(self.timeout, 30.0), limit=2_000_000)
        rows = data.get("data") if isinstance(data, dict) else None
        if not isinstance(rows, list) or len(rows) != len(texts):
            raise ModelError("malformed", "The embedding model returned an unexpected response.")
        out = []
        for r in sorted(rows, key=lambda r: r.get("index", 0) if isinstance(r, dict) else 0):
            v = r.get("embedding") if isinstance(r, dict) else None
            if not isinstance(v, list) or not v or not all(isinstance(x, (int, float)) for x in v):
                raise ModelError("malformed", "The embedding model returned an unexpected vector.")
            out.append([float(x) for x in v])
        return out


class OpenAICompatProvider(LMStudioProvider):
    """Any OpenAI-compatible model server on this PC (Ollama, llama.cpp's server, vLLM, Jan...), always on
    127.0.0.1. `model` names the chat model the server already has; ARC never pulls or downloads one."""

    def __init__(self, port: int, model: str, api_key: str = "", timeout: float = 60.0, opener: Opener = urllib.request.urlopen,
                 embedding_model: str = "") -> None:
        super().__init__(port, api_key, timeout, opener, embedding_model)
        self.model = model

    def status(self) -> ModelStatus:
        try:
            data = self._request("/v1/models", None, 5.0)
        except ModelError as e:
            return ModelStatus("offline" if e.code in ("offline", "timeout") else "error")
        ids = [str(m.get("id")) for m in data.get("data", []) if isinstance(m, dict) and m.get("id")] if isinstance(data, dict) else []
        if self.model:
            hit = next((i for i in ids if i == self.model), None) or next((i for i in ids if i.split(":")[0] == self.model.split(":")[0]), None)
            return ModelStatus("ready", hit, hit) if hit else ModelStatus("unloaded")
        chat = [i for i in ids if "embed" not in i.lower()]
        return ModelStatus("ready", chat[0], chat[0]) if len(chat) == 1 else ModelStatus("unloaded")


MODEL_FILE = "model.json"
_MODEL_NAME = re.compile(r"[\w.:/@-]{1,120}")


def _checked(d: Any) -> dict[str, Any]:
    """A valid model-server choice, or LM Studio when anything about it is off."""
    if not isinstance(d, dict) or d.get("kind") != "openai":
        return {"kind": "lmstudio"}
    port, model, emb = d.get("port"), d.get("model"), d.get("embedding_model", "") or ""
    if not (isinstance(port, int) and not isinstance(port, bool) and 1024 < port < 65536 and isinstance(model, str) and _MODEL_NAME.fullmatch(model)
            and isinstance(emb, str) and (emb == "" or _MODEL_NAME.fullmatch(emb))):
        return {"kind": "lmstudio"}
    return {"kind": "openai", "port": port, "model": model, "embedding_model": emb}


def model_config(data_dir: Any) -> dict[str, Any]:
    """The owner's choice of model server (model.json): LM Studio (default) or an OpenAI-compatible server on this
    PC (always 127.0.0.1, so nothing leaves the laptop)."""
    from pathlib import Path

    try:
        return _checked(json.loads((Path(data_dir) / MODEL_FILE).read_text("utf-8")))
    except (OSError, ValueError):
        return {"kind": "lmstudio"}


def save_model_config(data_dir: Any, kind: str, port: int = 0, model: str = "", embedding_model: str = "") -> dict[str, Any]:
    from pathlib import Path

    d = {"kind": "lmstudio"} if kind == "lmstudio" else {"kind": "openai", "port": port, "model": model, "embedding_model": embedding_model}
    if kind != "lmstudio" and _checked(d) != d:
        raise ValueError("Give a port between 1025 and 65535 and the model's name as the server lists it (letters, digits, : . / - _ @).")
    f = Path(data_dir) / MODEL_FILE
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(d), "utf-8")
    tmp.replace(f)
    return model_config(data_dir)
