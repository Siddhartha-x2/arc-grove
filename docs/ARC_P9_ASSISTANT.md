# ARC P9: assistant features (JARVIS/FRIDAY-style)

**Status (2026-11-05):** implemented in Python ARC and tested with synthetic data, the fixture router, real
Qwen3.5 9B (including its vision) and real nomic embeddings. There's no UI: everything works through the tray,
voice and the CLI. The same rules still hold:
- Every change is previewed and runs only after you approve it.
- Nothing runs in the background unless you asked for it and approved it.
- Everything stays local.

## What ARC can now do

| Ask ARC | What happens | Guard rails |
|---|---|---|
| "Remind me to call mom in 30 minutes" / "…at 21:00" / "…tomorrow at 9" | `reminder.create` proposes the reminder. Once you approve it, it fires as a tray notification at that time. | Nothing is set until you approve. Fires once. Held back during **quiet hours** (default 22:30–07:00), never dropped. At most 50 waiting. |
| "Tell me when a task becomes overdue" | `watch.create` (overdue): checks Grove once a minute and notifies once per task per day. | Typed watcher, not free-form. Grove offline: no notification, no guess. At most 5 watchers. |
| "Every morning tell me what's due" | `watch.create` (due_today): one notification a day, after quiet hours end. | Same as above. |
| "What are my reminders?" / "Cancel the reminder about mom" | `reminder.list` / `reminder.cancel` (approved). | CLI: `python -m arc_agent.cli reminders`, `cancel-reminder <id>`, `quiet-hours 22:30 07:00`. |
| "What should I work on today?" → "Block my whole plan" | `plan.bundle`: **one approval for the whole plan**. Each step gets its own Clock block in free time, with 5-minute breaks between them. | Steps are applied in order. If Grove refuses one, it stops and says exactly what was and wasn't done (`failed`, `partial`, never `performed`). One Undo reverses every block it made. |
| "Create a routine called study setup: open VS Code, block 45 minutes for DSA" | `routine.create` saves a named routine after approval. | Only two typed step kinds: open an **allowlisted** app, or block 5–240 minutes. Anything else is refused and nothing is saved. At most 8 steps. |
| "Start my study setup" | `routine.run` shows the exact steps and times, then runs them on approval. | Apps not on the allowlist, or Grove being offline, are listed as skipped up front. The Clock block can be undone. |
| "List my routines" / "Delete the study setup routine" | `routine.list` / `routine.delete` (approved). | |
| "Let's wrap up my day" | `review.evening`: what's still open today, overdue, tomorrow, Clock blocks behind and ahead, focus today, and what you did through ARC. | Offers **one** change: move the most urgent unfinished task due today to tomorrow. |
| "Give me my weekly review" | `review.week`: the next 7 days by date, overdue, focus against the weekly goal, changes you approved, goals with no task, and possibly outdated memories. | Read-only. |
| "I usually study best late in the evening" | Chat answers, then **offers** to remember it with a fitting kind (routine, preference, learning, project, commitment, goal). | Saved only if you approve. Questions are never treated as facts. Nothing already saved is offered twice. |
| "What's on my screen?" / "Read this error" | `screen.describe`: captures the primary screen (in memory, at most 1280 px wide) and asks the local vision model about it. | **Off until you run** `python -m arc_agent.cli screen-reading on`. Only the control token can turn it on. Captures only when you ask, never saves or logs the image (the audit log only records that a read happened), and treats text on screen as data. Replies pass through the honesty guard. |

All of these also work when LM Studio is down, if they only read: the evening and weekly reviews and listing
reminders. They say they answered without the model, and any change offer is removed.

## Everyday tools (added 2026-11-05)

| Ask ARC | Tool | Guard rails |
|---|---|---|
| "What's 18% of 3500?", "5 km in miles", "30 c to f", "time in Tokyo", "days until Dec 25", "what day is 2026-12-31", "how's my battery" | `util.answer` (`local_tools.py`) | Computed exactly: safe arithmetic on a parsed syntax tree (no `eval`), fixed unit tables, IANA zones, and Windows' power status. Anything it can't compute exactly gets "I won't guess". Works offline. |
| "Pause the music", "next song", "turn it up", "mute" | `media.control` | Standard Windows media keys only, no app access and no account. Proposed, then confirmed (voice OK). |
| "Start a 25-minute focus on DSA" / "stop focus" | `focus.start` / `focus.stop` | Blocks the time on the Grove Clock only if it's free (otherwise says why not), and sets a focus-end reminder. One session at a time. Undo removes the block. |
| "Brief me every morning at 8" / "wrap up every evening at 21:30" / "turn off the morning briefing" | `rhythm.set` | Sets `briefing_time` / `wrapup_time` after approval. The scheduled wrap-up is delivered as a notification and never leaves a proposal waiting. |
| Tray → **Speak notifications** | assistant setting `speak_notifications` | Off by default. When on, notifications are read aloud, but never during a conversation or while muted. Not yet tried on real speakers. |

## How proactive delivery works

```
scheduler loop (30 s) ──► proactive check (every 60 s)
   reminders due? ── quiet hours? ──► hold until they end
   watchers on?   ── Grove readable? ──► "Overdue in Grove: …" (once per task per day)
        │
        ▼
Scheduler.notify ──► notifications.json (last 50) ──► /v1/notifications
                 └─► live event feed ("notification") ──► tray toast (never spoken unprompted)
```

Reminders, watchers and quiet hours live in `proactive.json`, and routines in `routines.json`, both in ARC's
data folder (`%USERPROFILE%\ARC`).

## Honest results (changed in P9)

A change that runs several steps (a bundle or a routine) and stops part-way returns:
- `failed: true` and `partial: true`
- a sentence naming every step that was done and the one that was refused
- a receipt that undoes what was done

It never returns `performed`. The audit log records it as `partial`.

## Voice

Saying "yes" can confirm `reminder.create`, `watch.create` and `routine.run`, the same as the earlier
reversible changes. `plan.bundle`, `reminder.cancel`, `routine.create`/`routine.delete` and every deletion still
need an on-screen click.

## Tests (2026-11-05)

- `tests/test_assistant_features.py`, 11 offline cases with synthetic data:
  - reminders (lifecycle, quiet hours, parsing, cancel)
  - watchers (once per task, once per day, Grove offline)
  - tray delivery
  - the whole-plan bundle (apply, undo, and a refusal part-way with an exact report)
  - routines (refused steps, unknown apps, run, undo, delete)
  - evening and weekly reviews
  - memory suggestions
  - screen reading (off by default, data URL to the model, nothing written, honesty guard, model offline)
  - the offline fallback
- Plus 1 opt-in real-vision case.
- **Real Qwen 3.5 9B:**
  - It routed every new request: reminder, overdue watcher, routine, evening, week, screen (and stayed off).
  - It offered a memory for "I usually study best late in the evening".
  - Its vision read "ARC TEST 42" from a synthetic image in 3.4 s, and noted the text wasn't an instruction.

## Not done in P9 (needs approval or hardware)

- More apps (email, messages, music, browser): each needs your approval for the account.
- Spoken notifications and a better local voice: they need real speaker and microphone testing.
- The interface (removed by you), and an away-lock.
