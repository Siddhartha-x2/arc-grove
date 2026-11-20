"""Structured configuration for the ARC service."""

from __future__ import annotations

import os
from dataclasses import dataclass, field, replace
from pathlib import Path

# Ports owned by other local services; ARC must never take them.
RESERVED_PORTS = {43177: "Grove's Windows startup companion", 43190: "the Node ARC service"}
DEFAULT_PORT = 43191


def default_data_dir() -> Path:
    """%USERPROFILE%\\ARC (owner-approved move, 2026-11-05).

    Not under %LOCALAPPDATA%: Microsoft Store Python silently redirects writes there into its own app package,
    which a reset or uninstall of that Python deletes. The home folder is not redirected. It is still separate
    from the Node ARC profile (%LOCALAPPDATA%\\ARC)."""
    return Path.home() / "ARC"


def legacy_data_dir() -> Path:
    """Where Python ARC kept its data before 2026-11-05."""
    base = os.environ.get("LOCALAPPDATA") or str(Path.home() / ".local" / "share")
    return Path(base) / "ARC" / "python"


def stranded_data(data_dir: Path) -> Path | None:
    """The old folder, if ARC is about to start fresh at the default location while its data is still there.
    Starting anyway would create a new, empty ARC identity next to the real one."""
    if (data_dir / "profile.json").exists() or os.path.normcase(os.path.abspath(data_dir)) != os.path.normcase(os.path.abspath(default_data_dir())):
        return None
    old = legacy_data_dir()
    return old if (old / "profile.json").exists() else None


@dataclass(frozen=True)
class Settings:
    data_dir: Path = field(default_factory=default_data_dir)
    port: int = DEFAULT_PORT
    lm_port: int = 1235
    lm_api_key: str = ""
    model_timeout: float = 60.0
    # Embedding model already in LM Studio, used to find memories by meaning. "" turns it off (word matching only).
    embedding_model: str = "text-embedding-nomic-embed-text-v1.5"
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
        if "ARC_EMBED_MODEL" in env:
            values["embedding_model"] = "" if env["ARC_EMBED_MODEL"].strip().lower() in ("", "off", "0", "none") else env["ARC_EMBED_MODEL"].strip()
        values.update({k: v for k, v in overrides.items() if v is not None})
        if "data_dir" in values:
            values["data_dir"] = Path(str(values["data_dir"]))
        return replace(cls(), **values)  # type: ignore[arg-type]
