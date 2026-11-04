"""Measure ARC voice costs on this PC without opening the microphone or the
speakers (synthetic room noise and Windows-synthesised speech; silent output).

  python tools/measure_voice.py [--seconds 60] [--real-model]

Reports: CPU and memory of "Hey Arc" listening on idle room noise (the voice
detector only; no transcription happens without speech), the ARC service's
memory, transcription latency, Qwen turn time (with --real-model), speech start
delay, and one end-to-end turn. Numbers are measured, never estimated."""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import sys
import tempfile
import threading
import time
from ctypes import wintypes
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from arc_agent.config import Settings  # noqa: E402
from arc_agent.service import ArcService  # noqa: E402
from arc_agent.voice import wav_from_pcm  # noqa: E402
from arc_agent.voice.conversation import Conversation, ConversationSettings, LiveWavSource  # noqa: E402
from arc_agent.voice.session import ArcApi  # noqa: E402
from arc_agent.voice.windows_speech import WindowsSpeech  # noqa: E402
from tests.fakes import ScriptedModel, free_port  # noqa: E402
from tests.speech_synth import noise, synth_pcm  # noqa: E402


SELF = ctypes.c_void_p(-1)  # GetCurrentProcess() pseudo-handle, kept 64-bit


class PMC(ctypes.Structure):
    _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD), ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t), ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t), ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]


def rss_mb() -> float:
    pmc = PMC()
    pmc.cb = ctypes.sizeof(PMC)
    if not ctypes.windll.kernel32.K32GetProcessMemoryInfo(SELF, ctypes.byref(pmc), pmc.cb):
        raise OSError("GetProcessMemoryInfo failed")
    return pmc.WorkingSetSize / 2**20


def cpu_seconds() -> float:
    t = (wintypes.FILETIME * 4)()
    if not ctypes.windll.kernel32.GetProcessTimes(SELF, *(ctypes.byref(t[i]) for i in range(4))):
        raise OSError("GetProcessTimes failed")
    v = lambda f: (f.dwHighDateTime << 32 | f.dwLowDateTime) / 1e7  # noqa: E731
    return v(t[2]) + v(t[3])


class NullApi:
    def transcribe(self, wav, wake=False):
        return {"error": "none"}

    def stop(self):
        return {}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=int, default=60)
    ap.add_argument("--real-model", action="store_true")
    a = ap.parse_args()
    out: dict[str, object] = {"cpu_count": os.cpu_count()}

    # 1. "Hey Arc" listening on room noise: the always-on part of hands-free mode.
    c = Conversation(NullApi(), lambda: LiveWavSource(noise(a.seconds * 1000, 60)), ConversationSettings(wake_word=True))
    base_mem, t0, c0 = rss_mb(), time.perf_counter(), cpu_seconds()
    c.start()
    c._thread.join(a.seconds + 30)
    wall, cpu = time.perf_counter() - t0, cpu_seconds() - c0
    out["wake_listening"] = {"seconds": round(wall, 1), "cpu_percent_of_one_core": round(100 * cpu / wall, 2),
                             "cpu_percent_of_machine": round(100 * cpu / wall / (os.cpu_count() or 1), 3), "process_rss_mb": round(rss_mb(), 1),
                             "rss_growth_mb": round(rss_mb() - base_mem, 1)}

    # 2. The ARC service and one voice turn.
    tmp = tempfile.mkdtemp()
    svc = ArcService(Settings(data_dir=Path(tmp), port=free_port()), model=None if a.real_model else ScriptedModel(), protect_secrets=False, tts=WindowsSpeech(silent=True))
    svc.start()
    api = ArcApi(svc.settings.port, svc.control_token)
    utter = wav_from_pcm(noise(300) + synth_pcm("Hey Arc, what is the capital of France?") + noise(300))
    stt = []
    for _ in range(3):
        t = time.perf_counter()
        heard = api.transcribe(utter, wake=True)
        stt.append(time.perf_counter() - t)
    t = time.perf_counter()
    reply = api.message("What is the capital of France?")
    arc_s = time.perf_counter() - t
    started = threading.Event()
    t = time.perf_counter()
    first = [0.0]

    def on_event(e: str) -> None:
        if e == "started" and not first[0]:
            first[0] = time.perf_counter() - t
            started.set()

    svc.tts.speak(reply.get("reply", "Paris."), 0.9, threading.Event(), on_event)
    total = time.perf_counter() - t
    out["service_rss_mb_in_process"] = round(rss_mb(), 1)
    out["transcription_s"] = {"runs": [round(x, 2) for x in stt], "text": heard.get("text")}
    out["arc_turn_s"] = round(arc_s, 2)
    out["model"] = "real Qwen (LM Studio)" if a.real_model else "scripted (no model)"
    out["speech_start_delay_s_silent"] = round(first[0], 2)
    out["speech_total_s_silent"] = round(total, 2)
    out["end_to_end_to_first_audio_s"] = round(min(stt) + arc_s + first[0], 2)
    svc.stop()
    print(json.dumps(out, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
