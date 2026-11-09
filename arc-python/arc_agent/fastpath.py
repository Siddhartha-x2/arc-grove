"""Requests ARC can route without the model: short, unambiguous questions with one obvious read-only answer
("what time is it?", "what tasks do I have?", "how are my habits?").

Routing through the model costs a full prompt (about 3,300 tokens, 2-6 seconds on this laptop). For these, the
answer doesn't depend on the model's judgement, so the model's routing call is skipped; the tool itself still
runs normally (and chat still writes its reply with the model).

Rules are whole-utterance matches (after removing "hey arc," and end punctuation), never substring searches, and
every target is a read-only tool: a fast route can never propose or perform a change. Anything else, including
any request with more words, goes to the model as before.
"""

from __future__ import annotations

import re
from typing import Callable

MAX_CHARS = 80
_LEAD = re.compile(r"^(hey|hi|ok|okay|yo)?\s*arc[,!.:]?\s+|^(please|so|um+|uh+)\s+", re.I)

_RULES: tuple[tuple[re.Pattern[str], str], ...] = tuple((re.compile(rx, re.I), tool) for rx, tool in (
    (r"(what('?s| is) the )?time( is it)?( now| right now)?|what time is it( now| right now| here)?|(tell me )?the time( please)?|"
     r"what('?s| is) (the date|today'?s date)( today)?|what('?s| is) the date today|what day is (it|today)( today)?|what('?s| is) today", "util.answer"),
    (r"(what are |show( me)? |list |read( me)? )?(all )?my (tasks|to-?dos)( for today| today)?|what tasks do i have( today| left)?|"
     r"what('?s| is) on my (task list|to-?do list)( today)?|do i have any tasks( today)?", "grove.list_tasks"),
    (r"(what('?s| is) the |how('?s| is) the )?weather( like)?( today| now| outside| right now)?|"
     r"is it (going to )?rain(ing)?( today)?|will it rain( today)?", "weather.today"),
    (r"(any |what('?s| is) the |show( me)? the |read( me)? the |the )?(latest )?(news|headlines)( today)?|what('?s| is) in the news( today)?", "news.headlines"),
    (r"how are my habits( going| doing)?|(show|list) my habits|my habits|how('?s| is) my habit tracking( going)?", "habit.status"),
    (r"(what are |show( me)? |list )?my reminders|what reminders do i have|do i have any reminders", "reminder.list"),
    (r"how('?s| is) my (laptop|pc|computer)( doing| running)?( today| right now)?", "pc.status"),
    (r"how much (did|have) i spen[dt]( so far)?( today| yesterday| this week| this month| last week| last month| this year)", "money.summary"),
    (r"brief me|what('?s| is) my plan( for)? today|what do i have today|give me my (daily |morning )?briefing", "briefing.today"),
    (r"(hi|hello|hey|yo)( there)?( arc)?|good (morning|afternoon|evening|night)( arc)?|"
     r"(thanks|thank you)( so much| a lot| very much)?( arc)?|how are you( doing)?( today)?", "chat"),
))
READ_ONLY = {tool for _, tool in _RULES}


def normalize(text: str) -> str:
    t = re.sub(r"\s+", " ", text.strip())
    t = _LEAD.sub("", t)
    t = _LEAD.sub("", t)  # "hey arc, please ..."
    return t.strip(" ?!.,").replace("’", "'")


def route(text: str, computes: Callable[[str], bool] = lambda _: True) -> str | None:
    """The tool for an unambiguous request, or None to ask the model. `computes` confirms that util.answer can
    really answer it exactly (so a fast time/date answer is never a guess)."""
    if len(text) > MAX_CHARS:
        return None
    t = normalize(text)
    if not t:
        return None
    for rx, tool in _RULES:
        if rx.fullmatch(t):
            if tool == "util.answer" and not computes(text):
                return None
            return tool
    return None
