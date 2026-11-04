"""Connector credentials, protected at rest with Windows DPAPI (CurrentUser)
through the Windows API directly. Secrets never go into logs or prompts."""

from __future__ import annotations

import ctypes
import re
import sys
from pathlib import Path

_ENTROPY = b"ARC.Python.Credentials.v1"
_NAME = re.compile(r"^[a-z][a-z0-9-]{0,40}$")


class _Blob(ctypes.Structure):
    _fields_ = [("cbData", ctypes.c_uint32), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _blob(data: bytes) -> _Blob:
    buf = ctypes.create_string_buffer(data, len(data))
    return _Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))


def _dpapi(data: bytes, protect: bool) -> bytes:
    crypt32 = ctypes.windll.crypt32  # type: ignore[attr-defined]
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    src, ent, out = _blob(data), _blob(_ENTROPY), _Blob()
    fn = crypt32.CryptProtectData if protect else crypt32.CryptUnprotectData
    ok = fn(ctypes.byref(src), None, ctypes.byref(ent), None, None, 0x1, ctypes.byref(out))  # UI_FORBIDDEN
    if not ok:
        raise OSError("Windows credential protection failed.")
    try:
        return ctypes.string_at(out.pbData, out.cbData)
    finally:
        kernel32.LocalFree(out.pbData)


class SecretStore:
    def __init__(self, data_dir: Path, protect: bool | None = None) -> None:
        self.folder = data_dir / "credentials"
        self.protect = sys.platform == "win32" if protect is None else protect
        if self.protect and sys.platform != "win32":
            raise OSError("DPAPI protection needs Windows.")

    def _file(self, name: str) -> Path:
        if not _NAME.match(name):
            raise ValueError("Invalid secret name.")
        return self.folder / (name + (".dpapi" if self.protect else ".secret"))

    def set(self, name: str, value: str) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        raw = value.encode()
        path = self._file(name)
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_bytes(_dpapi(raw, True) if self.protect else raw)
        tmp.replace(path)

    def get(self, name: str) -> str | None:
        path = self._file(name)
        if not path.exists():
            return None
        raw = path.read_bytes()
        return (_dpapi(raw, False) if self.protect else raw).decode()

    def remove(self, name: str) -> None:
        self._file(name).unlink(missing_ok=True)
