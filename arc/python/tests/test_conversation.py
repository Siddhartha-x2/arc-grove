"""Hands-free voice: voice activity detection, wake phrase, and the
conversation controller (half-duplex, follow-ups, yes/no binding, stop, sleep,
timeout, mute, errors). Offline tests use synthetic tones and a fake ARC API;
the pipeline tests drive real whisper.cpp and the real ARC service with
Windows-synthesised speech in memory. No microphone is opened."""

from __future__ import annotations

import math
import struct
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

from arc_agent.config import Settings
from arc_agent.service import VOICE_CONFIRMABLE, ArcService
from arc_agent.voice import VoiceError
from arc_agent.voice.conversation import Conversation, ConversationSettings, WavSource, match_wake, normalize
from arc_agent.voice.session import ArcApi
from arc_agent.voice.vad import Segmenter, VadSettings
from arc_agent.voice.whisper import find_runtime_dir
from arc_agent.voice.windows_speech import WindowsSpeech

from .fakes import SYNTHETIC_TASKS, TOKEN, FakeGrove, ScriptedModel, fixture_router, free_port
from .speech_synth import noise, silence, synth_pcm

WIN = sys.platform == "win32"
HAS_WHISPER = find_runtime_dir() is not None


def tone(ms: int, amp: int = 6000) -> bytes:
    n = 16 * ms
    return struct.pack(f"<{n}h", *(int(amp * math.sin(i / 6)) for i in range(n)))


def frames(pcm: bytes) -> list[bytes]:
    return [pcm[i : i + 960] for i in range(0, len(pcm), 960)]


class VadTests(unittest.TestCase):
    def run_pcm(self, pcm: bytes, **kw) -> list[bytes]:
        return list(Segmenter(VadSettings(**kw)).segments(frames(pcm)))

    def test_pauses_silence_and_noise(self) -> None:
        room = noise(1000)
        self.assertEqual(self.run_pcm(room + room), [], "background noise is not speech")
        one = self.run_pcm(room + tone(1000) + noise(300) + tone(500) + noise(1500))
        self.assertEqual(len(one), 1, "a short natural pause doesn't split an utterance")
        self.assertGreater(len(one[0]), 32 * 1500)
        two = self.run_pcm(room + tone(800) + noise(1200) + tone(800) + noise(1500))
        self.assertEqual(len(two), 2, "a long silence ends the utterance")
        self.assertEqual(self.run_pcm(room + tone(90) + noise(1500)), [], "a click is too short to be speech")
        capped = self.run_pcm(room + tone(20000) + noise(1500), max_speech_ms=5000)
        self.assertGreaterEqual(len(capped), 1)
        self.assertLessEqual(len(capped[0]), 32 * 5400, "utterances are capped")

    def test_silence_threshold_and_sensitivity_are_configurable(self) -> None:
        pcm = noise(1000) + tone(800) + noise(600) + tone(800) + noise(1500)
        self.assertEqual(len(self.run_pcm(pcm, silence_ms=500)), 2)
        self.assertEqual(len(self.run_pcm(pcm, silence_ms=900)), 1)
        quiet = noise(1000, 300) + tone(800, 700) + noise(1500, 300)
        self.assertEqual(len(self.run_pcm(quiet, sensitivity=0.0)), 0, "low sensitivity ignores quiet sound")
        self.assertEqual(len(self.run_pcm(quiet, sensitivity=1.0)), 1, "high sensitivity hears quiet speech")


class PhraseTests(unittest.TestCase):
    def test_wake_phrase(self) -> None:
        self.assertEqual(match_wake("Hey Arc."), "")
        self.assertEqual(match_wake("Hey, Ark, what's on my schedule today?"), "what's on my schedule today?")
        self.assertEqual(match_wake("Arc, stop."), "stop.")
        for not_wake in ("Hey Archie, look", "The arc of history", "Hey there", "Search for arcs", ""):
            self.assertIsNone(match_wake(not_wake), not_wake)

    def test_normalize(self) -> None:
        self.assertEqual(normalize("Yes, please."), "yes")
        self.assertEqual(normalize("Go to sleep, Arc."), "go to sleep")
        self.assertEqual(normalize("Stop!"), "stop")


class FakeApi:
    """Scripted transcripts; records every call. ARC replies come from `replies`."""

    def __init__(self, heard: list[str], replies: dict[str, dict] | None = None) -> None:
        self.heard, self.replies = list(heard), replies or {}
        self.calls: list[tuple] = []
        self.spoken: list[str] = []

    def transcribe(self, wav: bytes, wake: bool = False) -> dict:
        self.calls.append(("transcribe", wake))
        return {"text": self.heard.pop(0)} if self.heard else {"error": "No clear speech detected."}

    def message(self, text: str, sid: str | None) -> dict:
        self.calls.append(("message", text, sid))
        for k, v in self.replies.items():
            if k in text.lower():
                return {"session_id": "s1", **v}
        return {"session_id": "s1", "reply": f"Reply to {text}"}

    def confirm(self, pid: str, via: str | None = None) -> dict:
        self.calls.append(("confirm", pid, via))
        if pid == "p-delete":
            return {"reply": "That change needs confirmation on screen.", "needs_visible": True}
        return {"reply": "Done in Grove: “Synthetic coding task” is now at 19:00."}

    def reject(self, pid: str) -> dict:
        self.calls.append(("reject", pid))
        return {"reply": "Rejected."}

    def speak(self, text: str, **kw) -> dict:
        self.spoken.append(text)
        return {"state": "completed"}

    def stop(self) -> dict:
        self.calls.append(("stop",))
        return {"stopped": True}


MOVE = {"proposal": {"id": "p1", "tool": "grove.schedule_block", "summary": "Move “Synthetic coding task” on your Grove Clock to 19:00–20:00.", "voice_ok": True}}
MOVE8 = {"proposal": {"id": "p2", "tool": "grove.schedule_block", "summary": "Move “Synthetic coding task” on your Grove Clock to 20:00–21:00.", "voice_ok": True}}
DELETE = {"proposal": {"id": "p-delete", "tool": "grove.delete_task", "summary": "Delete Grove task “Synthetic coding task”.", "voice_ok": False}}


def utterances(n: int) -> bytes:
    """n separate synthetic 'utterances' with silence between them."""
    return noise(600) + b"".join(tone(700) + noise(1200) for _ in range(n))


class ConversationTests(unittest.TestCase):
    def run_conv(self, api: FakeApi, n: int, wake: bool = True, **settings) -> tuple[Conversation, list[str], list[str]]:
        states: list[str] = []
        lines: list[str] = []
        c = Conversation(api, lambda: WavSource(utterances(n)), ConversationSettings(wake_word=wake, guard_ms=0, **settings), states.append, lines.append)
        c.start()
        c._thread.join(30)  # the finite source ends the loop
        return c, states, lines

    def test_full_conversation_with_voice_confirmation(self) -> None:
        api = FakeApi(["Hey Arc.", "What's on my schedule today?", "Move my coding task to seven.", "Yes."],
                      {"schedule": {"reply": "You have three planned tasks and one upcoming deadline."}, "move": MOVE})
        c, states, _ = self.run_conv(api, 4)
        self.assertEqual(api.spoken[0], "I'm listening.")
        self.assertEqual(api.spoken[1], "You have three planned tasks and one upcoming deadline.")
        self.assertEqual(api.spoken[2], MOVE["proposal"]["summary"] + " Should I go ahead?")
        self.assertIn(("confirm", "p1", "voice"), api.calls)
        self.assertTrue(api.spoken[3].startswith("Done in Grove"), api.spoken)
        self.assertEqual([x for x in api.calls if x[0] == "transcribe"][0], ("transcribe", True), "wake listening uses the wake hint")
        sessions = [x[2] for x in api.calls if x[0] == "message"]
        self.assertEqual(sessions, [None, "s1"], "follow-ups continue the same ARC session")
        self.assertIn("active", states)
        self.assertIsNone(c.pending)

    def test_not_addressed_to_arc_is_ignored(self) -> None:
        api = FakeApi(["I was talking to someone else.", "Turn the music up."])
        _, _, _ = self.run_conv(api, 2)
        self.assertEqual(api.spoken, [])
        self.assertFalse(any(x[0] == "message" for x in api.calls), "nothing reaches ARC without the wake phrase")

    def test_wake_with_request_in_one_breath(self) -> None:
        api = FakeApi(["Hey Arc, what's on my schedule today?"], {"schedule": {"reply": "Three tasks."}})
        self.run_conv(api, 1)
        self.assertEqual(api.spoken, ["Three tasks."])

    def test_edit_replaces_pending_and_no_rejects(self) -> None:
        api = FakeApi(["Hey Arc.", "Move my coding task to seven.", "Change it to eight.", "No."], {"move": MOVE, "change": MOVE8})
        c, _, _ = self.run_conv(api, 4)
        self.assertIn(("reject", "p1"), api.calls, "an edit replaces the old proposal")
        self.assertIn(("reject", "p2"), api.calls)
        self.assertFalse(any(x[0] == "confirm" for x in api.calls))
        self.assertEqual(api.spoken[-1], "Okay, I won't do that. Nothing was changed.")
        self.assertIsNone(c.pending)

    def test_destructive_change_is_never_confirmed_by_voice(self) -> None:
        api = FakeApi(["Hey Arc.", "Delete my coding task.", "Yes."], {"delete": DELETE})
        c, _, _ = self.run_conv(api, 3)
        self.assertIn("Please confirm this one on screen", api.spoken[1])
        self.assertIn(("confirm", "p-delete", "voice"), api.calls)
        self.assertIn("on screen", api.spoken[2])
        self.assertIsNotNone(c.pending, "still pending for an on-screen decision")
        self.assertEqual(VOICE_CONFIRMABLE & {"grove.delete_task", "grove.remove_block"}, set())

    def test_stop_cancel_and_sleep(self) -> None:
        api = FakeApi(["Hey Arc.", "Move my coding task to seven.", "Cancel.", "Go to sleep.", "What time is it?"], {"move": MOVE})
        c, states, _ = self.run_conv(api, 5)
        self.assertIn(("reject", "p1"), api.calls)
        self.assertIn("Cancelled. Nothing was changed.", api.spoken)
        self.assertEqual(api.spoken[-1], "Going to sleep.")
        self.assertFalse(any(x[0] == "message" and "time" in x[1] for x in api.calls), "after sleep only the wake phrase is heard")

    def test_unclear_speech(self) -> None:
        api = FakeApi(["Hey Arc."])  # the next utterance gets an error from transcription
        self.run_conv(api, 2)
        self.assertEqual(api.spoken, ["I'm listening.", "Sorry, I didn't catch that."])

    def test_inactivity_ends_conversation(self) -> None:
        clock = [0.0]
        api = FakeApi([])
        c = Conversation(api, lambda: WavSource(noise(3000)), ConversationSettings(wake_word=True, inactivity_s=1.0, guard_ms=0), clock=lambda: clock[0])
        c.start_conversation()

        orig = WavSource.read

        def tick(self, timeout=1.0):
            clock[0] += 0.03
            return orig(self, timeout)

        WavSource.read = tick  # type: ignore[method-assign]
        try:
            c.start()
            c._thread.join(30)
        finally:
            WavSource.read = orig  # type: ignore[method-assign]
        self.assertEqual(c.state, "wake", "back to wake listening after silence")

    def test_half_duplex_guard_drops_echo(self) -> None:
        clock = [0.0]
        api = FakeApi(["Hey Arc.", "This is ARC's own echo."])
        pcm = noise(600) + tone(700) + noise(900) + tone(500) + noise(1200)  # the 2nd sound is inside the guard window

        class Src(WavSource):
            def read(self, timeout=1.0):
                clock[0] += 0.03
                return super().read(timeout)

        c = Conversation(api, lambda: Src(pcm), ConversationSettings(wake_word=True, guard_ms=2500), clock=lambda: clock[0])
        c.start()
        c._thread.join(30)
        self.assertEqual(api.spoken, ["I'm listening."])
        self.assertEqual(len([x for x in api.calls if x[0] == "transcribe"]), 1, "speech right after ARC talks is not heard")

    def test_mute_and_microphone_errors(self) -> None:
        api = FakeApi([])
        opened = []

        class Broken:
            def open(self):
                opened.append(1)
                raise VoiceError("No microphone is available, or another app is using it.")

            def read(self, timeout=1.0):
                return b""

            def close(self):
                pass

        lines: list[str] = []
        c = Conversation(api, Broken, ConversationSettings(wake_word=False), on_line=lines.append)
        c.set_muted(True)
        c.start()
        c.start_conversation()
        time.sleep(0.3)
        self.assertEqual(opened, [], "muted: the microphone is never opened")
        self.assertEqual(c.state, "muted")
        c.set_muted(False)
        c.start_conversation()
        deadline = time.time() + 5
        while c.state != "error" and time.time() < deadline:
            time.sleep(0.05)
        c.close()
        self.assertEqual(c.state, "error")
        self.assertTrue(any("No microphone" in line for line in lines))


@unittest.skipUnless(WIN and HAS_WHISPER, "needs Windows speech and the local whisper.cpp runtime")
class SyntheticVoicePipelineTests(unittest.TestCase):
    """Windows-synthesised speech → detector → real whisper.cpp → ARC service →
    Grove (fake) → spoken reply (silent). Not a human voice or a microphone."""

    def test_hey_arc_change_and_spoken_yes(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        grove = FakeGrove(SYNTHETIC_TASKS)
        self.addCleanup(grove.close)
        port = free_port()
        svc = ArcService(Settings(data_dir=Path(tmp.name), port=port), model=ScriptedModel(fixture_router), protect_secrets=False, tts=WindowsSpeech(silent=True))
        svc.start()
        self.addCleanup(svc.stop)
        svc.connect_grove(grove.origin, TOKEN)
        pcm = (noise(800) + synth_pcm("Hey Arc.") + noise(1300) + synth_pcm("Set my java assignment priority to low.")
               + noise(1300) + synth_pcm("Yes.") + noise(1500))
        lines: list[str] = []
        t = time.perf_counter()
        c = Conversation(ArcApi(port, svc.control_token), lambda: WavSource(pcm), ConversationSettings(wake_word=True, guard_ms=0), on_line=lines.append)
        c.start()
        c._thread.join(120)
        print(f"\n  [synthetic voice -> whisper -> ARC -> Grove] {round(time.perf_counter() - t, 1)} s")
        for line in lines:
            print("   ", line.encode("ascii", "replace").decode())
        self.assertEqual(grove.tasks[0]["priority"], "low", lines)
        self.assertTrue(any(line.startswith("ARC: Done in Grove") for line in lines), lines)
