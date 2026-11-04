"""Voice activity detection: an adaptive energy detector (standard library).

It tracks the room's noise floor while nobody is talking, starts an utterance
when the level stays clearly above it for a few frames (keeping a short
pre-roll so the first syllable isn't cut), tolerates short natural pauses, and
ends the utterance after a configurable silence. Utterances are capped, and
anything too short to be speech is dropped. A model-based detector (Silero)
can replace `frame_level` later without changing the segmenter."""

from __future__ import annotations

import math
from array import array
from collections import deque
from dataclasses import dataclass
from typing import Iterable, Iterator

FRAME_MS = 30


def frame_level(frame: bytes) -> float:
    """RMS of a 16-bit PCM frame, 0..1."""
    a = array("h")
    a.frombytes(frame[: len(frame) // 2 * 2])
    if not a:
        return 0.0
    return math.sqrt(sum(s * s for s in a) / len(a)) / 32768


@dataclass
class VadSettings:
    sensitivity: float = 0.5  # 0 (needs loud speech) .. 1 (picks up quiet speech)
    silence_ms: int = 800  # a pause this long ends the utterance
    min_speech_ms: int = 300  # shorter sounds are not speech
    max_speech_ms: int = 15000  # longest single utterance
    pre_roll_ms: int = 300
    start_frames: int = 3  # consecutive loud frames to start
    calibrate_ms: int = 300  # learn the room's noise before detecting

    def ratio(self) -> float:
        # Speech must be this many times louder than the noise floor.
        return 4.0 - 2.2 * max(0.0, min(1.0, self.sensitivity))


class Segmenter:
    def __init__(self, settings: VadSettings | None = None) -> None:
        self.s = settings or VadSettings()
        self.noise = 0.002
        self._calibration: list[float] = []
        self.reset()

    def reset(self) -> None:
        """Forget any partial utterance (used while ARC itself is speaking)."""
        self._pre: deque[bytes] = deque(maxlen=max(1, self.s.pre_roll_ms // FRAME_MS))
        self._speech: list[bytes] = []
        self._loud = 0
        self._quiet = 0
        self.in_speech = False

    def push(self, frame: bytes) -> bytes | None:
        """Feed one frame; returns a finished utterance's PCM, or None."""
        level = frame_level(frame)
        if len(self._calibration) < max(1, self.s.calibrate_ms // FRAME_MS):
            self._calibration.append(level)
            self.noise = max(0.0005, sorted(self._calibration)[len(self._calibration) // 2])
            self._pre.append(frame)
            return None
        threshold = max(0.004, self.noise * self.s.ratio())
        if not self.in_speech:
            self._pre.append(frame)
            if level > threshold:
                self._loud += 1
                if self._loud >= self.s.start_frames:
                    self.in_speech = True
                    self._speech = list(self._pre)
                    self._quiet = 0
            else:
                self._loud = 0
                self.noise = 0.95 * self.noise + 0.05 * level  # learn the room only between utterances
            return None
        self._speech.append(frame)
        # Speech has ended when the level falls back near the room's noise floor.
        end = max(0.003, self.noise * (1 + (self.s.ratio() - 1) * 0.5))
        self._quiet = self._quiet + 1 if level < end else 0
        too_long = len(self._speech) * FRAME_MS >= self.s.max_speech_ms
        if too_long and self._quiet == 0:
            # A sound that never stops (a fan, music) is the room, not speech: adapt to it.
            self.noise = max(self.noise, level / self.s.ratio())
        if self._quiet * FRAME_MS >= self.s.silence_ms or too_long:
            frames = self._speech[: len(self._speech) - (0 if too_long else self._quiet)]
            self.reset()
            if len(frames) * FRAME_MS - self.s.pre_roll_ms < self.s.min_speech_ms:
                return None
            return b"".join(frames)
        return None

    def segments(self, frames: Iterable[bytes]) -> Iterator[bytes]:
        for f in frames:
            out = self.push(f)
            if out:
                yield out
