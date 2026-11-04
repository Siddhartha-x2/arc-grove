"""ARC voice session (ported from arc/voice/session.mjs): push-to-talk →
local transcription → ARC → spoken reply. One press starts recording, the next
stops it; a press while ARC is speaking interrupts it. The microphone is open
only while recording and can be turned off entirely. Proposed changes are
confirmed or rejected by key (y/n), never by voice, so a misheard word can't
change anything."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from typing import Any, Callable, Protocol


class Api(Protocol):
    def transcribe(self, wav: bytes) -> dict[str, Any]: ...
    def message(self, text: str, session_id: str | None) -> dict[str, Any]: ...
    def speak(self, text: str) -> dict[str, Any]: ...
    def stop(self) -> dict[str, Any]: ...
    def confirm(self, proposal_id: str) -> dict[str, Any]: ...
    def reject(self, proposal_id: str) -> dict[str, Any]: ...


class ArcApi:
    """HTTP client for a running ARC service (control token from the ARC folder)."""

    def __init__(self, port: int, token: str, source: str | None = None) -> None:
        self.base, self.token, self.source = f"http://127.0.0.1:{port}", token, source

    def _call(self, method: str, path: str, body: bytes | None, content_type: str) -> dict[str, Any]:
        req = urllib.request.Request(self.base + path, body, {"Authorization": f"Bearer {self.token}", "Content-Type": content_type}, method=method)
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            return json.loads(e.read() or b"{}")
        except OSError:
            return {"error": "ARC is not reachable. Is it running?"}

    def _json(self, method: str, path: str, body: dict | None = None) -> dict[str, Any]:
        return self._call(method, path, json.dumps(body or {}).encode(), "application/json")

    def transcribe(self, wav: bytes, wake: bool = False) -> dict[str, Any]:
        return self._call("POST", "/v1/voice/transcribe" + ("?purpose=wake" if wake else ""), wav, "audio/wav")

    def message(self, text: str, session_id: str | None = None) -> dict[str, Any]:
        return self._json("POST", "/v1/message", {"text": text, "session_id": session_id, **({"source": self.source} if self.source else {})})

    def speak(self, text: str, **voice: Any) -> dict[str, Any]:
        return self._json("POST", "/v1/voice/speak", {"text": text, **voice})

    def stop(self) -> dict[str, Any]:
        return self._json("POST", "/v1/voice/stop")

    def confirm(self, proposal_id: str, via: str | None = None) -> dict[str, Any]:
        return self._json("POST", f"/v1/proposals/{proposal_id}/confirm", {"via": via} if via else {})

    def status(self) -> dict[str, Any]:
        return self._call("GET", "/v1/status", None, "application/json")

    def reject(self, proposal_id: str) -> dict[str, Any]:
        return self._json("POST", f"/v1/proposals/{proposal_id}/reject")

    def notifications(self, after: str | None = None) -> dict[str, Any]:
        return self._call("GET", "/v1/notifications" + (f"?after={after}" if after else ""), None, "application/json")


class VoiceSession:
    def __init__(self, api: Api, recorder: Callable[[Callable[[], None]], Any], show: Callable[[str], None], status: Callable[[str], None] = lambda s: None, speak: bool = True) -> None:
        """recorder(on_started) starts capture now and returns an object with
        stop(), cancel() and result() -> WAV bytes."""
        self.api, self.recorder, self.show, self.on_status, self.speak_replies = api, recorder, show, status, speak
        self.state, self.muted = "idle", False
        self._recording: Any = None
        self._pending: dict[str, Any] | None = None
        self._session_id: str | None = None
        self._worker: threading.Thread | None = None
        self._lock = threading.RLock()

    def _set(self, s: str) -> None:
        self.state = s
        self.on_status(s)

    def _rest(self) -> str:
        return "awaiting-confirm" if self._pending else "idle"

    def _say(self, text: str) -> None:
        if not self.speak_replies or not text:
            return
        self._set("speaking")
        r = self.api.speak(text)
        if r.get("state") == "error" or r.get("error"):
            self.show("(Could not speak; the reply is shown above.)")
        if self.state == "speaking":
            self._set(self._rest())

    def _finish(self, current: Any) -> None:
        try:
            current.stop()  # press() already set "transcribing"
            try:
                wav = current.result()
            except Exception as e:
                self.show(f"Recording failed: {e}")
                return self._set("idle")
            heard = self.api.transcribe(wav)
            if heard.get("error") or not heard.get("text"):
                self.show(heard.get("error") or "I didn't catch that. Press again to retry.")
                return self._set("idle")
            self.show(f"You: {heard['text']}")
            self._set("thinking")
            reply = self.api.message(heard["text"], self._session_id)
            self._session_id = reply.get("session_id") or self._session_id
            self.show(f"ARC: {reply.get('reply') or reply.get('error', '')}")
            if reply.get("proposal"):
                self._pending = reply["proposal"]
                self.show(f"Proposal: {reply['proposal']['summary']} Press y to confirm or n to reject.")
            self._say(reply.get("reply", ""))
            if self.state != "speaking":
                self._set(self._rest())
        except Exception as e:  # never leave the session stuck
            self.show(f"ARC voice error: {e}")
            self._set("idle")

    def press(self) -> None:
        """The push-to-talk action (Enter/Space in the console, or the shortcut)."""
        with self._lock:
            if self.state == "speaking":
                self.api.stop()
                return self._set(self._rest())
            if self.state == "recording":
                current, self._recording = self._recording, None
                self._worker = threading.Thread(target=self._finish, args=(current,), daemon=True)
                self._set("transcribing")
                self._worker.start()
                return None
            if self.state not in ("idle", "awaiting-confirm"):
                return None
            if self.muted:
                return self.show("Microphone is off. Press m to turn it on.")
            self._recording = self.recorder(lambda: self.show("● Listening… press again to stop (30 s max)."))
            self._set("recording")
            return None

    def key(self, k: str) -> None:
        with self._lock:
            if k == "m":
                self.muted = not self.muted
                if self.muted and self._recording:
                    self._recording.cancel()
                    self._recording = None
                    self._set(self._rest())
                return self.show("Microphone off." if self.muted else "Microphone on.")
            if k in ("y", "n") and self._pending and self.state == "awaiting-confirm":
                p, self._pending = self._pending, None
                r = self.api.confirm(p["id"]) if k == "y" else self.api.reject(p["id"])
                self.show(f"ARC: {r.get('reply', '')}")
                self._set("idle")
                self._say(r.get("reply", ""))

    def idle(self, timeout: float = 180.0) -> None:
        if self._worker:
            self._worker.join(timeout)

    def close(self) -> None:
        if self._recording:
            self._recording.cancel()
            self._recording = None
        try:
            self.api.stop()
        except Exception:
            pass
