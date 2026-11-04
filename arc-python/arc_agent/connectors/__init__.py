"""Connector contract and registry. Each connector is optional, separately
connectable and disconnectable, and reports its own status; ARC keeps running
when any of them is missing or failing."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol


class ConnectorError(Exception):
    """A connector failure with a stable `code` (unavailable, unauthorized,
    forbidden, conflict, rate-limited, invalid)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Capability:
    tool: str
    scope: str
    effect: str


class Connector(Protocol):
    name: str
    capabilities: tuple[Capability, ...]

    def status(self) -> dict[str, Any]: ...


class ConnectorRegistry:
    def __init__(self) -> None:
        self._items: dict[str, Connector] = {}

    def connect(self, connector: Connector) -> None:
        self._items[connector.name] = connector

    def disconnect(self, name: str) -> bool:
        return self._items.pop(name, None) is not None

    def get(self, name: str) -> Connector | None:
        return self._items.get(name)

    def status(self) -> dict[str, dict[str, Any]]:
        out: dict[str, dict[str, Any]] = {}
        for name, c in self._items.items():
            try:
                out[name] = c.status()
            except Exception as e:  # a broken connector never takes ARC down
                out[name] = {"state": "error", "message": str(e)}
        return out
