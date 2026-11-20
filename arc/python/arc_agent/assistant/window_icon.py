"""Give ARC's browser app window ARC's own taskbar icon.

Edge and Chrome open `--app` windows under their own taskbar identity (for example `MSEdge.127.0.0.1_/ui`) with no
icon set, so Windows shows a placeholder letter. Once the window appears, this sets ARC's mark as the window icon,
gives the window ARC's own taskbar identity with the same icon, and a relaunch command that opens ARC again.

It only touches windows titled "ARC" whose identity says they show ARC's local page. It reads no page content and
changes nothing else. Off Windows, it does nothing.
"""

from __future__ import annotations

import ctypes
import sys
import threading
import time
import uuid
from pathlib import Path

APP_ID = "ARC.PersonalAssistant.Window"
ICON = Path(__file__).resolve().parents[1] / "ui" / "favicon.ico"


def relaunch_command() -> str:
    exe = Path(sys.executable)
    if exe.name.lower() == "python.exe":
        exe = exe.with_name("pythonw.exe")
    root = str(Path(__file__).resolve().parents[2])
    boot = f"import sys,runpy;sys.path.insert(0,r'{root}');sys.argv=['arc','window'];runpy.run_module('arc_agent.cli',run_name='__main__')"
    return f'"{exe}" -c "{boot}"'


if sys.platform == "win32":
    from ctypes import wintypes as w

    class _GUID(ctypes.Structure):
        _fields_ = [("a", ctypes.c_uint32), ("b", ctypes.c_uint16), ("c", ctypes.c_uint16), ("d", ctypes.c_ubyte * 8)]

    def _guid(s: str) -> _GUID:
        u = uuid.UUID(s)
        g = _GUID(u.fields[0], u.fields[1], u.fields[2])
        g.d[:] = list(u.bytes[8:])
        return g

    class _PKEY(ctypes.Structure):
        _fields_ = [("fmtid", _GUID), ("pid", w.DWORD)]

    class _PROPVARIANT(ctypes.Structure):
        _fields_ = [("vt", ctypes.c_ushort), ("r1", ctypes.c_ushort), ("r2", ctypes.c_ushort), ("r3", ctypes.c_ushort),
                    ("p", ctypes.c_void_p), ("p2", ctypes.c_void_p)]

    _AUM = "{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}"
    _IID_STORE = "{886d8eeb-8cf2-4446-8d02-cdba1dbdcf99}"
    _VT_LPWSTR, _VT_EMPTY = 31, 0
    _PID_ID, _PID_CMD, _PID_ICON, _PID_NAME = 5, 2, 3, 4

    def _store(hwnd: int):  # IPropertyStore* and its vtable
        user32 = ctypes.windll.user32  # noqa: F841  (loaded for the caller)
        store = ctypes.c_void_p()
        hr = ctypes.windll.shell32.SHGetPropertyStoreForWindow(w.HWND(hwnd), ctypes.byref(_guid(_IID_STORE)), ctypes.byref(store))
        if hr != 0 or not store:
            return None, None
        vt = ctypes.cast(ctypes.cast(store, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))
        return store, vt

    def _get(store, vt, pid: int) -> str | None:
        fn = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.POINTER(_PKEY), ctypes.POINTER(_PROPVARIANT))(vt[5])
        pv = _PROPVARIANT()
        if fn(store, ctypes.byref(_PKEY(_guid(_AUM), pid)), ctypes.byref(pv)) != 0:
            return None
        value = ctypes.wstring_at(pv.p) if pv.vt == _VT_LPWSTR and pv.p else None
        ctypes.windll.ole32.PropVariantClear(ctypes.byref(pv))
        return value

    def _set(store, vt, pid: int, value: str) -> None:
        fn = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.POINTER(_PKEY), ctypes.POINTER(_PROPVARIANT))(vt[6])
        buf = ctypes.create_unicode_buffer(value)
        pv = _PROPVARIANT(_VT_LPWSTR, 0, 0, 0, ctypes.cast(buf, ctypes.c_void_p), None)
        fn(store, ctypes.byref(_PKEY(_guid(_AUM), pid)), ctypes.byref(pv))

    def _release(store, vt) -> None:
        ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vt[2])(store)

    def arc_windows() -> list[int]:
        """Visible top-level windows titled "ARC" showing ARC's local page (by their taskbar identity)."""
        user32 = ctypes.windll.user32
        found: list[int] = []
        proc = ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)

        def cb(h, _):
            buf = ctypes.create_unicode_buffer(64)
            user32.GetWindowTextW(h, buf, 64)
            if buf.value == "ARC" and user32.IsWindowVisible(h):
                store, vt = _store(h)
                if store:
                    ident = _get(store, vt, _PID_ID) or ""
                    _release(store, vt)
                    if ident == APP_ID or "127.0.0.1_/ui" in ident:
                        found.append(int(h))
            return True

        user32.EnumWindows(proc(cb), 0)
        return found

    def brand(hwnd: int, icon: Path = ICON) -> bool:
        user32 = ctypes.windll.user32
        user32.LoadImageW.restype = w.HANDLE
        big = user32.LoadImageW(None, str(icon), 1, user32.GetSystemMetrics(11), user32.GetSystemMetrics(12), 0x10)
        small = user32.LoadImageW(None, str(icon), 1, user32.GetSystemMetrics(49), user32.GetSystemMetrics(50), 0x10)
        if big:
            user32.SendMessageW(w.HWND(hwnd), 0x80, 1, w.LPARAM(big))
        if small:
            user32.SendMessageW(w.HWND(hwnd), 0x80, 0, w.LPARAM(small))
        store, vt = _store(hwnd)
        if not store:
            return bool(big)
        try:
            if _get(store, vt, _PID_ID) != APP_ID:
                _set(store, vt, _PID_CMD, relaunch_command())
                _set(store, vt, _PID_NAME, "ARC")
                _set(store, vt, _PID_ICON, str(icon))
                _set(store, vt, _PID_ID, APP_ID)  # set last: a new identity makes the taskbar re-read the icon
                ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p)(vt[7])(store)
        finally:
            _release(store, vt)
        return True

    def _watch(seconds: float) -> None:
        ctypes.windll.ole32.CoInitialize(None)
        deadline = time.monotonic() + seconds
        done: set[int] = set()
        while time.monotonic() < deadline:
            for h in arc_windows():
                if h not in done or time.monotonic() > deadline - seconds / 2:  # the browser may reset its icon once the page loads
                    try:
                        brand(h)
                        done.add(h)
                    except OSError:
                        pass
            time.sleep(0.5)

else:  # pragma: no cover - other platforms have no taskbar identity to fix

    def arc_windows() -> list[int]:
        return []

    def brand(hwnd: int, icon: Path = ICON) -> bool:
        return False

    def _watch(seconds: float) -> None:
        return None


def brand_soon(seconds: float = 12.0, background: bool = True) -> None:
    """Brand the ARC window as soon as it appears (call right after launching it)."""
    if not ICON.is_file():
        return
    if background:
        threading.Thread(target=_watch, args=(seconds,), daemon=True, name="arc-window-icon").start()
    else:
        _watch(seconds)
