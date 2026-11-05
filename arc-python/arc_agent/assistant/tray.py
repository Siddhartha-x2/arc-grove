"""A minimal Windows tray icon, menu, balloon messages and one global shortcut,
written directly against the Win32 API with ctypes (nothing installed).

The icon colour shows ARC's state; the tooltip names it. The shortcut is a
single RegisterHotKey registration (not a keyboard hook): if another app owns
the combination, registration fails and the conflict is reported."""

from __future__ import annotations

import ctypes
import queue
import sys
import threading
from ctypes import wintypes
from typing import Callable

if sys.platform == "win32":
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    shell32 = ctypes.WinDLL("shell32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)

LRESULT = ctypes.c_ssize_t
WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
WM_DESTROY, WM_CLOSE, WM_COMMAND, WM_HOTKEY, WM_APP = 0x0002, 0x0010, 0x0111, 0x0312, 0x8000
WM_LBUTTONUP, WM_RBUTTONUP, WM_CONTEXTMENU = 0x0202, 0x0205, 0x007B
WM_TRAY, WM_REFRESH, WM_RUN = WM_APP + 1, WM_APP + 2, WM_APP + 3
NIM_ADD, NIM_MODIFY, NIM_DELETE = 0, 1, 2
WM_TIMER, ICON_TIMER = 0x0113, 7
ICON_RETRY_MS, ICON_RETRIES = 2000, 60  # at sign-in the notification area may not be ready yet: keep trying for 2 minutes
NIF_MESSAGE, NIF_ICON, NIF_TIP, NIF_INFO = 0x1, 0x2, 0x4, 0x10
MF_STRING, MF_SEPARATOR, MF_GRAYED, MF_CHECKED = 0x0, 0x800, 0x1, 0x8
TPM_RETURNCMD, TPM_RIGHTBUTTON = 0x100, 0x2
MOD_ALT, MOD_CONTROL, MOD_SHIFT, MOD_WIN, MOD_NOREPEAT = 0x1, 0x2, 0x4, 0x8, 0x4000
HOTKEY_ID = 1

COLORS = {  # state -> status dot on the ARC mark (None = the plain mark)
    "idle": None, "wake": (92, 200, 178), "active": (92, 200, 178), "recording": (232, 99, 78),
    "processing": (231, 183, 90), "speaking": (242, 201, 160), "muted": (110, 103, 95), "error": (232, 99, 78),
    "offline": (110, 103, 95),
}


class WNDCLASSEXW(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.UINT), ("style", wintypes.UINT), ("lpfnWndProc", WNDPROC), ("cbClsExtra", ctypes.c_int),
                ("cbWndExtra", ctypes.c_int), ("hInstance", wintypes.HINSTANCE), ("hIcon", wintypes.HICON), ("hCursor", wintypes.HANDLE),
                ("hbrBackground", wintypes.HBRUSH), ("lpszMenuName", wintypes.LPCWSTR), ("lpszClassName", wintypes.LPCWSTR), ("hIconSm", wintypes.HICON)]


class NOTIFYICONDATAW(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.DWORD), ("hWnd", wintypes.HWND), ("uID", wintypes.UINT), ("uFlags", wintypes.UINT),
                ("uCallbackMessage", wintypes.UINT), ("hIcon", wintypes.HICON), ("szTip", wintypes.WCHAR * 128), ("dwState", wintypes.DWORD),
                ("dwStateMask", wintypes.DWORD), ("szInfo", wintypes.WCHAR * 256), ("uVersion", wintypes.UINT), ("szInfoTitle", wintypes.WCHAR * 64),
                ("dwInfoFlags", wintypes.DWORD), ("guidItem", ctypes.c_byte * 16), ("hBalloonIcon", wintypes.HICON)]


class ICONINFO(ctypes.Structure):
    _fields_ = [("fIcon", wintypes.BOOL), ("xHotspot", wintypes.DWORD), ("yHotspot", wintypes.DWORD), ("hbmMask", wintypes.HBITMAP), ("hbmColor", wintypes.HBITMAP)]


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG), ("biPlanes", wintypes.WORD),
                ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD), ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG),
                ("biYPelsPerMeter", wintypes.LONG), ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)]


class MSG(ctypes.Structure):
    _fields_ = [("hwnd", wintypes.HWND), ("message", wintypes.UINT), ("wParam", wintypes.WPARAM), ("lParam", wintypes.LPARAM),
                ("time", wintypes.DWORD), ("pt", wintypes.POINT)]


class POINT(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


if sys.platform == "win32":
    user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    user32.DefWindowProcW.restype = LRESULT
    user32.CreateWindowExW.restype = wintypes.HWND
    user32.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                                       ctypes.c_int, wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID]
    user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    user32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    user32.SendMessageW.restype = LRESULT
    user32.CreatePopupMenu.restype = wintypes.HMENU
    user32.AppendMenuW.argtypes = [wintypes.HMENU, wintypes.UINT, ctypes.c_size_t, wintypes.LPCWSTR]
    user32.TrackPopupMenu.argtypes = [wintypes.HMENU, wintypes.UINT, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.HWND, wintypes.LPVOID]
    user32.DestroyMenu.argtypes = [wintypes.HMENU]
    user32.MessageBoxW.argtypes = [wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.UINT]
    user32.RegisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.UINT, wintypes.UINT]
    user32.UnregisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.CreateIconIndirect.restype = wintypes.HICON
    user32.DestroyIcon.argtypes = [wintypes.HICON]
    user32.GetMessageW.argtypes = [ctypes.POINTER(MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]
    user32.DestroyWindow.argtypes = [wintypes.HWND]
    user32.SetForegroundWindow.argtypes = [wintypes.HWND]
    shell32.Shell_NotifyIconW.argtypes = [wintypes.DWORD, ctypes.POINTER(NOTIFYICONDATAW)]
    user32.SetTimer.argtypes = [wintypes.HWND, ctypes.c_size_t, wintypes.UINT, ctypes.c_void_p]
    user32.KillTimer.argtypes = [wintypes.HWND, ctypes.c_size_t]
    gdi32.CreateDIBSection.restype = wintypes.HBITMAP
    gdi32.CreateDIBSection.argtypes = [wintypes.HDC, ctypes.c_void_p, wintypes.UINT, ctypes.POINTER(ctypes.c_void_p), wintypes.HANDLE, wintypes.DWORD]
    gdi32.CreateBitmap.restype = wintypes.HBITMAP
    gdi32.CreateBitmap.argtypes = [ctypes.c_int, ctypes.c_int, wintypes.UINT, wintypes.UINT, ctypes.c_void_p]
    gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
    kernel32.GetModuleHandleW.restype = wintypes.HMODULE


def parse_hotkey(text: str) -> tuple[int, int]:
    """'ctrl+alt+a' -> (modifiers, virtual key). Needs at least one modifier."""
    parts = [p.strip().lower() for p in str(text).split("+") if p.strip()]
    mods = 0
    names = {"ctrl": MOD_CONTROL, "control": MOD_CONTROL, "alt": MOD_ALT, "shift": MOD_SHIFT, "win": MOD_WIN}
    for p in parts[:-1]:
        if p not in names:
            raise ValueError(f"Unknown modifier {p!r}.")
        mods |= names[p]
    if not parts or not mods:
        raise ValueError("Use a modifier and a key, for example ctrl+alt+a.")
    key = parts[-1]
    if len(key) == 1 and key.isalnum():
        vk = ord(key.upper())
    elif key == "space":
        vk = 0x20
    elif key.startswith("f") and key[1:].isdigit() and 1 <= int(key[1:]) <= 12:
        vk = 0x6F + int(key[1:])
    else:
        raise ValueError(f"Unsupported key {key!r}.")
    return mods, vk


def _make_icon(dot: tuple[int, int, int] | None) -> int:
    """The ARC mark (copper planet and ring) at the system's small-icon size, with an optional status dot."""
    from ..brand import render

    size = max(16, min(64, user32.GetSystemMetrics(49) or 16))  # SM_CXSMICON follows the display scale
    bmi = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), size, -size, 1, 32, 0, 0, 0, 0, 0, 0)
    bits = ctypes.c_void_p()
    color = gdi32.CreateDIBSection(None, ctypes.byref(bmi), 0, ctypes.byref(bits), None, 0)
    px = (ctypes.c_uint32 * (size * size)).from_address(bits.value)
    for i, (r, g, b, a) in enumerate(render(size, dot, ss=3)):
        # premultiplied BGRA for a smooth alpha edge
        px[i] = (a << 24) | ((r * a // 255) << 16) | ((g * a // 255) << 8) | (b * a // 255)
    mask = gdi32.CreateBitmap(size, size, 1, 1, (ctypes.c_byte * (((size + 15) // 16) * 2 * size))())  # rows are WORD-aligned
    info = ICONINFO(True, 0, 0, mask, color)
    icon = user32.CreateIconIndirect(ctypes.byref(info))
    gdi32.DeleteObject(mask)
    gdi32.DeleteObject(color)
    return icon


class Tray:
    """Runs a Win32 message loop on the calling thread (run()). Other threads
    talk to it only through set_state(), notify(), call() and stop()."""

    def __init__(self, title: str, menu: Callable[[], list[tuple[str, Callable[[], None] | None, dict]]],
                 on_hotkey: Callable[[], None] | None = None, hotkey: str | None = None, on_click: Callable[[], None] | None = None) -> None:
        self.title, self.menu, self.on_hotkey, self.hotkey, self.on_click = title, menu, on_hotkey, hotkey, on_click
        self.state = "idle"
        self.hwnd = None
        self.hotkey_ok: bool | None = None
        self.ready = threading.Event()
        self._icons: dict[str, int] = {}
        self._calls: "queue.Queue[Callable[[], None]]" = queue.Queue()
        self._actions: dict[int, Callable[[], None]] = {}
        self._proc = WNDPROC(self._wndproc)  # keep a reference for the lifetime of the window
        self._taskbar_created = 0
        self.icon_added = False
        self._icon_tries = 0

    # ---- thread-safe API ---------------------------------------------------
    def set_state(self, state: str, detail: str = "") -> None:
        self.state, self.detail = state, detail
        if self.hwnd:
            user32.PostMessageW(self.hwnd, WM_REFRESH, 0, 0)

    def call(self, fn: Callable[[], None]) -> None:
        """Run fn on the tray thread (for dialogs)."""
        self._calls.put(fn)
        if self.hwnd:
            user32.PostMessageW(self.hwnd, WM_RUN, 0, 0)

    def notify(self, title: str, text: str) -> None:
        self.call(lambda: self._balloon(title, text))

    def stop(self) -> None:
        if self.hwnd:
            user32.PostMessageW(self.hwnd, WM_CLOSE, 0, 0)

    # ---- tray thread ---------------------------------------------------------
    def _nid(self, flags: int) -> NOTIFYICONDATAW:
        nid = NOTIFYICONDATAW()
        nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
        nid.hWnd, nid.uID, nid.uFlags, nid.uCallbackMessage = self.hwnd, 1, flags, WM_TRAY
        nid.hIcon = self._icon(self.state)
        nid.szTip = f"{self.title}: {self.state}{(' - ' + self.detail) if getattr(self, 'detail', '') else ''}"[:127]
        return nid

    def _icon(self, state: str) -> int:
        if state not in self._icons:
            self._icons[state] = _make_icon(COLORS.get(state))
        return self._icons[state]

    def _balloon(self, title: str, text: str) -> None:
        nid = self._nid(NIF_INFO)
        nid.szInfoTitle, nid.szInfo, nid.dwInfoFlags = title[:63], text[:255], 0x1
        shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(nid))

    def _show_menu(self) -> None:
        items = self.menu()
        h = user32.CreatePopupMenu()
        self._actions = {}
        for i, (label, action, opts) in enumerate(items, start=100):
            if label == "-":
                user32.AppendMenuW(h, MF_SEPARATOR, 0, None)
                continue
            flags = MF_STRING | (MF_CHECKED if opts.get("checked") else 0) | (MF_GRAYED if action is None or opts.get("disabled") else 0)
            user32.AppendMenuW(h, flags, i, label)
            if action:
                self._actions[i] = action
        pt = POINT()
        user32.GetCursorPos(ctypes.byref(pt))
        user32.SetForegroundWindow(self.hwnd)
        cmd = user32.TrackPopupMenu(h, TPM_RETURNCMD | TPM_RIGHTBUTTON, pt.x, pt.y, 0, self.hwnd, None)
        user32.DestroyMenu(h)
        if cmd and cmd in self._actions:
            self._run(self._actions[cmd])

    def run_menu_item(self, label: str) -> bool:
        """Activate a menu item by label (used by tests and the console)."""
        for text, action, opts in self.menu():
            if text == label and action and not opts.get("disabled"):
                self._run(action)
                return True
        return False

    @staticmethod
    def _run(fn: Callable[[], None]) -> None:
        try:
            fn()
        except Exception as e:  # a failing action never takes the tray down
            print(f"ARC tray action failed: {e}", file=sys.stderr)

    def _wndproc(self, hwnd, msg, wparam, lparam):  # type: ignore[no-untyped-def]
        try:
            if msg == WM_TRAY:
                if lparam in (WM_RBUTTONUP, WM_CONTEXTMENU):
                    self._show_menu()
                elif lparam == WM_LBUTTONUP and self.on_click:
                    self._run(self.on_click)
                return 0
            if msg == WM_HOTKEY and wparam == HOTKEY_ID and self.on_hotkey:
                self._run(self.on_hotkey)
                return 0
            if msg == WM_REFRESH:
                shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(self._nid(NIF_ICON | NIF_TIP)))
                return 0
            if msg == WM_RUN:
                while not self._calls.empty():
                    self._run(self._calls.get_nowait())
                return 0
            if msg == self._taskbar_created and self._taskbar_created:
                self._add_icon()  # Explorer (re)started: put the icon back
                return 0
            if msg == WM_TIMER and wparam == ICON_TIMER:
                self._icon_tries += 1
                if self._add_icon() or self._icon_tries >= ICON_RETRIES:
                    user32.KillTimer(hwnd, ICON_TIMER)
                return 0
            if msg == WM_CLOSE:
                user32.DestroyWindow(hwnd)
                return 0
            if msg == WM_DESTROY:
                shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(self._nid(0)))
                if self.hotkey_ok:
                    user32.UnregisterHotKey(hwnd, HOTKEY_ID)
                user32.PostQuitMessage(0)
                return 0
        except Exception as e:
            print(f"ARC tray error: {e}", file=sys.stderr)
        return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

    def _add_icon(self) -> bool:
        """Add the tray icon; True once Windows accepted it. Adding twice is harmless (it is then modified)."""
        ok = bool(shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(self._nid(NIF_MESSAGE | NIF_ICON | NIF_TIP))))
        if not ok:
            ok = bool(shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(self._nid(NIF_MESSAGE | NIF_ICON | NIF_TIP))))
        self.icon_added = ok
        return ok

    def run(self) -> None:
        if sys.platform != "win32":
            raise RuntimeError("The ARC tray needs Windows.")
        hinst = kernel32.GetModuleHandleW(None)
        cls = f"ArcTray{id(self)}"
        wc = WNDCLASSEXW(ctypes.sizeof(WNDCLASSEXW), 0, self._proc, 0, 0, hinst, None, None, None, None, cls, None)
        user32.RegisterClassExW(ctypes.byref(wc))
        self.hwnd = user32.CreateWindowExW(0, cls, self.title, 0, 0, 0, 0, 0, None, None, hinst, None)
        self._taskbar_created = user32.RegisterWindowMessageW("TaskbarCreated")
        self._icon_tries = 0
        if not self._add_icon():  # e.g. started at sign-in before the taskbar's notification area was ready
            user32.SetTimer(self.hwnd, ICON_TIMER, ICON_RETRY_MS, None)
        if self.hotkey and self.on_hotkey:
            mods, vk = parse_hotkey(self.hotkey)
            self.hotkey_ok = bool(user32.RegisterHotKey(self.hwnd, HOTKEY_ID, mods | MOD_NOREPEAT, vk))
            if not self.hotkey_ok:  # another app owns it: report, never override or fall back silently
                self._balloon("ARC shortcut unavailable", f"{self.hotkey} is used by another app. Choose another shortcut in ARC settings.")
        self.ready.set()
        msg = MSG()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))
        for icon in self._icons.values():
            user32.DestroyIcon(icon)
        self._icons.clear()
        self.hwnd = None

    def confirm_dialog(self, title: str, text: str) -> bool:
        """A visible Yes/No dialog (call on the tray thread via call())."""
        return user32.MessageBoxW(self.hwnd, text, title, 0x4 | 0x20 | 0x10000 | 0x40000) == 6  # YESNO|QUESTION|SETFOREGROUND|TOPMOST -> IDYES
