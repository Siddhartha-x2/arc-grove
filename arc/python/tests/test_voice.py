"""Stage P5 voice (ported from scripts/check-arc-voice.mjs).

Offline tests use fakes. The real-engine tests (local whisper.cpp on a synthetic
recording, Windows speech synthesised SILENTLY into memory, the capture helper
compiling, one shortcut registering and releasing) run when those engines are
present. The microphone is never opened and no speaker plays."""

from __future__ import annotations

import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from pathlib import Path

from arc_agent.config import Settings
from arc_agent.service import ArcService
from arc_agent.voice import VoiceError, validate_audio, wav_from_pcm
from arc_agent.voice.session import ArcApi, VoiceSession
from arc_agent.voice.whisper import WhisperEngine, find_runtime_dir

from .fakes import ScriptedModel, fixture_router, free_port
from .test_service import call

REPO = Path(__file__).resolve().parents[3]  # repo root
FIXTURE = REPO / "grove" / "work" / "speech-fixtures" / "0.wav"  # made by Grove's voice checks
WIN = sys.platform == "win32"
HAS_WHISPER = find_runtime_dir() is not None and FIXTURE.is_file()


class FakeSTT:
    def __init__(self, text: str = "what should I work on today") -> None:
        self.text = text

    def status(self) -> dict:
        return {"installed": True}

    def transcribe(self, wav: bytes, cancel: threading.Event, prompt: str | None = None) -> dict:
        validate_audio(wav)
        return {"text": self.text, "milliseconds": 1}


class FakeTTS:
    supported = True

    def __init__(self) -> None:
        self.spoken: list[str] = []

    def speak(self, text, volume, cancel, on_event) -> None:
        on_event("started")
        if cancel.wait(0.3 if "long" in text else 0):
            raise VoiceError("Windows speech cancelled.")
        self.spoken.append(text)
        on_event("completed")


def tone(seconds: float = 1.0) -> bytes:
    import math
    import struct
    n = int(16000 * seconds)
    return wav_from_pcm(struct.pack(f"<{n}h", *(int(8000 * math.sin(i / 8)) for i in range(n))))


class AudioFormatTests(unittest.TestCase):
    def test_wav_framing_and_validation(self) -> None:
        wav = wav_from_pcm(b"\0" * 32000)
        self.assertEqual((len(wav), wav[:4]), (32044, b"RIFF"))
        with self.assertRaisesRegex(VoiceError, "mono 16 kHz"):
            validate_audio(b"not audio")
        with self.assertRaisesRegex(VoiceError, "No clear speech"):
            validate_audio(wav)
        validate_audio(tone())
        with self.assertRaisesRegex(VoiceError, "mono 16 kHz"):
            validate_audio(wav_from_pcm(b"\1\0" * (16000 * 31)))

    def test_missing_runtime_is_honest(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            e = WhisperEngine(Path(d))
            self.assertFalse(e.status()["installed"])
            with self.assertRaisesRegex(VoiceError, "not installed"):
                e.transcribe(tone())
            (Path(d) / "runtime.json").write_text('{"executable": "C:\\\\Windows\\\\System32\\\\cmd.exe", "model": "x.bin"}')
            self.assertFalse(WhisperEngine(Path(d)).status()["installed"], "only whisper-cli.exe inside the speech folder")


class VoiceServiceTests(unittest.TestCase):
    def start(self, stt=None, tts=None) -> tuple[ArcService, int]:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        port = free_port()
        svc = ArcService(Settings(data_dir=self.dir, port=port), model=ScriptedModel(fixture_router), protect_secrets=False, stt=stt or FakeSTT(), tts=tts or FakeTTS())
        svc.start()
        self.addCleanup(svc.stop)
        return svc, port

    def raw(self, port: int, body: bytes, token: str | None) -> int:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/v1/voice/transcribe", body, {"Content-Type": "audio/wav", **({"Authorization": f"Bearer {token}"} if token else {})}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status
        except urllib.error.HTTPError as e:
            return e.code
        except OSError:
            return 413  # the server may close before reading an oversized body

    def test_boundaries(self) -> None:
        svc, port = self.start()
        api = ArcApi(port, svc.control_token)
        # Refused before the body is read, so send a tiny one (a big one would be reset mid-write).
        self.assertEqual(self.raw(port, b"x", None), 403, "needs the control token")
        self.assertIn("mono 16 kHz", api.transcribe(b"not audio")["error"])
        self.assertEqual(self.raw(port, b"\0" * 1_000_000, svc.control_token), 413)
        self.assertIn("No clear speech", api.transcribe(wav_from_pcm(b"\0" * 32000))["error"], "silence is rejected, not guessed")
        self.assertEqual(api.transcribe(tone())["text"], "what should I work on today")
        self.assertIn("Nothing to say", call(port, "POST", "/v1/voice/speak", svc.control_token, {"text": " "})[1]["error"])
        st = call(port, "GET", "/v1/voice/status", svc.control_token)[1]
        self.assertEqual((st["stt"]["installed"], st["speaking"]), (True, False))

    def test_stop_interrupts_speech(self) -> None:
        svc, port = self.start()
        api = ArcApi(port, svc.control_token)
        out: dict = {}
        t = threading.Thread(target=lambda: out.update(api.speak("a long reply")))
        t.start()
        time.sleep(0.1)
        self.assertTrue(api.stop()["stopped"])
        t.join(10)
        self.assertEqual(out["state"], "stopped")
        self.assertFalse(api.stop()["stopped"], "nothing left to stop")

    def test_push_to_talk_turn_and_no_audio_files(self) -> None:
        tts = FakeTTS()
        svc, port = self.start(tts=tts)
        lines: list[str] = []
        states: list[str] = []
        started = []

        class Rec:
            def __init__(self, on_started):
                started.append(1)
                on_started()

            def stop(self):
                pass

            def cancel(self):
                pass

            def result(self):
                return tone()

        s = VoiceSession(ArcApi(port, svc.control_token), Rec, lines.append, states.append)
        s.press()
        self.assertEqual(s.state, "recording")
        s.press()
        s.idle()
        self.assertEqual(len(started), 1)
        self.assertIn("You: what should I work on today", lines)
        # "What should I work on today" now goes to the planner (P8); with no Grove it says so instead of guessing.
        self.assertTrue(any(line.startswith("ARC: ") and "Grove tasks" in line for line in lines), lines)
        self.assertEqual(states[:4], ["recording", "transcribing", "thinking", "speaking"])
        self.assertEqual(s.state, "idle")
        self.assertEqual(tts.spoken, ["I can't see your Grove tasks (not connected), so I won't guess at deadlines."], "the reply is spoken once")
        files = [str(p) for p in self.dir.rglob("*")]
        self.assertFalse(any(f.lower().endswith((".wav", ".pcm", ".raw")) for f in files), files)


class SessionTests(unittest.TestCase):
    def test_confirm_by_key_only_and_mute(self) -> None:
        calls: list[tuple[str, str]] = []

        class Api:
            def transcribe(self, wav):
                return {"text": "remember that I prefer evening reviews"}

            def message(self, text, sid):
                return {"reply": "Remember (preference)…", "proposal": {"id": "p1", "summary": "Remember (preference): “I prefer evening reviews”."}, "session_id": "c1"}

            def speak(self, text):
                return {"state": "completed"}

            def stop(self):
                return {"stopped": True}

            def confirm(self, pid):
                calls.append(("confirm", pid))
                return {"reply": "Saved."}

            def reject(self, pid):
                calls.append(("reject", pid))
                return {"reply": "Rejected."}

        opened, cancelled, out = [], [], []

        class Rec:
            def __init__(self, on_started):
                opened.append(1)

            def stop(self):
                pass

            def cancel(self):
                cancelled.append(1)

            def result(self):
                return b""

        s = VoiceSession(Api(), Rec, out.append)
        s.press()
        s.press()
        s.idle()
        self.assertEqual(s.state, "awaiting-confirm")
        self.assertTrue(any("Press y to confirm or n to reject" in line for line in out))
        self.assertEqual(calls, [], "nothing confirmed by voice")
        s.key("y")
        self.assertEqual(calls, [("confirm", "p1")])
        s.key("y")
        self.assertEqual(len(calls), 1, "a second key press does nothing")
        s.key("m")
        s.press()
        self.assertEqual(len(opened), 1, "muted: microphone not opened")
        self.assertIn("Microphone is off. Press m to turn it on.", out)
        s.key("m")
        s.press()
        self.assertEqual(len(opened), 2)
        s.key("m")
        self.assertEqual(len(cancelled), 1, "muting mid-recording cancels capture")


@unittest.skipUnless(WIN, "Windows voice engines")
class RealEngineTests(unittest.TestCase):
    """Real local engines; no microphone, no speakers."""

    @unittest.skipUnless(HAS_WHISPER, "whisper.cpp runtime or the synthetic fixture is not on this PC")
    def test_local_whisper_transcribes_synthetic_recording(self) -> None:
        e = WhisperEngine()
        t = time.perf_counter()
        heard = e.transcribe(FIXTURE.read_bytes())
        print(f"\n  [whisper.cpp] {round((time.perf_counter() - t) * 1000)} ms: {heard['text']!r}")
        self.assertRegex(heard["text"].lower(), "what should i work on today")
        cancel = threading.Event()
        cancel.set()
        with self.assertRaisesRegex(VoiceError, "cancelled"):
            e.transcribe(FIXTURE.read_bytes(), cancel)

    def test_silent_windows_speech_and_interrupt(self) -> None:
        from arc_agent.voice.windows_speech import WindowsSpeech

        tts = WindowsSpeech(silent=True)
        events: list[str] = []
        t = time.perf_counter()
        tts.speak("Hello from ARC.", 0.9, threading.Event(), events.append)
        print(f"\n  [windows speech, silent] {round((time.perf_counter() - t) * 1000)} ms")
        self.assertEqual(events, ["started", "completed"])
        cancel = threading.Event()
        with self.assertRaisesRegex(VoiceError, "cancelled"):
            # Interrupt as soon as speech starts (silent synthesis is faster than real time).
            tts.speak("This is a long synthetic reply that keeps ARC talking for a while. " * 20, 0.9, cancel, lambda e: e == "started" and cancel.set())
        self.assertFalse(tts.busy)

    @unittest.skipUnless(HAS_WHISPER and os.environ.get("ARC_REAL_MODEL") == "1", "set ARC_REAL_MODEL=1 (needs whisper.cpp and LM Studio)")
    def test_full_turn_real_whisper_real_qwen_silent_speech(self) -> None:
        from arc_agent.voice.windows_speech import WindowsSpeech

        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        port = free_port()
        svc = ArcService(Settings(data_dir=Path(tmp.name), port=port), protect_secrets=False, tts=WindowsSpeech(silent=True))
        if svc.model.status().state != "ready":
            svc.memory.close()
            self.skipTest("Qwen is not loaded in LM Studio")
        svc.start()
        self.addCleanup(svc.stop)
        lines: list[str] = []
        states: list[str] = []

        class Rec:
            def __init__(self, on_started):
                on_started()

            def stop(self):
                pass

            def cancel(self):
                pass

            def result(self):
                return FIXTURE.read_bytes()

        s = VoiceSession(ArcApi(port, svc.control_token), Rec, lines.append, states.append)
        t = time.perf_counter()
        s.press()
        s.press()
        s.idle()
        print(f"\n  [voice turn, real whisper + real Qwen + silent speech] {round(time.perf_counter() - t, 2)} s: {lines}")
        self.assertTrue(any(line.lower().startswith("you: what should i work on today") for line in lines), lines)
        self.assertTrue(any(line.startswith("ARC: ") and len(line) > 6 for line in lines), lines)
        self.assertEqual(states[:4], ["recording", "transcribing", "thinking", "speaking"])
        self.assertNotIn("(Could not speak; the reply is shown above.)", lines)
        self.assertEqual(s.state, "idle")

    def test_capture_helper_compiles_and_shortcut_releases(self) -> None:
        from arc_agent.voice.capture import check_audio_helper, first_free_hotkey

        self.assertTrue(check_audio_helper(), "compiles without opening the microphone")
        h = first_free_hotkey(lambda: None)
        self.assertIsNotNone(h, "at least one ARC shortcut is free on this PC")
        print(f"\n  [shortcut] {h.name} registered and released")
        h.close()


if __name__ == "__main__":
    unittest.main()
