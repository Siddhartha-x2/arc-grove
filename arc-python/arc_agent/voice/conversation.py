"""Hands-free conversation with ARC (opt-in).

States: idle (microphone closed), wake (listening only for "Hey Arc"), active
(a conversation: every utterance goes to ARC), recording, processing,
speaking, muted (microphone closed) and error.

* Half-duplex: while ARC is thinking or speaking, microphone frames are
  discarded, and a short guard follows each reply, so ARC never hears itself.
* "Hey Arc" is detected by transcribing short utterances locally with
  whisper.cpp (prompted with the assistant's name) - not a trained wake-word model.
* Follow-ups share one ARC session. A spoken "yes" or "no" applies only to
  the single pending proposal ARC just described; anything else replaces it.
  The ARC service decides which actions may be confirmed by voice; others
  must be confirmed on screen (tray), and nothing destructive is ever
  confirmed by voice.
* "Stop", "Cancel", "Go to sleep" are handled locally; the conversation ends
  by itself after a configurable silence."""

from __future__ import annotations

import re
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Protocol

from . import VoiceError, wav_from_pcm
from .vad import FRAME_MS, Segmenter, VadSettings

WAKE = re.compile(r"^\W*(?:(?:hey|hi|hay|okay|ok)[\s,.!-]+)?(?:arc|ark|arch|arck|aark)\b[\s,.!?-]*(.*)$", re.I | re.S)
YES = {"yes", "yeah", "yep", "yup", "sure", "do it", "go ahead", "confirm", "okay", "ok", "yes do it", "yes go ahead", "yes please", "please do", "correct", "that's right", "thats right", "yes confirm"}
NO = {"no", "nope", "don't", "dont", "do not", "no thanks", "no thank you", "don't do it", "dont do it", "reject", "leave it"}
STOP = {"stop", "stop arc", "cancel", "cancel that", "never mind", "nevermind", "stop it", "forget it"}
SLEEP = {"go to sleep", "sleep", "goodbye", "good bye", "bye", "bye arc", "that's all", "thats all", "that is all", "thanks arc that's all", "we're done", "were done"}


def normalize(text: str) -> str:
    t = re.sub(r"[^a-z' ]+", " ", text.lower())
    words = [w for w in t.split() if w not in ("please", "arc", "ark", "hey", "um", "uh")] or t.split()
    return " ".join(words).strip()


def match_wake(text: str) -> str | None:
    """The request after the wake phrase ('' if just the phrase), or None."""
    m = WAKE.match(text.strip())
    if not m:
        return None
    # A bare "arc ..." without "hey" must be the whole utterance start, which the regex enforces.
    return m.group(1).strip()


class Source(Protocol):
    def open(self) -> Any: ...
    def read(self, timeout: float = 1.0) -> bytes: ...
    def close(self) -> None: ...


@dataclass
class ConversationSettings:
    wake_word: bool = False  # opt-in: listen for "Hey Arc" while idle
    inactivity_s: float = 20.0  # an active conversation ends after this much silence
    guard_ms: int = 450  # ignore the microphone this long after ARC speaks
    vad: VadSettings | None = None
    speak_options: dict = field(default_factory=dict)  # voice, rate for spoken replies
    speak: bool = True  # False: replies are shown, not spoken


class Conversation:
    def __init__(self, api: Any, source_factory: Callable[[], Source], settings: ConversationSettings | None = None,
                 on_state: Callable[[str], None] = lambda s: None, on_line: Callable[[str], None] = lambda s: None,
                 clock: Callable[[], float] = time.monotonic, on_pending: Callable[[dict], None] = lambda p: None) -> None:
        self.api, self.source_factory = api, source_factory
        self.settings = settings or ConversationSettings()
        self.on_state, self.on_line, self.clock, self.on_pending = on_state, on_line, clock, on_pending
        self.segmenter = Segmenter(self.settings.vad)
        self.state = "idle"
        self.muted = False
        self.pending: dict[str, Any] | None = None
        self.session_id: str | None = None
        self.last_spoken = ""
        self._mode = "wake" if self.settings.wake_word else "idle"  # where the controller rests
        self._source: Source | None = None
        self._guard_until = 0.0
        self._last_activity = clock()
        self._stop = threading.Event()
        self._wake_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._lock = threading.RLock()

    # ---- state -------------------------------------------------------------
    def _set(self, s: str) -> None:
        if s != self.state:
            self.state = s
            self.on_state(s)

    def _rest(self) -> str:
        return "muted" if self.muted else self._mode

    def _wants_mic(self) -> bool:
        return not self.muted and self.state not in ("idle", "muted", "error")

    # ---- controls (any thread) ---------------------------------------------
    def start(self) -> None:
        self._set(self._rest())
        self._thread = threading.Thread(target=self._loop, name="arc-conversation", daemon=True)
        self._thread.start()

    def start_conversation(self) -> None:
        with self._lock:
            if self.muted:
                return self.on_line("Microphone is muted. Unmute ARC first.")
            self._last_activity = self.clock()
            self._set("active")
            self._wake_event.set()

    def go_to_sleep(self) -> None:
        with self._lock:
            if self.pending:
                self._reject_pending()
            self._set(self._rest())
            self._wake_event.set()

    def set_wake_word(self, on: bool) -> None:
        with self._lock:
            self.settings.wake_word = on
            self._mode = "wake" if on else "idle"
            if self.state in ("idle", "wake"):
                self._set(self._rest())
            self._wake_event.set()

    def set_muted(self, on: bool) -> None:
        """Muting closes the microphone at once and ends any conversation."""
        with self._lock:
            self.muted = on
            if on:
                self.api.stop()
                if self.pending:
                    self._reject_pending()
            self._set(self._rest())
            self._wake_event.set()

    def stop_speaking(self) -> None:
        self.api.stop()

    def replay(self) -> None:
        if self.last_spoken:
            threading.Thread(target=self._say, args=(self.last_spoken,), daemon=True).start()

    def close(self) -> None:
        self._stop.set()
        self._wake_event.set()
        if self._thread:
            self._thread.join(5)
        self._close_mic()

    # ---- microphone loop ---------------------------------------------------
    def _close_mic(self) -> None:
        if self._source:
            try:
                self._source.close()
            finally:
                self._source = None

    def _loop(self) -> None:
        while not self._stop.is_set():
            if not self._wants_mic():
                self._close_mic()  # the microphone is closed whenever ARC isn't listening
                self._wake_event.wait(0.5)
                self._wake_event.clear()
                continue
            try:
                if self._source is None:
                    self._source = self.source_factory()
                    self._source.open()
                    self.segmenter.reset()
                frame = self._source.read()
            except (VoiceError, OSError) as e:
                self._close_mic()
                self.on_line(f"Microphone problem: {e}")
                self._set("error")
                continue
            except StopIteration:  # a finite test source ran out
                self._close_mic()
                self._set(self._rest())
                self._stop.set()
                break
            now = self.clock()
            if self.state in ("processing", "speaking") or now < self._guard_until:
                self.segmenter.reset()  # half-duplex: never hear ARC itself
                continue
            utterance = self.segmenter.push(frame)
            if self.state == "active" and self.segmenter.in_speech:
                self._set("recording")
            if utterance:
                self._handle(utterance)
            elif self.state in ("active", "recording") and not self.segmenter.in_speech:
                if self.state == "recording":
                    self._set("active")
                if now - self._last_activity > self.settings.inactivity_s:
                    self.on_line("No more speech; ending the conversation.")
                    self.go_to_sleep()

    # ---- turns ---------------------------------------------------------------
    def _handle(self, pcm: bytes) -> None:
        wav = wav_from_pcm(pcm)
        if self.state == "wake":
            heard = self.api.transcribe(wav, wake=True)
            rest = match_wake(heard.get("text", "")) if heard.get("text") else None
            if rest is None:
                return  # not addressed to ARC: nothing happens, nothing is kept
            self.on_line(f"You: {heard['text']}")
            self._last_activity = self.clock()
            self._set("active")
            if rest:
                self._command(rest)
            else:
                self._say("I'm listening.")
            return
        if self.state not in ("active", "recording"):
            return
        self._set("processing")
        heard = self.api.transcribe(wav)
        self._last_activity = self.clock()
        if heard.get("error") or not heard.get("text"):
            self._say("Sorry, I didn't catch that.")
            return
        self.on_line(f"You: {heard['text']}")
        self._command(heard["text"])

    def _reject_pending(self) -> None:
        p, self.pending = self.pending, None
        if p:
            self.api.reject(p["id"])

    def _command(self, text: str) -> None:
        self._set("processing")
        n = normalize(text)
        if n in STOP:
            had = self.pending is not None
            self._reject_pending()
            return self._say("Cancelled. Nothing was changed." if had else "Okay.")
        if n in SLEEP:
            self._say("Going to sleep.")
            return self.go_to_sleep()
        if self.pending:
            p = self.pending
            if n in YES:
                r = self.api.confirm(p["id"], via="voice")
                if r.get("needs_visible"):
                    return self._say(r.get("reply", "Please confirm that one on screen."))
                self.pending = None
                nxt = r.get("next") if isinstance(r.get("next"), dict) else None
                if nxt and nxt.get("proposal"):  # a multi-step plan's next approval
                    self.pending = nxt["proposal"]
                    self.on_pending(nxt["proposal"])
                    ask = "Should I go ahead?" if nxt["proposal"].get("voice_ok", True) else "Please confirm this one on screen, in the ARC tray menu."
                    return self._say(f"{r.get('reply', 'Done.')} Next: {nxt['proposal']['summary']} {ask}")
                if nxt and nxt.get("reply"):
                    return self._say(f"{r.get('reply', 'Done.')} {nxt['reply']}")
                return self._say(r.get("reply", "Done."))
            if n in NO:
                self._reject_pending()
                return self._say("Okay, I won't do that. Nothing was changed.")
            self._reject_pending()  # anything else replaces the old proposal (e.g. "change it to eight")
        r = self.api.message(text, self.session_id)
        self.session_id = r.get("session_id") or self.session_id
        if r.get("proposal"):
            self.pending = r["proposal"]
            self.on_pending(r["proposal"])
            summary = r["proposal"]["summary"]
            ask = "Should I go ahead?" if r["proposal"].get("voice_ok", True) else "Please confirm this one on screen, in the ARC tray menu."
            return self._say(f"{summary} {ask}")
        self._say(r.get("reply") or r.get("error") or "Sorry, something went wrong.")

    def _say(self, text: str) -> None:
        self.on_line(f"ARC: {text}")
        self.last_spoken = text
        if not self.settings.speak:
            self._guard_until = self.clock()
            self._last_activity = self.clock()
            if self.state in ("processing", "speaking"):
                self._set("active" if not self.muted else "muted")
            return
        self._set("speaking")
        r = self.api.speak(text, **self.settings.speak_options)
        if r.get("state") == "error" or r.get("error"):
            self.on_line(f"(Could not speak: {r.get('error', 'audio output unavailable')}. The reply is shown above.)")
        self._guard_until = self.clock() + self.settings.guard_ms / 1000
        self._last_activity = self.clock()
        if self.state == "speaking":
            self._set("active" if not self.muted else "muted")


class LiveWavSource:
    """Behaves like a real microphone fed by a recording: frames follow the wall
    clock from open(), so audio that arrives while ARC is busy is lost, exactly
    as with a live device. Tests and demos; no device."""

    def __init__(self, pcm: bytes, tail_ms: int = 1500) -> None:
        self.frames = [pcm[i : i + 960] for i in range(0, len(pcm), 960)] + [b"\0" * 960] * (tail_ms // FRAME_MS)
        self._t0 = 0.0
        self._last = -1

    def open(self) -> "LiveWavSource":
        self._t0 = time.monotonic()
        return self

    def read(self, timeout: float = 1.0) -> bytes:
        due = max(self._last + 1, int((time.monotonic() - self._t0) * 1000 // FRAME_MS))
        if due >= len(self.frames):
            raise StopIteration
        wait = self._t0 + (due + 1) * FRAME_MS / 1000 - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        self._last = due
        return self.frames[due]

    def close(self) -> None:
        pass


class WavSource:
    """Plays 16 kHz mono PCM as microphone frames (tests and demos; no device)."""

    def __init__(self, pcm: bytes, realtime: bool = False, tail_ms: int = 1500) -> None:
        self.frames = [pcm[i : i + 960] for i in range(0, len(pcm), 960)] + [b"\0" * 960] * (tail_ms // FRAME_MS)
        self.realtime = realtime

    def open(self) -> "WavSource":
        return self

    def read(self, timeout: float = 1.0) -> bytes:
        if not self.frames:
            raise StopIteration
        if self.realtime:
            time.sleep(FRAME_MS / 1000)
        return self.frames.pop(0)

    def close(self) -> None:
        pass
