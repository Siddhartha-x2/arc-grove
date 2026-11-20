"""Move ARC's data folder safely (the owner-approved 2026-11-05 move, made repeatable).

  python -m arc_agent.relocate --from OLD --to NEW            # dry run: inventory only, writes nothing
  python -m arc_agent.relocate --from OLD --to NEW --yes      # copy, verify, record

* Both folders must be free of a running ARC (the instance lock).
* The inventory lists file names, sizes and SHA-256 only, never contents. Keys stay DPAPI-protected (same
  Windows user), so they keep working after the copy and are never decrypted.
* A destination that already holds an ARC is never overwritten. If it holds exactly these files and the same
  identity, the move is reported as already done (idempotent). Anything else is refused.
* The copy goes to a staging folder, every hash is checked, and only then is it renamed into place.
  `relocation.json` in the new folder records what was copied.
* The source is never modified or deleted. Rollback is: start ARC with `--data-dir OLD`.
* Per-run files (control.json, arc.lock, *.tmp) are not copied.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import time
from pathlib import Path
from typing import Any

from .instance import lock_holder

SKIP = {"control.json", "arc.lock", "assistant.lock"}


def _sha(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def inventory(folder: Path) -> list[dict[str, Any]]:
    out = []
    for p in sorted(folder.rglob("*")):
        if p.is_file() and p.name not in SKIP and p.suffix != ".tmp":
            out.append({"path": p.relative_to(folder).as_posix(), "size": p.stat().st_size, "sha256": _sha(p)})
    return out


def _profile(folder: Path) -> str | None:
    try:
        return json.loads((folder / "profile.json").read_text("utf-8")).get("profile_id")
    except (OSError, ValueError):
        return None


def plan(src: Path, dst: Path) -> dict[str, Any]:
    if not (src / "profile.json").is_file():
        raise ValueError(f"{src} doesn't hold an ARC (no profile.json).")
    if os.path.normcase(os.path.abspath(src)) == os.path.normcase(os.path.abspath(dst)):
        raise ValueError("Source and destination are the same folder.")
    for f in (src, dst):
        if f.exists() and lock_holder(f):
            raise ValueError(f"ARC is running on {f}. Stop it first (tray: Quit ARC, or `python -m arc_agent.cli shutdown`).")
    files = inventory(src)
    state = "ready"
    if dst.exists() and any(dst.iterdir()):
        if _profile(dst) == _profile(src) and {(f["path"], f["sha256"]) for f in files} <= {(f["path"], f["sha256"]) for f in inventory(dst)}:
            state = "already-done"
        elif (dst / "profile.json").exists():
            raise ValueError(f"{dst} already holds an ARC with different or newer data. Nothing was changed.")
        else:
            raise ValueError(f"{dst} is not empty. Choose an empty or new folder.")
    return {"from": str(src), "to": str(dst), "state": state, "profile_id": _profile(src), "files": files,
            "bytes": sum(f["size"] for f in files)}


def apply(src: Path, dst: Path) -> dict[str, Any]:
    p = plan(src, dst)
    if p["state"] == "already-done":
        return p
    stage = dst.with_name(dst.name + f".staging-{int(time.time())}")
    stage.mkdir(parents=True)
    try:
        for f in p["files"]:
            to = stage / f["path"]
            to.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src / f["path"], to)
            if _sha(to) != f["sha256"]:
                raise ValueError(f"Copy of {f['path']} doesn't match the original.")
        if src.exists() and inventory(src) != p["files"]:
            raise ValueError("The source changed during the copy (is ARC running?).")
        (stage / "relocation.json").write_text(json.dumps({**p, "state": "copied", "at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}, indent=2), "utf-8")
        if dst.exists():
            dst.rmdir()  # empty, checked by plan()
        stage.replace(dst)
    except Exception:
        shutil.rmtree(stage, ignore_errors=True)
        raise
    return {**p, "state": "copied"}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="arc-relocate", description="Move ARC's data folder (dry run unless --yes).")
    ap.add_argument("--from", dest="src", required=True)
    ap.add_argument("--to", dest="dst", required=True)
    ap.add_argument("--yes", action="store_true")
    a = ap.parse_args(argv)
    src, dst = Path(os.path.expandvars(a.src)), Path(os.path.expandvars(a.dst))
    try:
        r = apply(src, dst) if a.yes else plan(src, dst)
    except (OSError, ValueError) as e:
        print(f"Relocation refused: {e}", file=sys.stderr)
        return 1
    verb = {"ready": "Would copy", "copied": "Copied", "already-done": "Already done:"}[r["state"]]
    print(f"{verb} {len(r['files'])} file(s), {r['bytes']} bytes, from {r['from']} to {r['to']} (profile {r['profile_id']}).")
    for f in r["files"]:
        print(f"  {f['path']}  {f['size']}  {f['sha256'][:12]}")
    if r["state"] == "ready":
        print("Nothing was written. Repeat with --yes to copy.")
    elif r["state"] == "copied":
        print(f"The source was left as it was. Start ARC with --data-dir \"{r['to']}\" (or make it the default), then run `python -m arc_agent.cli doctor`.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
