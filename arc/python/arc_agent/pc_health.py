"""How the laptop is doing: CPU, memory, disk, battery, uptime, internet, and the apps using the most.

Read-only and local: built-in Windows functions through ctypes (no extra packages), no shell, nothing is closed or
changed. Process names are shown without their folders. Warnings are raised only for things worth acting on.
"""

from __future__ import annotations

import ctypes
import os
import socket
import sys
import time
from ctypes import wintypes as w
from dataclasses import dataclass, field
from typing import Any, Callable


@dataclass
class Snapshot:
    cpu_pct: float | None = None
    mem_used_gb: float | None = None
    mem_total_gb: float | None = None
    disk_free_gb: float | None = None
    disk_total_gb: float | None = None
    battery_pct: int | None = None
    plugged: bool | None = None
    uptime_h: float | None = None
    online: bool | None = None
    top_cpu: list[tuple[str, float]] = field(default_factory=list)  # (app, % of all CPU)
    top_mem: list[tuple[str, float]] = field(default_factory=list)  # (app, GB)


# ---- Windows readers ------------------------------------------------------------------------------------
class _MemStatus(ctypes.Structure):
    _fields_ = [("dwLength", w.DWORD), ("dwMemoryLoad", w.DWORD), ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong), ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong), ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]


class _Power(ctypes.Structure):
    _fields_ = [("ACLineStatus", ctypes.c_ubyte), ("BatteryFlag", ctypes.c_ubyte), ("BatteryLifePercent", ctypes.c_ubyte),
                ("SystemStatusFlag", ctypes.c_ubyte), ("BatteryLifeTime", w.DWORD), ("BatteryFullLifeTime", w.DWORD)]


class _Counters(ctypes.Structure):
    _fields_ = [("cb", w.DWORD), ("PageFaultCount", w.DWORD), ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t), ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t), ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]


def _ft(f: w.FILETIME) -> int:
    return (f.dwHighDateTime << 32) | f.dwLowDateTime


def _system_times() -> tuple[int, int]:
    """(idle, total) CPU time across all cores."""
    idle, kern, user = w.FILETIME(), w.FILETIME(), w.FILETIME()
    ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kern), ctypes.byref(user))  # type: ignore[attr-defined]
    return _ft(idle), _ft(kern) + _ft(user)  # kernel time includes idle


def _processes() -> dict[int, tuple[str, int, int]]:
    """pid -> (app name, CPU time, working set bytes) for processes this user can see."""
    k32, psapi = ctypes.windll.kernel32, ctypes.windll.psapi  # type: ignore[attr-defined]
    arr = (w.DWORD * 4096)()
    needed = w.DWORD()
    if not psapi.EnumProcesses(ctypes.byref(arr), ctypes.sizeof(arr), ctypes.byref(needed)):
        return {}
    out = {}
    for pid in arr[: needed.value // ctypes.sizeof(w.DWORD)]:
        if not pid:
            continue
        h = k32.OpenProcess(0x1000 | 0x0010, False, pid)  # QUERY_LIMITED_INFORMATION | VM_READ
        if not h:
            h = k32.OpenProcess(0x1000, False, pid)
        if not h:
            continue
        try:
            buf = ctypes.create_unicode_buffer(1024)
            size = w.DWORD(1024)
            name = os.path.basename(buf.value) if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)) else ""
            c, e, kt, ut = w.FILETIME(), w.FILETIME(), w.FILETIME(), w.FILETIME()
            cpu = _ft(kt) + _ft(ut) if k32.GetProcessTimes(h, ctypes.byref(c), ctypes.byref(e), ctypes.byref(kt), ctypes.byref(ut)) else 0
            mc = _Counters()
            mc.cb = ctypes.sizeof(_Counters)
            mem = mc.WorkingSetSize if psapi.GetProcessMemoryInfo(h, ctypes.byref(mc), mc.cb) else 0
            if name:
                out[pid] = (name, cpu, mem)
        finally:
            k32.CloseHandle(h)
    return out


def _label(exe: str) -> str:
    base = exe[:-4] if exe.lower().endswith(".exe") else exe
    return {"msedge": "Microsoft Edge", "chrome": "Chrome", "brave": "Brave", "opera": "Opera", "code": "VS Code", "explorer": "File Explorer",
            "msmpeng": "Windows Defender", "lm studio": "LM Studio", "python": "Python", "pythonw": "Python", "node": "Node.js",
            "searchhost": "Windows Search", "dwm": "Desktop Window Manager", "teams": "Teams", "discord": "Discord", "spotify": "Spotify",
            "valorant-win64-shipping": "VALORANT", "riotclientservices": "Riot Client", "idea64": "IntelliJ IDEA", "cursor": "Cursor",
            "llama-server": "LM Studio model (Qwen)", "lms": "LM Studio", "msedgewebview2": "app web views (Edge WebView2)",
            "whisper-server": "Speech recognition", "arc": "ARC"}.get(base.lower(), base)


class _Skip(Exception):
    pass


def _online(timeout: float = 1.5) -> bool:
    for host in (("1.1.1.1", 443), ("8.8.8.8", 443)):
        try:
            with socket.create_connection(host, timeout=timeout):
                return True
        except OSError:
            continue
    return False


def read(sample_s: float = 0.6, online: Callable[[], bool | None] = _online, apps: bool = True) -> Snapshot:
    """A snapshot of this PC (Windows); fields it can't read stay None. apps=False skips CPU sampling and the
    per-app lists (the quick check the briefing uses for warnings)."""
    s = Snapshot()
    if sys.platform != "win32":
        return s
    k32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    try:
        if not apps:
            raise _Skip
        i0, t0 = _system_times()
        p0 = _processes()
        time.sleep(sample_s)
        i1, t1 = _system_times()
        p1 = _processes()
        total = max(1, t1 - t0)
        s.cpu_pct = round(100 * (1 - (i1 - i0) / total), 1)
        per_app: dict[str, float] = {}
        mem_app: dict[str, float] = {}
        for pid, (name, cpu, mem) in p1.items():
            label = _label(name)
            if pid in p0 and p0[pid][0] == name:
                per_app[label] = per_app.get(label, 0.0) + max(0, cpu - p0[pid][1]) / total * 100
            mem_app[label] = mem_app.get(label, 0.0) + mem / 1024**3
        skip = {"System Idle Process", "Idle", "System", "Registry", "Memory Compression"}
        s.top_cpu = [(n, round(v, 1)) for n, v in sorted(per_app.items(), key=lambda x: -x[1]) if n not in skip and v >= 1][:3]
        s.top_mem = [(n, round(v, 1)) for n, v in sorted(mem_app.items(), key=lambda x: -x[1]) if n not in skip and v >= 0.1][:3]
    except (OSError, AttributeError, _Skip):
        pass
    m = _MemStatus()
    m.dwLength = ctypes.sizeof(_MemStatus)
    if k32.GlobalMemoryStatusEx(ctypes.byref(m)):
        s.mem_total_gb = round(m.ullTotalPhys / 1024**3, 1)
        s.mem_used_gb = round((m.ullTotalPhys - m.ullAvailPhys) / 1024**3, 1)
    free, total_b = ctypes.c_ulonglong(), ctypes.c_ulonglong()
    drive = os.environ.get("SystemDrive", "C:") + "\\"
    if k32.GetDiskFreeSpaceExW(drive, ctypes.byref(free), ctypes.byref(total_b), None):
        s.disk_free_gb, s.disk_total_gb = round(free.value / 1024**3, 1), round(total_b.value / 1024**3, 1)
    pw = _Power()
    if k32.GetSystemPowerStatus(ctypes.byref(pw)) and pw.BatteryFlag != 128 and pw.BatteryLifePercent != 255:
        s.battery_pct, s.plugged = int(pw.BatteryLifePercent), pw.ACLineStatus == 1
    k32.GetTickCount64.restype = ctypes.c_ulonglong
    s.uptime_h = round(k32.GetTickCount64() / 3_600_000, 1)
    s.online = online()
    return s


# ---- words ----------------------------------------------------------------------------------------------
def warnings(s: Snapshot) -> list[str]:
    """Only what's worth acting on."""
    out = []
    if s.disk_free_gb is not None and s.disk_total_gb and (s.disk_free_gb < 10 or s.disk_free_gb / s.disk_total_gb < 0.08):
        out.append(f"only {s.disk_free_gb:g} GB free on your system drive")
    if s.battery_pct is not None and s.plugged is False and s.battery_pct <= 20:
        out.append(f"battery at {s.battery_pct}% and not charging")
    if s.mem_used_gb and s.mem_total_gb and s.mem_used_gb / s.mem_total_gb >= 0.92:
        out.append(f"memory almost full ({s.mem_used_gb:g} of {s.mem_total_gb:g} GB)")
    if s.uptime_h is not None and s.uptime_h >= 24 * 7:
        out.append(f"not restarted for {int(s.uptime_h // 24)} days")
    if s.online is False:
        out.append("no internet connection")
    return out


def describe(s: Snapshot) -> str:
    parts = []
    if s.cpu_pct is not None:
        parts.append(f"CPU {s.cpu_pct:.0f}%")
    if s.mem_used_gb is not None and s.mem_total_gb:
        parts.append(f"memory {s.mem_used_gb:g} of {s.mem_total_gb:g} GB used")
    if s.disk_free_gb is not None and s.disk_total_gb:
        parts.append(f"{s.disk_free_gb:g} GB free of {s.disk_total_gb:g} GB on the system drive")
    if s.battery_pct is not None:
        parts.append(f"battery {s.battery_pct}%{' (charging)' if s.plugged else ' (on battery)'}")
    if s.uptime_h is not None:
        parts.append(f"on for {s.uptime_h:g} hours" if s.uptime_h < 48 else f"on for {s.uptime_h / 24:.0f} days")
    if s.online is not None:
        parts.append("internet OK" if s.online else "no internet")
    text = "Your laptop: " + "; ".join(parts) + "." if parts else "I couldn't read this PC's status."
    if s.top_cpu:
        text += "\nUsing the most CPU: " + ", ".join(f"{n} ({v:g}%)" for n, v in s.top_cpu) + "."
    if s.top_mem:
        text += "\nUsing the most memory: " + ", ".join(f"{n} ({v:g} GB)" for n, v in s.top_mem) + "."
    warn = warnings(s)
    text += ("\nWorth a look: " + "; ".join(warn) + "." if warn else "\nNothing needs attention.")
    return text


def health_line(s: Snapshot) -> str | None:
    warn = warnings(s)
    return "Laptop: " + "; ".join(warn) + "." if warn else None


def as_dict(s: Snapshot) -> dict[str, Any]:
    return {k: getattr(s, k) for k in s.__dataclass_fields__}
