"""File actions inside the folders the owner shared: open, move, rename and tidy.

Every action stays inside a shared folder (real paths are checked, links are not followed), never touches
secret-looking files, never overwrites and never deletes. Opening never runs a program or script: those types
are refused. Each change returns an exact undo that first checks nothing has changed since, then puts things back.
The model only names things in words; this module resolves them to paths itself.
"""

from __future__ import annotations

import os
import re
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from . import ConnectorError
from .files import FilesConnector, SKIP_DIRS, hidden_name

# Opening these could run code, so ARC never opens them.
RUNNABLE = {".exe", ".msi", ".bat", ".cmd", ".com", ".ps1", ".psm1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".hta",
            ".scr", ".pif", ".lnk", ".url", ".reg", ".jar", ".cpl", ".msc", ".appref-ms", ".application", ".py", ".pyw", ".sh"}
# Downloads that are still arriving
PARTIAL = {".crdownload", ".part", ".partial", ".download", ".tmp", ".opdownload"}
CATEGORIES: list[tuple[str, set[str]]] = [
    ("PDFs", {".pdf"}),
    ("Images", {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".heic", ".ico", ".tif", ".tiff"}),
    ("Videos", {".mp4", ".mkv", ".mov", ".avi", ".webm", ".wmv", ".m4v"}),
    ("Audio", {".mp3", ".wav", ".m4a", ".flac", ".aac", ".ogg", ".opus"}),
    ("Documents", {".doc", ".docx", ".odt", ".rtf", ".txt", ".md", ".ppt", ".pptx", ".odp", ".xls", ".xlsx", ".ods", ".csv", ".epub"}),
    ("Archives", {".zip", ".rar", ".7z", ".tar", ".gz", ".tgz", ".bz2", ".xz"}),
    ("Installers", {".exe", ".msi", ".msix", ".appx", ".dmg", ".iso"}),
    ("Code", {".py", ".js", ".ts", ".java", ".c", ".cpp", ".h", ".ipynb", ".json", ".html", ".css", ".sql", ".sh"}),
]
_BAD_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]|^\s|\s$|\.$|^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$', re.I)


def category(name: str) -> str:
    ext = os.path.splitext(name)[1].lower()
    return next((c for c, exts in CATEGORIES if ext in exts), "Other")


@dataclass
class Move:
    src: str
    dst: str


@dataclass
class Plan:
    moves: list[Move]
    made_dirs: list[str] = field(default_factory=list)


def _open_default(path: str) -> None:
    os.startfile(path)  # type: ignore[attr-defined]  # Windows: default app, or File Explorer for a folder


class FileOps:
    def __init__(self, files: FilesConnector, opener: Callable[[str], None] = _open_default) -> None:
        self.files = files
        self.opener = opener

    # ---- scope checks ---------------------------------------------------------------------------------
    def root_of(self, path: str) -> str | None:
        real = os.path.realpath(path)
        for r in self.files.folders():
            rr = os.path.realpath(r)
            if real == rr or self.files._within(r, real):
                return r
        return None

    def _check(self, path: str, must_exist: bool = True) -> str:
        real = os.path.realpath(path)
        if os.path.islink(path) or not self.root_of(real):
            raise ConnectorError("forbidden", "That's outside the folders you shared with ARC.")
        rel_parts = Path(os.path.relpath(real, os.path.realpath(self.root_of(real) or real))).parts
        if any(hidden_name(p) or p.lower() in SKIP_DIRS or p.startswith(".") for p in rel_parts if p != "."):
            raise ConnectorError("forbidden", "ARC doesn't touch secret-looking or system files.")
        if must_exist and not os.path.exists(real):
            raise ConnectorError("not_found", "That file isn't there any more.")
        return real

    def resolve_folder(self, words: str) -> tuple[str, bool] | str:
        """A destination folder from words: '<Shared folder>/<sub/path>' (created if needed) or an existing folder's
        name. Returns (path, will_create) or a question for the user."""
        text = str(words or "").strip().strip("\"'“”").replace("\\", "/")
        if not text:
            return "Which folder should it go to?"
        if ".." in text.split("/"):
            return "Name the folder without '..'."
        parts = [p.strip() for p in text.split("/") if p.strip()]
        for root in self.files.folders():
            if parts and parts[0].lower() == os.path.basename(root).lower():
                sub = parts[1:]
                if any(_BAD_NAME.search(p) or hidden_name(p) for p in sub):
                    return "That folder name has characters Windows doesn't allow."
                target = os.path.join(root, *sub)
                return target, not os.path.isdir(target)
        hits = [h for h in self.files.search(text, 5, dirs=True) if h["dir"]]
        if not hits:
            names = ", ".join(os.path.basename(r) for r in self.files.folders())
            return f"I couldn't find a folder called “{text}”. Say it as a path inside one of your shared folders ({names}), for example “Documents/Sem 5”."
        if len(hits) > 1 and hits[1]["score"] == hits[0]["score"]:
            return "Several folders match: " + "; ".join(os.path.join(os.path.basename(h["root"]), h["relative"]) for h in hits[:4]) + ". Which one?"
        return hits[0]["full"], False

    # ---- open -----------------------------------------------------------------------------------------
    def can_open(self, path: str) -> str | None:
        real = self._check(path)
        if os.path.isfile(real) and os.path.splitext(real)[1].lower() in RUNNABLE:
            return "That's a program or script, and ARC never runs those. You can open its folder instead."
        return None

    def open(self, path: str) -> None:
        reason = self.can_open(path)
        if reason:
            raise ConnectorError("forbidden", reason)
        self.opener(os.path.realpath(path))

    # ---- move / rename --------------------------------------------------------------------------------
    def plan_move(self, src: str, dest_dir: str, new_name: str | None = None) -> Plan:
        real = self._check(src)
        name = (new_name or os.path.basename(real)).strip()
        if _BAD_NAME.search(name) or hidden_name(name):
            raise ConnectorError("invalid", "That name has characters Windows doesn't allow.")
        if new_name and os.path.isfile(real) and not os.path.splitext(name)[1]:
            name += os.path.splitext(real)[1]  # keep the extension unless a new one is given
        if not self.root_of(dest_dir) and not self.root_of(os.path.dirname(dest_dir)):
            raise ConnectorError("forbidden", "That destination is outside the folders you shared with ARC.")
        dst = os.path.join(dest_dir, name)
        if os.path.realpath(dst) == real:
            raise ConnectorError("invalid", "It's already there with that name.")
        if os.path.exists(dst):
            raise ConnectorError("conflict", f"Something called “{name}” is already there; ARC never overwrites.")
        if os.path.isdir(real) and (os.path.realpath(dest_dir) + os.sep).startswith(real + os.sep):
            raise ConnectorError("invalid", "A folder can't be moved inside itself.")
        made = []
        d = dest_dir
        while not os.path.isdir(d):
            made.append(d)
            d = os.path.dirname(d)
        self._check(d)
        return Plan([Move(real, dst)], list(reversed(made)))

    # ---- tidy -----------------------------------------------------------------------------------------
    def plan_tidy(self, folder: str, settle_s: float = 600) -> Plan:
        real = self._check(folder)
        if not os.path.isdir(real):
            raise ConnectorError("invalid", "That's not a folder.")
        now = time.time()
        moves, made = [], []
        for e in sorted(os.scandir(real), key=lambda e: e.name.lower()):
            if not e.is_file(follow_symlinks=False) or e.is_symlink() or hidden_name(e.name) or e.name.startswith(".") or e.name.lower() == "desktop.ini":
                continue
            if os.path.splitext(e.name)[1].lower() in PARTIAL or now - e.stat().st_mtime < settle_s:
                continue  # still downloading, or just arrived
            cat = category(e.name)
            dst_dir = os.path.join(real, cat)
            dst = os.path.join(dst_dir, e.name)
            if os.path.exists(dst):
                continue  # never overwrite; leave it where it is
            if not os.path.isdir(dst_dir) and dst_dir not in made:
                made.append(dst_dir)
            moves.append(Move(e.path, dst))
        return Plan(moves, made)

    # ---- doing and undoing ----------------------------------------------------------------------------
    def apply(self, plan: Plan) -> tuple[int, Callable[[], str]]:
        """Carry out a plan. Returns how many moved and an undo that puts them back."""
        made: list[str] = []
        done: list[Move] = []
        try:
            for d in plan.made_dirs:
                if not os.path.isdir(d):
                    os.makedirs(d, exist_ok=False)
                    made.append(d)
            for m in plan.moves:
                if not os.path.exists(m.src) or os.path.exists(m.dst):
                    continue  # changed since the preview; skip rather than guess
                os.rename(m.src, m.dst)  # same drive: an atomic rename; ARC never copies-and-deletes
                done.append(m)
        except OSError as e:
            self._revert(done, made)
            raise ConnectorError("failed", f"Windows refused the move ({e.strerror or e}). Nothing was changed.") from e

        def undo() -> str:
            for m in done:
                if not os.path.exists(m.dst):
                    raise ConnectorError("conflict", f"“{os.path.basename(m.dst)}” has moved since, so undo stopped to be safe.")
                if os.path.exists(m.src):
                    raise ConnectorError("conflict", f"Something new is now at “{os.path.basename(m.src)}”, so undo stopped to be safe.")
            self._revert(done, made)
            return f"Put {len(done)} item{'s' if len(done) != 1 else ''} back where {'they were' if len(done) != 1 else 'it was'}."

        return len(done), undo

    @staticmethod
    def _revert(done: list[Move], made: list[str]) -> None:
        for m in reversed(done):
            os.makedirs(os.path.dirname(m.src), exist_ok=True)
            os.rename(m.dst, m.src)
        for d in reversed(made):
            try:
                os.rmdir(d)  # only if it's empty again
            except OSError:
                pass
