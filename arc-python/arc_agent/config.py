"""Structured configuration for the ARC service."""

from __future__ import annotations

import os
from dataclasses import dataclass, field, replace
from pathlib import Path

# Ports owned by other local services; ARC must never take them.
RESERVED_PORTS = {43177: "Grove's Windows startup companion", 43190: "the Node ARC service"}
DEFAULT_PORT = 43191


def default_data_dir() -> Path:
    base = os.environ.get("LOCALAPPDATA") or str(Path.home() / ".local" / "share")
    # A separate folder from the Node ARC profile during the transition.
    return Path(base) / "ARC" / "python"


@dataclass(frozen=True)
class Settings:
    data_dir: Path = field(default_factory=default_data_dir)
    port: int = DEFAULT_PORT
    lm_port: int = 1235
    lm_api_key: str = ""
    model_timeout: float = 60.0
    time_zone: str = "Asia/Kolkata"

    def __post_init__(self) -> None:
        if not (1024 < self.port < 65536):
            raise ValueError("ARC port must be between 1025 and 65535.")
        if self.port in RESERVED_PORTS:
            raise ValueError(f"Port {self.port} belongs to {RESERVED_PORTS[self.port]}.")
        if not (1024 < self.lm_port < 65536):
            raise ValueError("LM Studio port must be between 1025 and 65535.")
        if self.model_timeout <= 0:
            raise ValueError("Model timeout must be positive.")

    @classmethod
    def from_env(cls, **overrides: object) -> "Settings":
        env = os.environ
        values: dict[str, object] = {}
        if env.get("ARC_DATA_DIR"):
            values["data_dir"] = Path(env["ARC_DATA_DIR"])
        if env.get("ARC_PORT"):
            values["port"] = int(env["ARC_PORT"])
        if env.get("ARC_LM_PORT"):
            values["lm_port"] = int(env["ARC_LM_PORT"])
        if env.get("ARC_LM_API_KEY"):
            values["lm_api_key"] = env["ARC_LM_API_KEY"]
        if env.get("ARC_MODEL_TIMEOUT"):
            values["model_timeout"] = float(env["ARC_MODEL_TIMEOUT"])
        values.update({k: v for k, v in overrides.items() if v is not None})
        if "data_dir" in values:
            values["data_dir"] = Path(str(values["data_dir"]))
        return replace(cls(), **values)  # type: ignore[arg-type]
