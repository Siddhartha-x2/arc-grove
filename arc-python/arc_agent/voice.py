"""Voice interface abstraction. During the migration the working push-to-talk
voice (whisper.cpp transcription, Windows speech, global shortcut) stays in the
Node ARC (`arc/voice/`). Python adapters will implement these protocols when
voice moves; until then ARC runs text-only with NullVoice."""

from __future__ import annotations

import threading
from typing import Protocol


class SpeechToText(Protocol):
    def transcribe(self, wav: bytes) -> str: ...


class TextToSpeech(Protocol):
    def speak(self, text: str, cancel: threading.Event) -> str: ...  # completed | stopped


class NullVoice:
    """No microphone, no speakers: an explicit text-only mode."""

    def transcribe(self, wav: bytes) -> str:
        raise NotImplementedError("Voice input is not enabled in the Python ARC yet.")

    def speak(self, text: str, cancel: threading.Event) -> str:
        return "stopped"
