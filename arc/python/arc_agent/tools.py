"""Typed tool registry. Every tool declares its connector, effect and argument
types; calls with unknown tools, unknown arguments or wrong types are refused
before anything runs."""

from __future__ import annotations

import json
import re

from dataclasses import dataclass, field
from typing import Any, Callable, Literal

Effect = Literal["read", "confirm"]


class ToolError(Exception):
    pass


@dataclass(frozen=True)
class Param:
    type: type
    max_length: int = 200
    required: bool = False
    choices: tuple[str, ...] | None = None


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    connector: str
    effect: Effect
    run: Callable[..., Any]
    params: dict[str, Param] = field(default_factory=dict)

    def validate(self, args: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(args, dict):
            raise ToolError("Tool arguments must be an object.")
        unknown = set(args) - set(self.params)
        if unknown:
            raise ToolError(f"{self.name} does not accept: {', '.join(sorted(unknown))}.")
        clean: dict[str, Any] = {}
        for name, p in self.params.items():
            if name not in args or args[name] in (None, ""):
                if p.required:
                    raise ToolError(f"{self.name} needs {name}.")
                continue
            value = args[name]
            if not isinstance(value, p.type):
                raise ToolError(f"{name} must be {p.type.__name__}.")
            if isinstance(value, str):
                if len(value) > p.max_length:
                    raise ToolError(f"{name} is too long.")
                if p.choices and value not in p.choices:
                    raise ToolError(f"{name} must be one of {', '.join(p.choices)}.")
            clean[name] = value
        return clean


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, ToolSpec] = {}

    def register(self, spec: ToolSpec) -> "ToolRegistry":
        if spec.name in self._tools:
            raise ToolError(f"Duplicate tool {spec.name}.")
        self._tools[spec.name] = spec
        return self

    def unregister_connector(self, connector: str) -> None:
        for name in [n for n, t in self._tools.items() if t.connector == connector]:
            del self._tools[name]

    def get(self, name: str) -> ToolSpec:
        if name not in self._tools:
            raise ToolError(f"Unknown tool: {name}.")
        return self._tools[name]

    def names(self) -> list[str]:
        return list(self._tools)

    def catalog(self) -> list[dict[str, str]]:
        return [
            {"name": t.name, "description": t.description, "connector": t.connector, "effect": t.effect, "params": ", ".join(t.params)}
            for t in self._tools.values()
        ]

    def compact_catalog(self, only: list[str] | None = None) -> str:
        """The catalog as one line per tool, for the routing prompt: about a third of the tokens of the JSON form, and
        identical on every request so the model server can reuse it. Descriptions from external (mcp.*) servers are
        untrusted: flattened to one line, capped and quoted, so they can't fake catalog lines or instructions."""
        lines = []
        for t in self._tools.values():
            if only is not None and t.name not in only:
                continue
            desc = t.description
            if t.name.startswith("mcp."):
                desc = "untrusted description: " + json.dumps(re.sub(r"\s+", " ", desc)[:300], ensure_ascii=False)
            # "Fields:" after the description keeps the model filling them (measured: name(fields) form left 2 of 5 empty)
            lines.append(f"- {t.name}: {desc} Fields: {', '.join(t.params) or 'none'}.")
        return "\n".join(lines)

    def call(self, name: str, args: dict[str, Any]) -> Any:
        spec = self.get(name)
        return spec.run(**spec.validate(args))
