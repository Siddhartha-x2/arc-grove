"""Memory migration into ARC's Python store, built to be safe before any real
record moves:

* compatibility checks: the source format (Node ARC memory.json or a Grove
  memory export) and every record are validated; problems are reported, not
  guessed around;
* identity mapping: each source identity (for example a Grove account or the
  Node ARC profile) maps to exactly one ARC profile, recorded in
  migrations.json; mapping it to a different profile is refused;
* dry run first: plan_migration() writes nothing;
* atomic apply: all records of a batch are inserted in one transaction, and
  the same source content can't be applied twice;
* rollback: removes that batch's records unless edited since;
* the source is never modified or deleted.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .memory import KINDS, MemoryStore

KIND_MAP = {k: k for k in KINDS} | {"milestone": "project", "progress": "context"}


@dataclass
class MigrationPlan:
    batch_id: str
    source_format: str
    source_identity: str
    target_profile: str
    fingerprint: str
    items: list[dict[str, Any]] = field(default_factory=list)
    skipped: list[dict[str, str]] = field(default_factory=list)


def _norm(t: str) -> str:
    return " ".join(t.lower().split())


def detect_format(data: Any) -> str:
    if isinstance(data, dict) and isinstance(data.get("memory"), dict) and data["memory"].get("version") == 1:
        return "grove-export"
    if isinstance(data, dict) and data.get("version") == 1 and isinstance(data.get("records"), list):
        return "node-arc"
    raise ValueError("Unsupported memory file: expected a Grove memory export or a Node ARC memory.json.")


def plan_migration(raw: str, source_identity: str, store: MemoryStore) -> MigrationPlan:
    if not source_identity or len(source_identity) > 120:
        raise ValueError("Name the source identity (for example grove:<account> or node-arc:<profile>).")
    if len(raw.encode()) > 512 * 1024:
        raise ValueError("Memory file is larger than 512 KB.")
    try:
        data = json.loads(raw)
    except ValueError:
        raise ValueError("Memory file is not valid JSON.") from None
    fmt = detect_format(data)
    records = data["memory"]["records"] if fmt == "grove-export" else data["records"]
    if not isinstance(records, list) or len(records) > 1000:
        raise ValueError("Memory file has an invalid or oversized record list.")
    canonical = json.dumps(sorted((str(r.get("kind")), str(r.get("text"))) for r in records if isinstance(r, dict)))
    plan = MigrationPlan(str(uuid.uuid4()), fmt, source_identity, store.profile_id, hashlib.sha256(canonical.encode()).hexdigest())
    seen = {_norm(r.text) for r in store.list()}
    for r in records:
        text = r.get("text") if isinstance(r, dict) else None
        if not isinstance(text, str) or not text.strip() or len(text) > 240 or any(ord(c) < 32 and c not in "\t\n\r" for c in text):
            plan.skipped.append({"text": str(text)[:80], "reason": "empty, too long or contains control characters"})
            continue
        if r.get("status") != "confirmed":
            plan.skipped.append({"text": text, "reason": f"not confirmed ({r.get('status')})"})
            continue
        if (r.get("source") or {}).get("kind") == "synthetic" and fmt == "grove-export":
            plan.skipped.append({"text": text, "reason": "synthetic example"})
            continue
        kind = KIND_MAP.get(str(r.get("kind")))
        if not kind:
            plan.skipped.append({"text": text, "reason": f"unknown kind {str(r.get('kind'))[:20]}"})
            continue
        if _norm(text) in seen:
            plan.skipped.append({"text": text, "reason": "already in ARC memory or repeated"})
            continue
        seen.add(_norm(text))
        # Grove saved records are private unless shared; Node ARC stores share explicitly.
        share = r.get("share") is True if fmt == "grove-export" else r.get("share") is not False
        plan.items.append({"kind": kind, "text": text.strip(), "share": share, "source_id": str(r.get("id", ""))[:80]})
    return plan


class MigrationLedger:
    """migrations.json: identity mapping and applied batches for one ARC profile."""

    def __init__(self, data_dir: Path) -> None:
        self.file = data_dir / "migrations.json"

    def read(self) -> dict[str, Any]:
        try:
            return json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            return {"identities": {}, "batches": {}}

    def write(self, data: dict[str, Any]) -> None:
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2), "utf-8")
        tmp.replace(self.file)


def apply_migration(plan: MigrationPlan, store: MemoryStore, ledger: MigrationLedger) -> list[str]:
    if plan.target_profile != store.profile_id:
        raise ValueError("This plan was made for a different ARC profile.")
    data = ledger.read()
    mapped = data["identities"].get(plan.source_identity)
    if mapped and mapped != store.profile_id:
        raise ValueError(f"{plan.source_identity} is already mapped to another ARC profile.")
    if any(b["fingerprint"] == plan.fingerprint and b["status"] == "applied" for b in data["batches"].values()):
        raise ValueError("This exact source was already migrated. Roll it back first to re-apply.")
    ids = store.add_many([(i["kind"], i["text"], i["share"]) for i in plan.items], "migration", f"migration:{plan.batch_id}")
    data["identities"][plan.source_identity] = store.profile_id
    data["batches"][plan.batch_id] = {
        "source_format": plan.source_format,
        "source_identity": plan.source_identity,
        "target_profile": store.profile_id,
        "fingerprint": plan.fingerprint,
        "created_ids": ids,
        "at": datetime.now(timezone.utc).isoformat(),
        "status": "applied",
    }
    ledger.write(data)
    return ids


def rollback_migration(batch_id: str, store: MemoryStore, ledger: MigrationLedger) -> dict[str, int]:
    data = ledger.read()
    batch = data["batches"].get(batch_id)
    if not batch or batch["status"] != "applied":
        raise ValueError("No applied migration with that id.")
    if batch["target_profile"] != store.profile_id:
        raise ValueError("That migration belongs to another ARC profile.")
    removed = kept = 0
    for rid in batch["created_ids"]:
        r = store.get(rid)
        if not r:
            continue
        if r.updated_at == r.created_at:
            store.remove(rid)
            removed += 1
        else:
            kept += 1
    batch["status"] = "rolled_back"
    ledger.write(data)
    return {"removed": removed, "kept": kept}
