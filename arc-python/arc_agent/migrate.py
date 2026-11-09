"""Memory migration into Python ARC from a Node ARC memory.json or a Grove memory export.

  python -m arc_agent.migrate dry-run  <file> [--identity node-arc:me] [--data-dir DIR]
  python -m arc_agent.migrate apply    <file>  --identity node-arc:me  --yes [--data-dir DIR]
  python -m arc_agent.migrate rollback <batch-id> --yes [--data-dir DIR]
  python -m arc_agent.migrate batches  [--data-dir DIR]

* dry-run WRITES NOTHING: duplicates are checked against a consistent snapshot of ARC's memory (the SQLite
  backup API, so recent WAL changes are included), never the live file.
* apply and rollback need ARC stopped (one writer), take a verified backup of memory.sqlite3 first
  (`backups/memory-<time>.sqlite3`, checked by integrity check and record count), and need `--yes`.
* apply is idempotent: the same source can't be applied twice, and a source record already migrated is
  skipped even if its text changed. Original timestamps and the source record's id, kind and reference are kept.
* rollback removes that batch's records unless the user edited or corrected them since.
* The source file is only read, never changed.

Migrating the owner's real Node ARC memory is an owner-approved step: run dry-run, review it, then apply.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
from contextlib import closing
import sys
import tempfile
import time
import uuid
from pathlib import Path

from .config import Settings
from .instance import lock_holder
from .memory import MemoryStore
from .migration import MigrationLedger, apply_migration, plan_migration, rollback_migration


def snapshot(src: Path, dst: Path) -> int:
    """A consistent copy of a memory database (WAL included), verified. Returns its record count."""
    with closing(sqlite3.connect(f"file:{src.as_posix()}?mode=ro", uri=True)) as s, closing(sqlite3.connect(dst)) as d:
        s.backup(d)
    with closing(sqlite3.connect(dst)) as d:
        if d.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("The memory snapshot failed its integrity check.")
        has = d.execute("SELECT 1 FROM sqlite_master WHERE name='memories'").fetchone()
        n = d.execute("SELECT COUNT(*) FROM memories").fetchone()[0] if has else 0
    with closing(sqlite3.connect(f"file:{src.as_posix()}?mode=ro", uri=True)) as s:
        has = s.execute("SELECT 1 FROM sqlite_master WHERE name='memories'").fetchone()
        m = s.execute("SELECT COUNT(*) FROM memories").fetchone()[0] if has else 0
    if n != m:
        raise ValueError("The memory snapshot doesn't match the original; nothing was changed.")
    return n


def _profile(data_dir: Path) -> str:
    try:
        return json.loads((data_dir / "profile.json").read_text("utf-8"))["profile_id"]
    except (OSError, ValueError, KeyError):
        raise ValueError(f"No ARC profile in {data_dir}. Start ARC once first.") from None


def _need_stopped(data_dir: Path) -> None:
    if lock_holder(data_dir):
        raise ValueError("ARC is running. Stop it first (tray: Quit ARC, or `python -m arc_agent.cli shutdown`).")


def backup(data_dir: Path) -> Path | None:
    db = data_dir / "memory.sqlite3"
    if not db.is_file():
        return None
    out = data_dir / "backups" / f"memory-{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}.sqlite3"
    out.parent.mkdir(exist_ok=True)
    snapshot(db, out)
    return out


def dry_run(source: Path, identity: str, data_dir: Path) -> str:
    raw = source.read_text("utf-8-sig")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        copy = Path(tmp) / "memory.sqlite3"
        profile = str(uuid.uuid4())
        existing = data_dir / "memory.sqlite3"
        if existing.is_file():
            # Copy the files out first: even a read-only SQLite open can create a -shm file next to the
            # original, and a dry run must leave ARC's folder exactly as it was.
            raw_db = Path(tmp) / "raw.sqlite3"
            shutil.copy2(existing, raw_db)
            if existing.with_name(existing.name + "-wal").is_file():
                shutil.copy2(existing.with_name(existing.name + "-wal"), raw_db.with_name(raw_db.name + "-wal"))
            snapshot(raw_db, copy)
            try:
                profile = _profile(data_dir)
            except ValueError:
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


def apply(source: Path, identity: str, data_dir: Path) -> str:
    _need_stopped(data_dir)
    profile = _profile(data_dir)
    saved = backup(data_dir)
    store = MemoryStore(data_dir / "memory.sqlite3", profile)
    try:
        plan = plan_migration(source.read_text("utf-8-sig"), identity, store)
        if not plan.items:
            return f"Nothing to import ({len(plan.skipped)} skipped). Nothing was written."
        ids = apply_migration(plan, store, MigrationLedger(data_dir))
    finally:
        store.close()
    return (f"Imported {len(ids)} record(s) as batch {plan.batch_id}; skipped {len(plan.skipped)}. "
            f"Backup: {saved.name if saved else 'none (ARC had no memory yet)'}. Undo with: python -m arc_agent.migrate rollback {plan.batch_id} --yes")


def rollback(batch_id: str, data_dir: Path) -> str:
    _need_stopped(data_dir)
    saved = backup(data_dir)
    store = MemoryStore(data_dir / "memory.sqlite3", _profile(data_dir))
    try:
        r = rollback_migration(batch_id, store, MigrationLedger(data_dir))
    finally:
        store.close()
    return f"Rolled back batch {batch_id}: removed {r['removed']}, kept {r['kept']} you changed since. Backup: {saved.name if saved else 'none'}."


def batches(data_dir: Path) -> str:
    data = MigrationLedger(data_dir).read()
    if not data["batches"]:
        return "No migrations recorded."
    return "\n".join(f"{bid}: {b['status']}, {len(b['created_ids'])} record(s) from {b['source_identity']} at {b['at']}" for bid, b in data["batches"].items())


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="arc-migrate", description="Move memory into Python ARC (dry run first).")
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("dry-run", "apply"):
        c = sub.add_parser(name)
        c.add_argument("file")
        c.add_argument("--identity", default="node-arc:owner" if name == "apply" else "grove:owner")
        c.add_argument("--data-dir")
        if name == "apply":
            c.add_argument("--yes", action="store_true")
    r = sub.add_parser("rollback")
    r.add_argument("batch")
    r.add_argument("--data-dir")
    r.add_argument("--yes", action="store_true")
    b = sub.add_parser("batches")
    b.add_argument("--data-dir")
    a = p.parse_args(argv)
    data_dir = Path(a.data_dir) if a.data_dir else Settings.from_env().data_dir
    try:
        if a.cmd in ("apply", "rollback") and not a.yes:
            print(f"{a.cmd} changes ARC's memory. Run dry-run first, then repeat with --yes.", file=sys.stderr)
            return 2
        out = {
            "dry-run": lambda: dry_run(Path(a.file), a.identity, data_dir),
            "apply": lambda: apply(Path(a.file), a.identity, data_dir),
            "rollback": lambda: rollback(a.batch, data_dir),
            "batches": lambda: batches(data_dir),
        }[a.cmd]()
    except (OSError, ValueError, sqlite3.Error) as e:
        print(f"{a.cmd} failed: {e}", file=sys.stderr)
        return 1
    print(out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
