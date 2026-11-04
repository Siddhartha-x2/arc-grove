"""Test helper: synthesise speech with Windows' built-in voices straight into
memory as 16 kHz mono 16-bit PCM (no file, no speakers). Used to drive the
voice pipeline end to end without a microphone. Synthetic speech, not a human."""

from __future__ import annotations

import base64
import json
import os
import subprocess
import sys

_SCRIPT = r"""
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$req = [Console]::In.ReadToEnd() | ConvertFrom-Json
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
if ($req.voice) { $s.SelectVoice($req.voice) }
$s.Rate = [int]$req.rate
$ms = New-Object System.IO.MemoryStream
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$s.SetOutputToAudioStream($ms, $fmt)
$s.Speak([string]$req.text)
[Console]::Out.Write([Convert]::ToBase64String($ms.ToArray()))
"""


def synth_pcm(text: str, voice: str = "Microsoft Zira Desktop", rate: int = 0) -> bytes:
    if sys.platform != "win32":
        raise RuntimeError("Windows speech only")
    ps = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    r = subprocess.run([ps, "-NoProfile", "-NonInteractive", "-Command", _SCRIPT], input=json.dumps({"text": text, "voice": voice, "rate": rate}).encode(),
                       capture_output=True, timeout=120, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf-8", "replace")[:300])
    return base64.b64decode(r.stdout)


def silence(ms: int) -> bytes:
    return b"\0" * (32 * ms)


def noise(ms: int, level: int = 40) -> bytes:
    """Low background hiss (deterministic), so the detector has a room to learn."""
    import random
    import struct

    rnd = random.Random(7)
    n = 16 * ms
    return struct.pack(f"<{n}h", *(rnd.randint(-level, level) for _ in range(n)))
