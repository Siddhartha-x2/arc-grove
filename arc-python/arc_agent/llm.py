"""LLM provider interface and the LM Studio adapter for the existing local
Qwen3.5 9B. ARC never downloads, installs or replaces a model. For memory
search it can use an embedding model that is already in LM Studio
(nomic-embed-text-v1.5 by default); LM Studio loads it on first use."""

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
    def __init__(self, port: int = 1235, api_key: str = "", timeout: float = 60.0, opener: Opener = urllib.request.urlopen,
                 embedding_model: str = "text-embedding-nomic-embed-text-v1.5") -> None:
        self.base = f"http://127.0.0.1:{port}"
        self.api_key = api_key
        self.timeout = timeout
        self._open = opener
        self.embedding_model = embedding_model

    def _request(self, path: str, body: dict[str, Any] | None, timeout: float, limit: int = 200_000) -> dict[str, Any]:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method="POST" if data else "GET")
        try:
            with self._open(req, timeout=timeout) as res:
                raw = res.read(limit)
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
