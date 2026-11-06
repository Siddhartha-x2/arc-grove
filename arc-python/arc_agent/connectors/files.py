"""Read-only files connector (ported from arc/connectors/files.mjs): only
folders the owner shares, only small text files. Never writes, moves or
deletes. Secret-looking files and tool folders are invisible, links and
junctions are not followed, and real paths are checked so nothing outside a
shared folder can be read."""

from __future__ import annotations

import json
import os
import re
from collections import deque
from datetime import datetime
from pathlib import Path
from typing import Any, Iterator

from . import Capability, ConnectorError

TEXT = {".txt", ".md", ".markdown", ".json", ".csv", ".log", ".js", ".mjs", ".ts", ".tsx", ".jsx", ".py", ".java", ".c", ".cpp", ".h", ".html", ".css", ".yml", ".yaml", ".sql"}
HIDDEN = [re.compile(p, re.I) for p in (r"^\.env", r"\.(pem|key|pfx|p12|dpapi|kdbx|crt|cer)$", r"^id_(rsa|ed25519|ecdsa)", r"credential", r"secret", r"password", r"token")]
SKIP_DIRS = {".git", "node_modules", ".wrangler", ".next", "dist", ".local-speech", "secrets", "$recycle.bin", "appdata", "__pycache__", ".venv",
             # code libraries and build output: thousands of files nobody means when they ask for "my notes"
             "venv", "site-packages", "dist-packages", "bower_components", "__pypackages__", "target", "build", "out", ".gradle"}
MAX_BYTES = 64 * 1024
_WORDS = re.compile(r"[^\W_]{2,}", re.U)
_FILLER = {"file", "files", "my", "the", "notes", "summarize", "summarise", "find", "open", "read"}


def hidden_name(name: str) -> bool:
    return any(r.search(name) for r in HIDDEN)


def _words(s: str) -> list[str]:
    return [w.lower() for w in _WORDS.findall(s)]


def _linkish(entry: os.DirEntry) -> bool:
    return entry.is_symlink() or (hasattr(entry, "is_junction") and entry.is_junction())


class FilesConnector:
    name = "files"
    capabilities = (
        Capability("files.find", "approved folders, read-only", "read"),
        Capability("files.summarize", "approved folders, read-only", "read"),
    )

    def __init__(self, data_dir: Path) -> None:
        self.file = data_dir / "folders.json"

    def folders(self) -> list[str]:
        try:
            data = json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            return []
        return [d for d in data if isinstance(d, str) and os.path.isabs(d) and os.path.isdir(d)] if isinstance(data, list) else []

    def status(self) -> dict[str, Any]:
        r = self.folders()
        return {"state": "connected", "folders": len(r)} if r else {"state": "not-connected", "message": "No folders shared with ARC yet."}

    def _walk(self, root: str, any_type: bool = False, dirs: bool = False, cap: int = 5000) -> Iterator[str]:
        """Files (text only unless `any_type`) and, with `dirs`, folders under a shared root; breadth first."""
        queue: deque[tuple[str, int]] = deque([(root, 0)])
        visited = 0
        while queue and visited < cap:
            folder, depth = queue.popleft()
            try:
                entries = list(os.scandir(folder))
            except OSError:
                continue
            for e in entries:
                visited += 1
                if visited > cap:
                    return
                if hidden_name(e.name) or _linkish(e):
                    continue
                if e.is_dir(follow_symlinks=False):
                    if e.name.lower() not in SKIP_DIRS and not e.name.startswith("."):
                        if dirs:
                            yield e.path
                        if depth < (6 if any_type else 4):
                            queue.append((e.path, depth + 1))
                elif e.is_file(follow_symlinks=False) and (any_type or os.path.splitext(e.name)[1].lower() in TEXT):
                    yield e.path

    def search(self, query: str, limit: int = 10, any_type: bool = False, dirs: bool = False) -> list[dict[str, Any]]:
        q = [w for w in _words(query) if w not in _FILLER]
        if not q:
            return []
        hits = []
        for root in self.folders():
            for full in self._walk(root, any_type, dirs, 40000 if (any_type or dirs) else 5000):
                name = _words(os.path.splitext(os.path.basename(full))[0])
                score = sum(1 for w in q if w in name)
                if score:
                    hits.append((score, full, root))
        hits.sort(key=lambda h: (-h[0], len(h[1])))
        out = []
        for score, full, root in hits[:limit]:
            st = os.stat(full)
            out.append({
                "dir": os.path.isdir(full),
                "root": root,
                "name": os.path.basename(full),
                "relative": os.path.relpath(full, root),
                "full": full,
                "score": score,
                "size": st.st_size,
                "modified": datetime.fromtimestamp(st.st_mtime).date().isoformat(),
            })
        return out

    def _within(self, root: str, real: str) -> bool:
        rel = os.path.relpath(real, os.path.realpath(root))
        return bool(rel) and rel != "." and not rel.startswith("..") and not os.path.isabs(rel)

    def read(self, full: str) -> str:
        real = os.path.realpath(full)
        if not any(self._within(r, real) for r in self.folders()):
            raise ConnectorError("forbidden", "That file is outside the folders you shared with ARC.")
        if hidden_name(os.path.basename(real)) or os.path.splitext(real)[1].lower() not in TEXT:
            raise ConnectorError("forbidden", "ARC only reads text files and never secret-looking files.")
        if os.path.getsize(real) > MAX_BYTES:
            raise ConnectorError("invalid", "That file is larger than 64 KB; ARC reads only small text files.")
        with open(real, encoding="utf-8", errors="replace") as f:
            return f.read()

    def _save(self, items: list[str]) -> list[str]:
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(items, indent=2), "utf-8")
        tmp.replace(self.file)
        return items

    def allow(self, folder: str) -> list[str]:
        full = os.path.abspath(str(folder or ""))
        if not os.path.isdir(full):
            raise ValueError("Use an existing folder.")
        drive_root = os.path.dirname(full.rstrip("\\/")) == full.rstrip("\\/") or full == os.path.splitdrive(full)[0] + os.sep
        if drive_root or re.search(r"\\(windows|program files[^\\]*|appdata)(\\|$)", full, re.I):
            raise ValueError("Share a specific folder, not a drive root or a system folder.")
        return self._save(list(dict.fromkeys([*self.folders(), full])))

    def deny(self, folder: str) -> list[str]:
        full = os.path.abspath(str(folder or ""))
        return self._save([d for d in self.folders() if d != full])
