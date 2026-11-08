"""Permission and approval system: changes are proposed, previewed, and run
only on an explicit confirm. Proposals are single-use and expire. The audit log
holds ids, tool names and outcomes only, never request or memory text."""

from __future__ import annotations

import json
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable


@dataclass
class Proposal:
    tool: str
    summary: str
    preview: dict[str, Any]
    execute: Callable[[], dict[str, Any]]
    expires_at: float
    id: str = field(default_factory=lambda: str(uuid.uuid4()))

    def public(self) -> dict[str, Any]:
        return {"id": self.id, "tool": self.tool, "summary": self.summary, "preview": self.preview, "expires_at": self.expires_at}


class ApprovalQueue:
    def __init__(self, data_dir: Path, ttl: float = 600.0, now: Callable[[], float] = time.time) -> None:
        self._pending: dict[str, Proposal] = {}
        self._lock = threading.Lock()
        self.ttl = ttl
        self.now = now
        self.audit_file = data_dir / "audit.jsonl"

    def audit(self, event: str, **fields: Any) -> None:
        entry = {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(self.now())), "event": event, **fields}
        try:
            with self.audit_file.open("a", encoding="utf-8") as f:
                f.write(json.dumps(entry) + "\n")
        except OSError:
            pass

    def propose(self, tool: str, summary: str, preview: dict[str, Any], execute: Callable[[], dict[str, Any]]) -> Proposal:
        p = Proposal(tool, summary, preview, execute, self.now() + self.ttl)
        with self._lock:
            self._pending[p.id] = p
        self.audit("proposed", proposal=p.id, tool=tool)
        return p

    def get(self, proposal_id: str) -> Proposal | None:
        with self._lock:
            return self._pending.get(proposal_id)

    def take(self, proposal_id: str) -> Proposal | None:
        """Remove a proposal so a multi-step plan can offer it inside one combined approval (it never runs alone)."""
        with self._lock:
            p = self._pending.pop(proposal_id, None)
        if p:
            self.audit("grouped", proposal=p.id, tool=p.tool)
        return p

    def pending(self) -> list[dict[str, Any]]:
        with self._lock:
            return [p.public() for p in self._pending.values()]

    def confirm(self, proposal_id: str) -> dict[str, Any]:
        with self._lock:
            p = self._pending.pop(proposal_id, None)  # single use: retries can't run it twice
        if not p:
            return {"reply": "That proposal is no longer pending.", "failed": True}
        if p.expires_at <= self.now():
            self.audit("expired", proposal=p.id)
            return {"reply": "That proposal expired. Ask again for a fresh one.", "failed": True}
        try:
            result = p.execute()
        except Exception as e:  # report, never pretend it worked
            self.audit("execute_failed", proposal=p.id, tool=p.tool, reason=getattr(e, "code", "error"))
            return {"reply": str(e) or "That change failed. Nothing was saved.", "failed": True}
        # "performed" is set only here, after the tool itself returned without a failure: a reply can never claim it
        # otherwise. A multi-step change that stopped part-way is "partial" (it says exactly what was done) and "failed".
        if isinstance(result, dict) and result.get("failed"):
            self.audit("partial" if result.get("receipt_id") else "execute_failed", proposal=p.id, tool=p.tool)
            return {**result, **({"partial": True} if result.get("receipt_id") else {})}
        self.audit("executed", proposal=p.id, tool=p.tool)
        return {**result, "performed": True} if isinstance(result, dict) else result

    def reject(self, proposal_id: str) -> dict[str, Any]:
        with self._lock:
            p = self._pending.pop(proposal_id, None)
        if not p:
            return {"reply": "That proposal is no longer pending."}
        self.audit("rejected", proposal=p.id)
        return {"reply": "Rejected. Nothing was changed."}
