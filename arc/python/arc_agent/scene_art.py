"""Scene art: paintings and video loops the owner drops into ARC's scenes folder for the window to bring to life.

Only files directly inside the folder are listed, only image and video types, and only under a size limit. The
window reads them through ARC's authenticated API; nothing is fetched from anywhere else. An optional sidecar
`<name>.json` tunes the effects laid over a picture, for example:

    {"effects": ["mist", "embers", "lightning"], "focus": [0.5, 0.45], "tone": "#ffd36a", "name": "Golden dragon"}
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

TYPES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
         ".mp4": "video/mp4", ".webm": "video/webm"}
EFFECTS = ("mist", "motes", "embers", "petals", "rays", "lightning", "glow", "snow")
MAX_BYTES = 300 * 1024 * 1024
MAX_FILES = 64
_SAFE = re.compile(r"^[^\\/:*?\"<>|\x00-\x1f]{1,120}$")

README = """ARC scene art
=============

Put paintings (.jpg, .png, .webp) or short video loops (.mp4, .webm) in this folder, then pick them in the ARC
window: the scene menu at the top right of the Assistant panel. ARC adds living effects on top of a painting:
gentle depth, drifting mist, light and sparks, lightning that answers your voice, and a flash when it replies.

Use art you are allowed to use: your own, generated with an image tool, bought or commissioned.
Wide images look best (at least 2400 px across). Files stay on this PC.

Optional: a file with the same name and .json tunes the effects, for example dragon.json next to dragon.jpg:
  {"effects": ["mist", "embers", "lightning", "glow"], "focus": [0.5, 0.45], "tone": "#ffd36a", "name": "Golden dragon"}
Effects: mist, motes, embers, petals, rays, lightning, glow, snow. "focus" is where the light and lightning gather
(0..1 across, 0..1 down).
"""


def _guess_effects(stem: str) -> list[str]:
    s = stem.lower()
    fx = ["mist", "motes", "glow"]
    if re.search(r"dragon|fire|flame|phoenix|ember|lava", s):
        fx.append("embers")
    if re.search(r"storm|thunder|lightning|void|orb|sword", s):
        fx.append("lightning")
    if re.search(r"sakura|petal|blossom|leaf|leaves|autumn", s):
        fx.append("petals")
    if re.search(r"snow|ice|frost|winter", s):
        fx.append("snow")
    if re.search(r"heaven|light|temple|cathedral|sun|holy|seal", s):
        fx.append("rays")
    return fx


class SceneArt:
    def __init__(self, folder: Path) -> None:
        self.folder = folder

    def ensure(self) -> None:
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            readme = self.folder / "README.txt"
            if not readme.exists():
                readme.write_text(README, "utf-8")
        except OSError:
            pass

    def _meta(self, f: Path) -> dict[str, Any]:
        out: dict[str, Any] = {"effects": _guess_effects(f.stem), "focus": [0.5, 0.45], "tone": None, "name": None}
        side = f.with_suffix(".json")
        if side.is_file() and side.stat().st_size < 4096:
            try:
                d = json.loads(side.read_text("utf-8"))
            except (OSError, ValueError):
                d = {}
            if isinstance(d, dict):
                fx = d.get("effects")
                if isinstance(fx, list):
                    out["effects"] = [e for e in fx if e in EFFECTS][:8]
                fo = d.get("focus")
                if isinstance(fo, list) and len(fo) == 2 and all(isinstance(v, (int, float)) for v in fo):
                    out["focus"] = [min(1.0, max(0.0, float(v))) for v in fo]
                tone = d.get("tone")
                if isinstance(tone, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", tone):
                    out["tone"] = tone
                name = d.get("name")
                if isinstance(name, str) and name.strip():
                    out["name"] = name.strip()[:40]
        return out

    def list(self) -> list[dict[str, Any]]:
        if not self.folder.is_dir():
            return []
        items = []
        for f in sorted(self.folder.iterdir(), key=lambda p: p.name.lower()):
            if f.suffix.lower() not in TYPES or not f.is_file() or not _SAFE.match(f.name):
                continue
            size = f.stat().st_size
            if size > MAX_BYTES:
                continue
            meta = self._meta(f)
            items.append({"id": f.name, "name": meta["name"] or f.stem.replace("_", " ").replace("-", " ").strip().title(),
                          "kind": "video" if TYPES[f.suffix.lower()].startswith("video") else "image", "size": size,
                          "effects": meta["effects"], "focus": meta["focus"], "tone": meta["tone"]})
            if len(items) >= MAX_FILES:
                break
        return items

    def file(self, name: str) -> tuple[Path, str] | None:
        """The file for a listed name, or None. Only plain names directly in the folder."""
        if not _SAFE.match(name) or name in (".", "..") or "/" in name or "\\" in name:
            return None
        f = (self.folder / name)
        try:
            f = f.resolve()
            root = self.folder.resolve()
        except OSError:
            return None
        if f.parent != root or not f.is_file() or f.suffix.lower() not in TYPES or f.stat().st_size > MAX_BYTES:
            return None
        return f, TYPES[f.suffix.lower()]
