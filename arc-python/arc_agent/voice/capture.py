"""Windows push-to-talk capture and one global shortcut (ported from
arc/voice/windows-audio.mjs). A small C# helper compiled by Windows
PowerShell's built-in Add-Type (nothing installed). The microphone is open only
between start and stop (max 30 s); audio stays in memory and comes back as
16 kHz mono 16-bit PCM. The shortcut mode registers exactly one combination
with RegisterHotKey; it is not a keyboard hook and sees no other keys."""

from __future__ import annotations

import base64
import os
import subprocess
import threading
from typing import Callable

from . import VoiceError, wav_from_pcm

CSHARP = r"""
using System; using System.IO; using System.Threading; using System.Runtime.InteropServices;
public static class ArcAudio {
  [StructLayout(LayoutKind.Sequential)] public struct WAVEFORMATEX { public ushort wFormatTag; public ushort nChannels; public uint nSamplesPerSec; public uint nAvgBytesPerSec; public ushort nBlockAlign; public ushort wBitsPerSample; public ushort cbSize; }
  [StructLayout(LayoutKind.Sequential)] public struct WAVEHDR { public IntPtr lpData; public uint dwBufferLength; public uint dwBytesRecorded; public IntPtr dwUser; public uint dwFlags; public uint dwLoops; public IntPtr lpNext; public IntPtr reserved; }
  [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y; }
  [DllImport("winmm.dll")] static extern int waveInOpen(out IntPtr h, int dev, ref WAVEFORMATEX f, IntPtr cb, IntPtr inst, int flags);
  [DllImport("winmm.dll")] static extern int waveInPrepareHeader(IntPtr h, IntPtr hdr, int size);
  [DllImport("winmm.dll")] static extern int waveInUnprepareHeader(IntPtr h, IntPtr hdr, int size);
  [DllImport("winmm.dll")] static extern int waveInAddBuffer(IntPtr h, IntPtr hdr, int size);
  [DllImport("winmm.dll")] static extern int waveInStart(IntPtr h);
  [DllImport("winmm.dll")] static extern int waveInReset(IntPtr h);
  [DllImport("winmm.dll")] static extern int waveInClose(IntPtr h);
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint min, uint max);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint msg, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  static volatile bool stop = false;
  public static string Record(int maxMs) {
    var f = new WAVEFORMATEX { wFormatTag = 1, nChannels = 1, nSamplesPerSec = 16000, nAvgBytesPerSec = 32000, nBlockAlign = 2, wBitsPerSample = 16, cbSize = 0 };
    IntPtr h;
    if (waveInOpen(out h, -1, ref f, IntPtr.Zero, IntPtr.Zero, 0) != 0) throw new Exception("No microphone is available.");
    int bytes = maxMs * 32;
    IntPtr data = Marshal.AllocHGlobal(bytes);
    var hdr = new WAVEHDR { lpData = data, dwBufferLength = (uint)bytes };
    int size = Marshal.SizeOf(typeof(WAVEHDR));
    IntPtr p = Marshal.AllocHGlobal(size);
    try {
      Marshal.StructureToPtr(hdr, p, false);
      waveInPrepareHeader(h, p, size); waveInAddBuffer(h, p, size);
      new Thread(() => { try { while (Console.In.ReadLine() != null) { stop = true; return; } stop = true; } catch { stop = true; } }) { IsBackground = true }.Start();
      waveInStart(h);
      Console.Out.WriteLine("recording"); Console.Out.Flush();
      var watch = System.Diagnostics.Stopwatch.StartNew();
      while (!stop && watch.ElapsedMilliseconds < maxMs) {
        if ((((WAVEHDR)Marshal.PtrToStructure(p, typeof(WAVEHDR))).dwFlags & 1) != 0) break;
        Thread.Sleep(20);
      }
      waveInReset(h);
      var done = (WAVEHDR)Marshal.PtrToStructure(p, typeof(WAVEHDR));
      var pcm = new byte[done.dwBytesRecorded];
      Marshal.Copy(data, pcm, 0, pcm.Length);
      waveInUnprepareHeader(h, p, size);
      return Convert.ToBase64String(pcm);
    } finally { waveInClose(h); Marshal.FreeHGlobal(p); Marshal.FreeHGlobal(data); }
  }
  public static void Hotkey(uint mods, uint vk) {
    if (!RegisterHotKey(IntPtr.Zero, 1, mods | 0x4000, vk)) throw new Exception("taken");
    uint thread = GetCurrentThreadId();
    new Thread(() => { try { while (Console.In.ReadLine() != null) { } } catch { } PostThreadMessage(thread, 0x0012, IntPtr.Zero, IntPtr.Zero); }) { IsBackground = true }.Start();
    Console.Out.WriteLine("ready"); Console.Out.Flush();
    MSG m;
    try { while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) if (m.message == 0x0312) { Console.Out.WriteLine("hotkey"); Console.Out.Flush(); } }
    finally { UnregisterHotKey(IntPtr.Zero, 1); }
  }
}
"""
# Shortcuts tried in order; the first one free on this PC is used.
SHORTCUTS = {
    "ctrl+alt+space": (0x0001 | 0x0002, 0x20),
    "ctrl+alt+a": (0x0001 | 0x0002, 0x41),
    "ctrl+shift+space": (0x0002 | 0x0004, 0x20),
    "ctrl+alt+j": (0x0001 | 0x0002, 0x4A),
}


def _script(mode: str, max_ms: int = 30000, shortcut: str = "ctrl+alt+space") -> str:
    if mode == "check":
        call = "[Console]::Out.WriteLine('ok')"
    elif mode == "record":
        call = f"[Console]::Out.WriteLine('pcm:' + [ArcAudio]::Record({int(max_ms)}))"
    else:
        mods, vk = SHORTCUTS[shortcut]
        call = f"[ArcAudio]::Hotkey({mods}, {vk})"
    return f"$ErrorActionPreference='Stop'\ntry {{\nAdd-Type -TypeDefinition @'\n{CSHARP}\n'@\n{call}\n}} catch {{ [Console]::Error.WriteLine($_.Exception.Message); exit 1 }}\n"


def _powershell(mode: str, max_ms: int = 30000, shortcut: str = "ctrl+alt+space") -> subprocess.Popen:
    ps = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    return subprocess.Popen([ps, "-NoProfile", "-NonInteractive", "-Command", _script(mode, max_ms, shortcut)],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, shell=False,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def check_audio_helper() -> bool:
    """Compiles the helper without opening the microphone or registering a shortcut."""
    out, _ = _powershell("check").communicate(timeout=120)
    return out.decode().strip() == "ok"


class Recording:
    """Recording starts immediately; stop() finishes it, result() returns WAV bytes."""

    def __init__(self, max_ms: int = 30000, on_started: Callable[[], None] = lambda: None) -> None:
        self._child = _powershell("record", min(30000, max(1000, max_ms)))
        self._out: list[str] = []
        self._err = b""

        def read() -> None:
            for raw in self._child.stdout:  # type: ignore[union-attr]
                line = raw.decode("ascii", "replace").strip()
                if line == "recording":
                    on_started()
                self._out.append(line)

        self._reader = threading.Thread(target=read, daemon=True)
        self._reader.start()

    def stop(self) -> None:
        try:
            self._child.stdin.write(b"stop\n")  # type: ignore[union-attr]
            self._child.stdin.close()  # type: ignore[union-attr]
        except OSError:
            pass

    def cancel(self) -> None:
        self._child.kill()

    def result(self, timeout: float = 60.0) -> bytes:
        self._child.wait(timeout)
        self._reader.join(5)
        if self._child.returncode != 0:
            err = (self._child.stderr.read() or b"").decode("utf-8", "replace").strip()  # type: ignore[union-attr]
            raise VoiceError(err or "Windows audio helper failed.")
        line = next((x for x in self._out if x.startswith("pcm:")), None)
        if line is None:
            raise VoiceError("No audio was captured.")
        return wav_from_pcm(base64.b64decode(line[4:]))


class Hotkey:
    """Registers one shortcut; on_press runs for each press until close()."""

    def __init__(self, on_press: Callable[[], None], shortcut: str = "ctrl+alt+space") -> None:
        if shortcut not in SHORTCUTS:
            raise ValueError("Unknown shortcut.")
        self.name = shortcut
        self._child = _powershell("hotkey", shortcut=shortcut)
        self._ready = threading.Event()
        self.ok = False

        def read() -> None:
            for raw in self._child.stdout:  # type: ignore[union-attr]
                line = raw.decode("ascii", "replace").strip()
                if line == "ready":
                    self.ok = True
                    self._ready.set()
                elif line == "hotkey":
                    on_press()
            self._ready.set()

        threading.Thread(target=read, daemon=True).start()

    def wait_ready(self, timeout: float = 120.0) -> bool:
        self._ready.wait(timeout)
        return self.ok

    def close(self) -> None:
        try:
            self._child.stdin.close()  # type: ignore[union-attr]  # releases the shortcut
            self._child.wait(10)
        except (OSError, subprocess.TimeoutExpired):
            self._child.kill()
        for pipe in (self._child.stdout, self._child.stderr):
            if pipe:
                pipe.close()


def first_free_hotkey(on_press: Callable[[], None], preferred: str = "ctrl+alt+space") -> Hotkey | None:
    for name in [preferred, *(s for s in SHORTCUTS if s != preferred)]:
        h = Hotkey(on_press, name)
        if h.wait_ready():
            return h
        h.close()
    return None
