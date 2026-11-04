"""ARC's own identity: one local profile per data folder, independent of any
connector account. Memory and approvals are keyed to this profile id."""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path


@dataclass(frozen=True)
class Profile:
    profile_id: str
    created_at: str


def load_or_create_profile(data_dir: Path) -> Profile:
    data_dir.mkdir(parents=True, exist_ok=True)
    path = data_dir / "profile.json"
    if path.exists():
        raw = json.loads(path.read_text("utf-8"))
        uuid.UUID(raw["profile_id"])  # raises if damaged
        return Profile(raw["profile_id"], raw["created_at"])
    profile = Profile(str(uuid.uuid4()), datetime.now(timezone.utc).isoformat())
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(profile.__dict__, indent=2), "utf-8")
    tmp.replace(path)
    return profile
