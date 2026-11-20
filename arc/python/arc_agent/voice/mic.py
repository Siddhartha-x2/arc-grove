"""Live microphone frames on Windows through winmm (ctypes; nothing installed).

The device is open only between open() and close(); frames stay in memory and
are handed to the caller, never written anywhere. If the process exits or
crashes, Windows releases the device with it."""

from __future__ import annotations

import ctypes
import sys
import threading
import time
from ctypes import wintypes

from . import VoiceError

RATE = 16000
WHDR_DONE = 0x1


class WAVEFORMATEX(ctypes.Structure):
    _fields_ = [("wFormatTag", wintypes.WORD), ("nChannels", wintypes.WORD), ("nSamplesPerSec", wintypes.DWORD),
                ("nAvgBytesPerSec", wintypes.DWORD), ("nBlockAlign", wintypes.WORD), ("wBitsPerSample", wintypes.WORD), ("cbSize", wintypes.WORD)]


class WAVEHDR(ctypes.Structure):
    pass


WAVEHDR._fields_ = [("lpData", ctypes.c_void_p), ("dwBufferLength", wintypes.DWORD), ("dwBytesRecorded", wintypes.DWORD),
                    ("dwUser", ctypes.c_size_t), ("dwFlags", wintypes.DWORD), ("dwLoops", wintypes.DWORD),
                    ("lpNext", ctypes.POINTER(WAVEHDR)), ("reserved", ctypes.c_size_t)]


def input_devices() -> int:
    """How many capture devices Windows reports (does not open any)."""
    return int(ctypes.windll.winmm.waveInGetNumDevs()) if sys.platform == "win32" else 0  # type: ignore[attr-defined]


class MicStream:
    """30 ms frames of 16 kHz mono 16-bit PCM from the default microphone."""

    def __init__(self, frame_ms: int = 30, buffers: int = 16) -> None:
        self.frame_bytes = RATE * 2 * frame_ms // 1000
        self.count = buffers
        self._h = wintypes.HANDLE()
        self._hdrs: list[WAVEHDR] = []
        self._bufs: list[ctypes.Array] = []
        self._next = 0
        self._lock = threading.Lock()
        self.is_open = False

    def open(self) -> "MicStream":
        if sys.platform != "win32":
            raise VoiceError("The microphone needs Windows.")
        w = ctypes.windll.winmm  # type: ignore[attr-defined]
        fmt = WAVEFORMATEX(1, 1, RATE, RATE * 2, 2, 16, 0)
        if w.waveInOpen(ctypes.byref(self._h), 0xFFFFFFFF, ctypes.byref(fmt), None, None, 0) != 0:  # WAVE_MAPPER, CALLBACK_NULL
            raise VoiceError("No microphone is available, or another app is using it.")
        size = ctypes.sizeof(WAVEHDR)
        for _ in range(self.count):
            buf = ctypes.create_string_buffer(self.frame_bytes)
            hdr = WAVEHDR(ctypes.cast(buf, ctypes.c_void_p), self.frame_bytes, 0, 0, 0, 0, None, 0)
            w.waveInPrepareHeader(self._h, ctypes.byref(hdr), size)
            w.waveInAddBuffer(self._h, ctypes.byref(hdr), size)
            self._bufs.append(buf)
            self._hdrs.append(hdr)
        if w.waveInStart(self._h) != 0:
            self.close()
            raise VoiceError("The microphone could not start.")
        self.is_open = True
        return self

    def read(self, timeout: float = 1.0) -> bytes:
        """The next frame, in order. Raises VoiceError if the device stalls."""
        if not self.is_open:
            raise VoiceError("The microphone is closed.")
        w = ctypes.windll.winmm  # type: ignore[attr-defined]
        hdr = self._hdrs[self._next]
        deadline = time.monotonic() + timeout
        while not hdr.dwFlags & WHDR_DONE:
            if time.monotonic() > deadline or not self.is_open:
                raise VoiceError("The microphone stopped delivering audio.")
            time.sleep(0.005)
        with self._lock:
            data = ctypes.string_at(self._bufs[self._next], hdr.dwBytesRecorded)
            hdr.dwFlags &= ~WHDR_DONE
            hdr.dwBytesRecorded = 0
            w.waveInAddBuffer(self._h, ctypes.byref(hdr), ctypes.sizeof(WAVEHDR))
        self._next = (self._next + 1) % self.count
        return data

    def close(self) -> None:
        if not self._h:
            return
        w = ctypes.windll.winmm  # type: ignore[attr-defined]
        with self._lock:
            self.is_open = False
            w.waveInReset(self._h)
            for hdr in self._hdrs:
                w.waveInUnprepareHeader(self._h, ctypes.byref(hdr), ctypes.sizeof(WAVEHDR))
            w.waveInClose(self._h)
            self._h = wintypes.HANDLE()
            self._hdrs, self._bufs = [], []

    def __enter__(self) -> "MicStream":
        return self.open()

    def __exit__(self, *exc: object) -> None:
        self.close()
