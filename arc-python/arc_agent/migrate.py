"""Memory migration dry run: shows what would move into Python ARC from a Grove
memory export or a Node ARC memory.json, and why anything would be skipped.

  python -m arc_agent.migrate dry-run <file> [--identity grove:me] [--data-dir DIR]

It WRITES NOTHING: the source file is only read, and duplicates are checked
against a temporary copy of ARC's memory (or an empty one if ARC has none).
Applying a migration is a separate, owner-approved step (stage P6)."""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
import uuid
from pathlib import Path

from .config import Settings
from .memory import MemoryStore
from .migration import plan_migration


def dry_run(source: Path, identity: str, data_dir: Path) -> str:
    raw = source.read_text("utf-8-sig")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        copy = Path(tmp) / "memory.sqlite3"
        profile = str(uuid.uuid4())
        existing = data_dir / "memory.sqlite3"
        if existing.is_file():
            shutil.copy2(existing, copy)
            try:
                profile = json.loads((data_dir / "profile.json").read_text("utf-8"))["profile_id"]
            except (OSError, ValueError, KeyError):
                pass
        store = MemoryStore(copy, profile)
        try:
            plan = plan_migration(raw, identity, store)
            have = len(store.list())
        finally:
            store.close()
    lines = [
        f"Source: {source.name} ({plan.source_format}); identity {plan.source_identity}.",
        f"ARC memory checked for duplicates: {have} existing record(s){'' if existing.is_file() else ' (ARC has no memory yet)'}.",
        f"Would import {len(plan.items)} record(s); would skip {len(plan.skipped)}. Nothing was written.",
    ]
    for i in plan.items:
        lines.append(f"  + [{i['kind']}{'' if i['share'] else ', private'}] {i['text']}")
    for s in plan.skipped:
        lines.append(f"  - skipped ({s['reason']}): {s['text'][:80]}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="arc-migrate", description="Memory migration dry run (writes nothing).")
    sub = p.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("dry-run")
    d.add_argument("file")
    d.add_argument("--identity", default="grove:owner")
    d.add_argument("--data-dir")
    a = p.parse_args(argv)
    data_dir = Path(a.data_dir) if a.data_dir else Settings.from_env().data_dir
    try:
        print(dry_run(Path(a.file), a.identity, data_dir))
    except (OSError, ValueError) as e:
        print(f"Dry run failed: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
