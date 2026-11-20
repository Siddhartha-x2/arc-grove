"""ARC voice: push-to-talk only. The microphone opens only while the user is
talking in the foreground voice client; there is no wake word, background
listening, audio file or transcript log. Audio stays in memory.

* `whisper.py`: local CPU transcription with the existing whisper.cpp install.
* `windows_speech.py`: spoken replies with Windows' built-in voices.
* `capture.py`: Windows push-to-talk capture and one global shortcut.
* `session.py`: the push-to-talk turn (record → transcribe → ARC → speak);
  proposals are confirmed by key, never by voice.
"""

from __future__ import annotations

import math
import struct
import threading
from typing import Any, Callable, Protocol

MAX_WAV = 960_044  # 30 s of 16 kHz mono 16-bit PCM plus the 44-byte header


class VoiceError(Exception):
    """A voice failure the user can act on."""


class SpeechToText(Protocol):
    def status(self) -> dict[str, Any]: ...

    def transcribe(self, wav: bytes, cancel: threading.Event, prompt: str | None = None) -> dict[str, Any]: ...  # {text, milliseconds}


class TextToSpeech(Protocol):
    supported: bool

    def speak(self, text: str, volume: float, cancel: threading.Event, on_event: Callable[[str], None], rate: int = -1, voice: str = "") -> None: ...


def wav_from_pcm(pcm: bytes) -> bytes:
    """16 kHz mono 16-bit PCM framed as a WAV file (in memory)."""
    return b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 16000, 32000, 2, 16) + b"data" + struct.pack("<I", len(pcm)) + pcm


def validate_audio(wav: bytes) -> None:
    """Accept only a 0.25-30 s mono 16 kHz 16-bit PCM WAV with audible speech."""
    ok = 8044 <= len(wav) <= MAX_WAV and wav[:4] == b"RIFF" and wav[8:16] == b"WAVEfmt " and wav[36:40] == b"data"
    if ok:
        riff, fmt_len, fmt, channels, rate, byte_rate, align, bits, data_len = struct.unpack("<I", wav[4:8]) + struct.unpack("<IHHIIHH", wav[16:36]) + struct.unpack("<I", wav[40:44])
        ok = (riff, fmt_len, fmt, channels, rate, byte_rate, align, bits) == (len(wav) - 8, 16, 1, 1, 16000, 32000, 2, 16) and data_len == len(wav) - 44 and data_len % 2 == 0
    if not ok:
        raise VoiceError("Use a 0.25–30 second mono 16 kHz recording.")
    samples = struct.unpack(f"<{(len(wav) - 44) // 2}h", wav[44:])
    rms = math.sqrt(sum((s / 32768) ** 2 for s in samples) / len(samples))
    if rms < 0.003:
        raise VoiceError("No clear speech detected. Move closer to your microphone and retry.")


class NullVoice:
    """No microphone, no speakers: an explicit text-only mode."""

    supported = False

    def status(self) -> dict[str, Any]:
        return {"installed": False}

    def transcribe(self, wav: bytes, cancel: threading.Event, prompt: str | None = None) -> dict[str, Any]:
        raise VoiceError("Local speech is not installed. Text still works.")

    def speak(self, text: str, volume: float, cancel: threading.Event, on_event: Callable[[str], None]) -> None:
        raise VoiceError("Spoken replies are not available. The reply is shown as text.")
