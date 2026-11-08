"""Telegram phone channel: off until set up, one paired private chat, strangers ignored, only voice-safe approvals,
private answers kept on the PC, rate-limited, and the token never shown. A fake Bot API stands in for Telegram."""

from __future__ import annotations

import json
import tempfile
import time
import unittest
from pathlib import Path

from arc_agent.config import Settings
from arc_agent.service import UI_FORBIDDEN, ArcService

from .fakes import ScriptedModel, fixture_router, free_port

TOKEN = "123456789:" + "A" * 35
OWNER, STRANGER = 5551, 6662


class FakeBot:
    def __init__(self) -> None:
        self.sent: list[tuple[int, str]] = []
        self.updates: list[dict] = []
        self.urls: list[str] = []
        self.status = 200

    def __call__(self, method, url, headers, body, timeout):
        self.urls.append(url)
        assert url.startswith("https://api.telegram.org/bot"), url
        if self.status != 200:
            return self.status, {}, b"{}"
        name = url.rsplit("/", 1)[1]
        data = json.loads(body or b"{}")
        if name == "sendMessage":
            self.sent.append((data["chat_id"], data["text"]))
            return 200, {}, json.dumps({"ok": True, "result": {}}).encode()
        if name == "getUpdates":
            ups = [u for u in self.updates if u["update_id"] >= data["offset"]]
            return 200, {}, json.dumps({"ok": True, "result": ups}).encode()
        return 404, {}, b"{}"


def msg(uid: int, chat: int, text: str, kind: str = "private") -> dict:
    return {"update_id": uid, "message": {"chat": {"id": chat, "type": kind}, "text": text}}


class TelegramTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.bot = FakeBot()

        def route(text: str) -> dict:
            if text.startswith("remind me"):
                return {"tool": "reminder.create", "text": "drink water", "minutes": "20"}
            if text.startswith("cancel"):
                return {"tool": "reminder.cancel"}
            if text.startswith("what do my notes"):
                return {"tool": "files.ask"}
            return fixture_router(text)

        self.svc = ArcService(Settings(data_dir=Path(tmp.name), port=free_port()), model=ScriptedModel(route), protect_secrets=False,
                              telegram_transport=self.bot)
        self.tg = self.svc.telegram
        self.addCleanup(self.tg.stop)

    def pair(self) -> None:
        self.tg.set_token(TOKEN)
        code = self.tg.start_pairing()["code"]
        self.tg.stop()  # tests drive updates by hand
        self.tg.on_update(msg(1, OWNER, f"/pair {code}"))

    def say(self, text: str) -> str:
        n = len(self.bot.sent)
        self.tg.on_update(msg(100 + n, OWNER, text))
        return "\n".join(t for c, t in self.bot.sent[n:] if c == OWNER)

    def test_off_until_set_up(self) -> None:
        self.assertEqual(self.tg.status()["state"], "not-connected")
        self.tg.start()
        self.assertIsNone(self.tg._thread)
        self.assertEqual(self.bot.urls, [], "nothing contacts Telegram without a token")
        for bad in ("", "abc", "123:short", TOKEN + " x"):
            with self.assertRaises(ValueError):
                self.tg.set_token(bad)
        with self.assertRaises(ValueError):
            self.tg.start_pairing()

    def test_pairing_accepts_only_the_right_code_in_a_private_chat(self) -> None:
        self.tg.set_token(TOKEN)
        code = self.tg.start_pairing()["code"]
        self.tg.stop()
        wrong = f"{(int(code) + 1) % 10**6:06d}"
        for u in (msg(1, STRANGER, f"/pair {wrong}"), msg(2, STRANGER, f"/pair {code}", "group"), msg(3, STRANGER, "hello")):
            self.tg.on_update(u)
        self.assertIsNone(self.tg.chat())
        self.assertEqual(self.bot.sent, [], "strangers get no reply at all")
        self.tg.on_update(msg(4, OWNER, f"/pair {code}"))
        self.assertEqual(self.tg.chat(), OWNER)
        self.tg.on_update(msg(5, STRANGER, f"/pair {code}"))
        self.tg.on_update(msg(6, STRANGER, "what are my tasks"))
        self.assertEqual([c for c, _ in self.bot.sent], [OWNER], "once paired, other chats are ignored, even with the code")

    def test_expired_code_does_not_pair(self) -> None:
        self.tg.set_token(TOKEN)
        code = self.tg.start_pairing()["code"]
        self.tg.stop()
        self.tg._pair = (code, time.time() - 1)
        self.tg.on_update(msg(1, OWNER, f"/pair {code}"))
        self.assertIsNone(self.tg.chat())

    def test_voice_safe_changes_can_be_approved_from_the_phone(self) -> None:
        self.pair()
        r = self.say("remind me in 20 minutes to drink water")
        self.assertIn("Reply yes to approve", r)
        self.assertEqual(self.svc.proactive.pending()[0], [])
        self.assertIn("Reminder set", self.say("yes"))
        self.assertEqual(len(self.svc.proactive.pending()[0]), 1)

    def test_other_changes_need_the_pc(self) -> None:
        self.pair()
        self.svc.proactive.add_reminder("drink water", time.time() + 3600, time.time())
        r = self.say("cancel my drink water reminder")
        self.assertIn("on your PC", r)
        self.assertNotIn("Reply yes", r)
        self.say("yes")
        self.assertEqual(len(self.svc.proactive.pending()[0]), 1, "a phone 'yes' can't approve it")

    def test_private_answers_stay_on_the_pc_unless_allowed(self) -> None:
        self.pair()
        self.assertIn("stays on your PC", self.say("what do my notes say about deadlocks"))
        self.tg.set_share_private(True)
        self.assertNotIn("stays on your PC", self.say("what do my notes say about deadlocks"))

    def test_plans_with_private_steps_stay_on_the_pc(self) -> None:
        self.pair()
        out = {"tool": "plan.run", "reply": "1. Find: x\n2. Notes say: secret exam answers", "plan": [{"tool": "files.find"}, {"tool": "files.ask"}]}
        self.assertIn("stays on your PC", self.tg._render(out, OWNER))
        self.assertNotIn("secret", self.tg._render(out, OWNER))

    def test_guessing_pairing_codes_ends_pairing(self) -> None:
        self.tg.set_token(TOKEN)
        code = self.tg.start_pairing()["code"]
        self.tg.stop()
        guesses = [f"{(int(code) + i) % 10**6:06d}" for i in range(1, 6)]
        for i, g in enumerate(guesses):
            self.tg.on_update(msg(20 + i, STRANGER, f"/pair {g}"))
        self.tg.on_update(msg(30, OWNER, f"/pair {code}"))
        self.assertIsNone(self.tg.chat(), "after five wrong codes even the right one is refused")
        code = self.tg.start_pairing()["code"]
        self.tg.stop()
        self.tg.on_update(msg(31, OWNER, f"/pair {code}"))
        self.assertEqual(self.tg.chat(), OWNER, "the owner can simply start pairing again")

    def test_rate_limit_and_long_messages(self) -> None:
        self.pair()
        for _ in range(20):
            self.say("how are you")
        self.assertIn("lot of messages", self.say("how are you"))
        self.assertEqual(self.say("how are you"), "", "then silence until the window passes")
        self.tg._times = []
        self.assertIn("under 2,000", self.say("x" * 2050))

    def test_polling_and_token_secrecy(self) -> None:
        self.pair()
        self.bot.updates = [msg(10, OWNER, "how are you"), msg(11, STRANGER, "hi")]
        self.assertEqual(self.tg.poll_once(0), 2)
        self.assertEqual(self.tg._offset, 12)
        self.assertEqual(self.tg.poll_once(0), 0, "updates aren't handled twice")
        st = json.dumps(self.tg.status())
        self.assertNotIn(TOKEN, st)
        self.bot.status = 401
        with self.assertRaisesRegex(Exception, "rejected the bot token"):
            self.tg.poll_once(0)
        self.tg.remove()
        self.assertIsNone(self.tg.token())
        self.assertIsNone(self.tg.chat())

    def test_window_cannot_set_up_telegram(self) -> None:
        for route in (("POST", "/v1/telegram/token"), ("DELETE", "/v1/telegram"), ("POST", "/v1/telegram/pair"), ("POST", "/v1/telegram/share")):
            self.assertIn(route, UI_FORBIDDEN)


if __name__ == "__main__":
    unittest.main()
