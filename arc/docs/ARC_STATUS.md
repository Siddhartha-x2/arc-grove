# ARC × Grove — verified status

**Last updated:** 2026-11-05 (IST), Claude Code, Python P7a session (earlier sections keep their own dates).
Mark every claim VERIFIED (checked directly, with the date) or REPORTED (from a
prior session, not rechecked). Release steps and rollback: [ARC_PHASE2_RELEASE.md](ARC_PHASE2_RELEASE.md).

## Performance pass (2026-11-09, measured; full report in `arc/docs/ARC_PERFORMANCE.md`)

- **Where the time went:** the routing reply (all 11 fields every time, about 3 s of output at 27 tokens/s) and a
  roughly 4,800-token routing prompt. ARC's own Python work is under 50 ms per request.
- **Changes:**
  - The routing reply requires only `tool`, with a compact, byte-identical catalog and prompt start.
  - Fast routes for unambiguous read-only questions (`fastpath.py`). Fast routes only reach read-only tools.
  - Exact local time.
  - Missing fields are filled from the user's words, only for fixed shapes.
  - Plain questions go to chat instead of the calculator; pasted text goes to chat.
  - A 0.25 s model-server check, so offline answers come in milliseconds.
  - The per-call status and connection overhead is gone.
  - Streamed answers in the window. Drafts pass the false-claim filter, and the feed keeps only the newest one.
- **Benchmark** (`python -m tests.bench`, 55 warm requests, original code vs new):
  - p50 3.78 → 1.22 s; p95 12.74 → 5.29 s.
  - Prompt tokens per request 5,215 → 2,624; output tokens 109 → 41.
  - Offline p50 2.05 → 0.005 s.
  - Three wrong answers fixed: the factual question, the local time and the pasted note.
- **Quality:** 54/54 routing checks on Qwen before and after (median 3.72 → 1.17 s); 360 Python tests pass.
- **Live ARC restarted on this code** (owner approved). Read-only checks:
  - "What time is it?" 6 ms; habits 4 ms; spending total 5 ms.
  - London time 1.1 s; "capital of Australia" 2.3 s, answered correctly.
  - The first chat after the restart took 4.6 s (cold).
  - Idle over 30 s: 0.0% CPU, 38–46 MB, 10 threads per process.
- **Not done (needs the owner):** LM Studio settings: 4 parallel slots → 1, and freeing GPU memory, since 7.6 of
  8.15 GB is in use.

## Habits (2026-11-09, local; VERIFIED live)

- **New:** `arc_agent/habits.py` and the tools `habit.create`, `habit.done`, `habit.status` and `habit.delete`.
  - Names, frequency and the day are parsed from the user's text, never from model fields.
  - Check-ins are matched to habit names by word overlap. A tie or no match asks instead of guessing, and the same
    habit in other words ("gym" and "going to the gym") is refused.
  - Every change is confirmed and undoable. Only `habit.done` is voice-confirmable.
  - At most 20 habits, with about 2 years of check-ins each. A damaged `habits.json` reads as empty, and bad
    fields are dropped.
  - The briefing lists open habits. Offline, "how are my habits?" is still answered.
- **Bugs found and fixed:**
  - "I spent 2 hours reading" was read by the spending log as ₹2. Durations and counts are no longer amounts.
  - The eval runner never stopped its temporary ARC, so 48 `arc-evals-*` folders were left in `%TEMP%`. New runs
    leave none; the old folders hold only test data and are left for the owner to delete.
  - The tray icon test was timing-dependent and failed under load.
  - Tests left about 50 database connections open.
- **Live check through the running service:** every proposal was rejected, and `habits.json` is unchanged.
  - Routing to `habit.create`, `habit.done` and `habit.status` was correct.
  - "I spent 2 hours reading" went to chat, not to the spending log.
- **Results:** quality checks 50 of 50 on Qwen 3.5 9B (median about 3.9 seconds); 343 Python tests pass.

## Spending log (2026-11-09, local; VERIFIED live)

- **New:** `arc_agent/money.py` and the tools `money.add`, `money.summary`, `money.budget` and `money.remove`.
  - The tools take only the user's text. Code reads the amounts, the day (today or yesterday) and the category;
    the model never supplies them.
  - In multi-step plans, a money step whose amount the user didn't say is refused (`grounded`).
  - Several expenses in one sentence become one proposal with one undo. A spend with no amount, or a vague one,
    gets a question instead of a guess.
  - Every change is confirmed and undoable. Undoing a delete restores the entry in its original logged order.
  - `money.add` is voice-confirmable; budgets and deletions need the screen.
  - The briefing gets a "Budget:" line only from 80% used. Offline, "how much did I spend…" is still answered
    (before the weekly review route).
  - A damaged `money.json` reads as empty, and bad fields are dropped.
- **Found while testing and fixed:**
  - "Rs. 2,499" was being split at the comma.
  - "…and paid for an auto" was merged into the previous entry.
  - "3 or 4 hundred" was read as 3.
  - After undoing a delete, "my last expense" picked the wrong entry.
- **Live check through the running service:** every proposal was rejected, so the owner's `money.json` was
  unchanged.
  - Two expenses in one sentence came back as one ₹330 proposal.
  - "₹1,200 … yesterday" was dated Nov 8.
  - Budget proposal and weekly total both worked, about 4 seconds each.
- **Results:** quality checks 46 of 46 on Qwen 3.5 9B (median about 3.7 seconds); 331 Python tests pass.

## Laptop health (2026-11-09, local; VERIFIED live)

- **New:** `arc_agent/pc_health.py` and the tool `pc.status`.
  - It reads the system through ctypes (`GetSystemTimes`, `EnumProcesses`/`GetProcessTimes`/`GetProcessMemoryInfo`,
    `GlobalMemoryStatusEx`, `GetDiskFreeSpaceExW`, `GetSystemPowerStatus`, `GetTickCount64`) plus a TCP check to
    1.1.1.1 and 8.8.8.8.
  - No new packages and no shell. App names are shown without folders.
- **Briefing:** gets a "Laptop:" line only for problems worth acting on. It uses a 0.4 ms quick read with no
  network or process scan.
- **Offline:** routing sends "laptop/PC slow, CPU, RAM, disk space" here and keeps "what do you remember" on
  memory.recall.
- **Live reading on the owner's laptop:** about 0.7 seconds, with CPU, memory, disk, battery, uptime and internet
  all read.
- **Results:** quality checks 42 of 42 on Qwen 3.5 9B; 319 Python tests pass.

## Study quizzes (2026-11-09, local; VERIFIED live)

- **New:** `arc_agent/study.py` and the tools `study.quiz` and `study.progress`.
  - Questions come from the passage index; the passages are untrusted, and every question is tied to its source
    file. Questions are validated before use.
  - Grading uses the model (lenient) and falls back to key-word overlap when the model is offline.
  - Quiz state lives in the session. Clear other commands pause the quiz.
  - Progress, missed questions and spaced-repetition intervals (1/3/7/14/30 days) are kept in `study.json`.
- **Live check on the owner's notes:** 5 questions from the BCNF and NF PDFs (about 22 seconds), grading in about 2
  seconds, and hint, skip, stop and progress all worked. The test result was then removed from the owner's
  `study.json`.
- **Found live and fixed:** "from my DBMS notes" matched a file named "DBMS NOTES.pdf" with no normalization in it,
  so the quiz said nothing was found. A named file that doesn't cover the topic now falls back to all notes.
- **Results:** quality checks 40 of 40 on Qwen 3.5 9B (median about 3.5 seconds); 313 Python tests pass.

## Telegram removed (2026-11-09, owner's request)

- The Telegram phone channel (`arc_agent/telegram.py`) is removed, along with its routes, CLI commands, tests and
  the briefing's email-line hook it used. No Telegram token or pairing had ever been stored.
- ARC no longer contacts Telegram in any way.

## Window load time and web search (2026-11-08, local; VERIFIED live)

- **Slow window, measured and fixed:**
  - **Before:** opening took about 17 seconds. The saved Grove (`http://localhost:3000`) wasn't running, a refused
    connection costs about 4.1 seconds on Windows (IPv6 then IPv4), reads were retried, `/v1/overview` makes two
    reads, and the window waited on `Promise.all`.
  - **Changes:**
    - Refused connections aren't retried, and reads fail fast for 30 seconds.
    - A local Grove gets a 0.25-second "listening?" check first.
    - Status stays live (no cache, so revoked keys and outages show at once).
    - The window fills each panel as it arrives.
  - **Measured:** the window shows in about 130 ms, and a down local Grove costs about 0.5 seconds in the background.
- **Web search** (`connectors/web.py`, tool `web.search`):
  - Results from DuckDuckGo HTML, with Wikipedia as a fallback. The top 3 pages are read.
  - Answers cite numbered sources with their links.
  - **Guarded:**
    - It runs only when the request explicitly asks for the web.
    - Only public https pages are read, checked again after DNS and on each redirect (at most 3).
    - Only HTML or text pages are read; scripts and page furniture are stripped.
    - Page text is untrusted.
    - A 10-minute cache, and an off switch the window can't change.
- **Live check:** real search for "python 3.13 release date" returned python.org pages.
- **Results:** quality checks 38 of 38 on Qwen 3.5 9B (median about 4 seconds); 317 Python tests pass.

## Read-only email (2026-11-08, local; VERIFIED in tests, not yet with a real account)

- **`connectors/email_imap.py`:** IMAP over TLS with certificate checks, signed in with an app password.
  - Known provider servers are built in. Any other host must resolve to a public address.
  - The password is saved only after a successful read-only sign-in, and is stored DPAPI-protected.
- **Read-only, enforced twice:**
  - The inbox is opened with `select(readonly=True)` (EXAMINE) and only `BODY.PEEK` fetches are used.
  - `ReadOnlyImap` refuses anything else: STORE, COPY, MOVE, EXPUNGE, a writable select, and fetches without PEEK.
- **Tools and the briefing:**
  - `email.unread` covers senders and subjects from the last 3 days. `email.read` summarises one email with the
    local model; the text is passed as untrusted data, scripts are stripped, and the model is warned about phishing.
  - The briefing gets an email line.
  - **Privacy:** Telegram replaces the briefing's email line exactly and treats both tools as private.
- **Fixed during tests:** an email with an empty plain-text part next to its HTML read as empty.
- **Planning fallback widened:** "and" followed by a clear command (remind, open, start, move...) is now also a safe
  split point; verbs that appear inside titles are excluded.
- **Results:** quality checks on Qwen 3.5 9B, now 36 cases: 36 of 36, median about 3.9 seconds. 307 Python tests
  pass.
- **Needs the owner:** an app password, to try it on the real inbox.

## Weather and news, MCP tools, quality checks, other model servers, Telegram (2026-11-08, local)

All are off until the owner sets them up. Every one is covered by tests (300 Python tests pass, 20 skipped need a
device or real model). Commands are in `ARC_DAILY_USE.md`.

- **Weather and news** (`connectors/feeds.py`): Open-Meteo and the owner's RSS/Atom feeds, shown in the briefing and
  available as `weather.today` and `news.headlines`.
  - Feeds must be https and public: local, private and link-local addresses are refused, and so are names that
    resolve to them, credentials and other ports.
  - XML with a DOCTYPE or entities is refused before parsing. Only titles are kept; everything is cached for 30
    minutes. The window can't change these settings.
  - **Live check:** real Open-Meteo, BBC and The Hindu work.
- **MCP** (`connectors/mcp.py`): stdio servers the owner adds (an absolute `.exe` path, no `.bat`/`.cmd` and no
  shell).
  - Servers run with a minimal environment in their own folder. Tools are registered as `mcp.<server>.<tool>`.
  - Every call is a proposal showing its inputs, unless the owner trusts that tool; servers' own read-only hints
    are ignored. Calls can't be approved by voice or phone.
  - Inputs are checked against a simplified schema. Results are text-only, capped and labelled as external.
  - Requests from the server (sampling) are refused, and so is a 20-second timeout, a bounded queue, at most 5
    servers and 20 tools each.
- **Quality checks** (`arc_agent/evals.py`): 34 routing and planning cases scored against the arguments ARC
  actually uses, in a throwaway profile (removed afterwards).
  - **Qwen 3.5 9B:** 34 of 34, median about 4 seconds.
  - The first run found a real gap ("open X and then start a focus session" planned as one step). It's fixed with a
    fallback that routes each part separated by "then", "after that" or ";", with the whole request as context.
- **Other model servers** (`OpenAICompatProvider`, `cli model-server`): any OpenAI-compatible server, always on
  127.0.0.1. A bad setting falls back to LM Studio, and a refused change keeps the working setting.
- **Telegram** (`arc_agent/telegram.py`): the owner's own bot, with one paired private chat. Strangers are ignored
  silently, and five wrong pairing codes cancel pairing.
  - **Approvals:** from the phone, only what voice could approve.
  - **Privacy:** private answers, including private steps inside plans, stay on the PC by default.
  - **Limits:** 20 messages per 10 minutes. The token is DPAPI-protected and never shown, and settings are written
    safely under a lock.
- **Security review findings, all fixed with tests:**
  - plans leaking private steps to the phone
  - feed DNS pointing at local addresses
  - guessing pairing codes
  - an MCP queue flood
  - the tool reload crashing when a server had several tools
  - leftover temp profiles
- **Needs the owner:** a bot token and pairing for Telegram, any MCP server to add, the weather place and news
  feeds. Gmail is not built, because it needs Google sign-in approval.

## Questions about documents (2026-11-08, local; VERIFIED in tests)

- **New tool `files.ask`:** answers from the passages of the user's shared documents, with numbered citations and
  clickable source cards. The model answers only from the passages and must say when the answer isn't there. An
  optional target limits the answer to one file.
- **Index:**
  - `FileIndex` now stores overlapping ~900-character passages per document (`chunks`, `chunks_fts` with FTS5/BM25,
    and `chunked`). Each passage gets a nomic meaning vector, and results are fused by rank.
  - Passages read up to 120,000 characters per document (`extract(path, limit)`; the document text used for search
    stays at 12,000).
  - Existing indexes gain passages automatically. While the index is behind, refreshes come back after 60 seconds
    instead of 20 minutes.
- **Tests:** 263 Python tests pass, including 8 new ones: passages deep in a long file, citations, nothing-found,
  one-file answers, the model offline, unsharing, an old index upgrading, changes being picked up, and meaning search.
- **Not yet measured:** answer quality on the owner's real notes with Qwen, and query speed once every passage has a
  vector. Meaning ranking compares vectors in plain Python, which is fine for thousands of passages.

## Multi-step requests (2026-11-08, local; VERIFIED)

- **New:** `arc_agent/multistep.py`. Requests with several actions are split by the model into up to five typed
  steps.
  - Look-ups run at once.
  - Changes next to each other become one approval (`plan.run`). Steps that come after a change continue after the
    approval (`next` in the confirm reply, the window and voice).
  - Undo reverses a group, newest change first.
  - The plan stops and reports exactly what was done at a step that needs the user or fails.
  - Requests with a single action skip the planner.
- **Fixed:** `files.move` never received its destination from the router (there was no `destination` field), so
  "move X to Y" always failed. Fixed for single requests and plans.
- **Tests:** 255 Python tests pass (20 skipped need a device or real model), including 11 new multi-step tests.
- **Real Qwen 3.5 9B:** split six sample requests correctly, planning only (nothing ran), in about 7 to 18 seconds
  each.
- **Not checked:** clicking through a plan in the real window, and approving a plan by voice on the real device.

## ARC × Grove decoupling (2026-11-08, local; nothing deployed)

- **Removed from Grove (this branch):** Local Coach, the Grove voice assistant, the briefing Listen button,
  "Talk to Grove", the coach card, the companion pairing hand-off and the Install Grove startup instructions. The
  browser suites for that UI went with them.
- **Kept:** Grove's productivity features, the five themes, the Clock, DailyPilot data, the connector API and
  Connect ARC. The companion code and its contract libraries also stay until the companion is retired.
- **New in ARC:** an opt-in model warm-up (`model-autostart`), so ARC no longer depends on Grove's startup to
  load Qwen.
- **Tests:** the build, 8 offline suites, the Grove UX browser suite, both connector suites and 244 Python tests
  pass.
- **Startup switch applied (owner approved):** ARC loads Qwen itself after sign-in, and Grove's startup shortcut is
  removed, so Grove no longer opens by itself.
- **Waiting for approval:** a Grove deploy, companion retirement and a push.
- **Details:** [ARC_GROVE_DECOUPLING.md](ARC_GROVE_DECOUPLING.md).

## Architecture correction (2026-11-04)

ARC is now being separated from Grove (see `ARC_INDEPENDENT_ARCHITECTURE.md`).
Verified locally on `arc/claude-handoff`:

- The standalone ARC service runs, remembers and converses with no Grove (`test:arc:standalone`).
- Grove connector API v1 works end to end with a separate ARC process: headless read,
  proposal, confirmation, saved in Grove with a receipt, Undo, stale and scope
  refusals, revocation. This passed with the fixture model and with real Qwen
  routing (`test:arc:grove-connector`).
- Grove works with ARC stopped (`check-ux-browser`, 16 checks, local dev server).
- **Grove connector stage 1 (2026-11-04):** ARC can create, complete and delete
  tasks, put a task on the Grove Clock at a time and move or remove it, and read
  focus records. Each change needs your confirmation, has a receipt and can be
  undone. Delete needs its own permission. Settings → Connect ARC issues and
  revokes keys. 15 live checks passed with the fixture model and with real Qwen
  (`test:arc:grove-connector`), plus `test:grove:connector-ops`.
- **ARC stage 2 (2026-11-04):** "what's my plan today?" gives a grounded briefing
  from Grove tasks, Clock and focus, Calendar when connected, and memory. Missing
  sources are stated, conflicts flagged, and a free slot is offered as a Clock
  proposal. `test:arc:briefing` passes offline; the live Grove run passed with
  fixture and real Qwen, including confirming the suggested slot and Undo.
- **ARC stage 3 (2026-11-04):** the Google Calendar connector now lives in ARC
  (profile-keyed, ARC DPAPI store, callback on ARC's port, any IANA zone).
  `test:arc:google-calendar` passes against simulated Google. Real sign-in is
  still disabled and unverified.
- **ARC stage 4 (2026-11-04):** reviewed, reversible memory import from a Grove
  memory export or a plain list (`node arc/node/cli.mjs memory-import <file>`, then
  accept, edit or skip each record and commit; `import-undo` reverses it).
  `test:arc:memory-import` passes. Grove is never contacted.
- **ARC stage 5 (2026-11-04):** push-to-talk voice in a console client you start
  yourself (`npm run arc:voice`).
  - **Shortcut:** Ctrl+Alt+Space, or the first free fallback. On this laptop that's Ctrl+Alt+A, because Ctrl+Alt+Space is taken.
  - **Speech:** local transcription takes about 0.8–0.9 s; spoken replies use Windows speech and can be interrupted.
  - **Safety:** proposals are confirmed by key only, `m` mutes the microphone, and the microphone is open only while you talk. No audio is stored.
  - **Tests:** `test:arc:voice` passes with a synthetic recording and silent synthesis.
  - **Not tested:** a physical microphone and speakers.
- **ARC stage 6 (2026-11-04):**
  - **Apps:** an allowlisted launcher ("open VS Code" → confirm).
  - **Files:** read-only, in folders you share.
  - **GitHub:** read-only commits and pull requests.
  - **Scheduler:** an optional daily briefing at a time you set, shown and spoken in the voice window.
  - **Tests:** `test:arc:connectors` and `test:arc:scheduler` pass with a fake launcher, a trap folder and simulated GitHub. Real Qwen routed all new request types correctly.
  - **Not exercised:** real app launches and real GitHub calls.
- **ARC stage 7 (2026-11-04, local):** the in-Grove ARC prototype is retired.
  - **Removed:** the ARC panel, memory editor, `/api/arc/context` and the companion `/arc/*` routes.
  - **Grove keeps:** Settings → Connect ARC, including export of legacy memory in ARC's import format. Local Coach and voice stay, as deployed, and legacy `state.arc` data stays valid.
  - **Tests:** all remaining offline suites and the build pass. Browser suites pass: UX, Local Coach, startup and live connector + Settings in Chrome; briefing and voice in Brave and Opera.
  - **Not done:** splitting `arc/` into its own repository (approval).
- Not deployed. Production Grove has no connector API yet. The combined Phase 2
  Grove UI is **on hold**: it should not be deployed as-is.

## ARC window rebuilt: "Intelligence Layer", Noir (2026-11-05, owner's design)

The owner supplied a design concept (Noir · Instrument Serif + Manrope) and asked for it to be built. The window
is back, rebuilt from that design. Details are in ARC_VOICE_ASSISTANT.md → "The ARC window".
- **Built (first pass):** the planet canvas, the phase line, a brief from real data, approvals with Undo, Up next,
  the memory constellation, Activity, the composer with a mic, three accents and text sizes, the pages, and a phone layout.
- **Redesigned the same evening** after the owner said it looked like a demo. It is now a working dashboard:
  a sidebar with system status, a Today view with four real-data tiles, a full conversation thread, and a right
  column for schedule, tasks, reminders, memory and activity. It opens maximized. Codex had left an unfinished
  rewrite of the same files; at the owner's choice it was set aside in `git stash` ("Codex unfinished ARC
  window rewrite"), not merged.
- **New read-only endpoint:** `/v1/activity`, which gives labels only, never request text.
- **Bug found while checking it in the browser, and fixed:** a notification's own id overwrote the live event
  feed's numeric id, so `/v1/events` failed with a 500 after any reminder or briefing. That broke the tray's live
  feed too. `EventFeed.publish` now always keeps its own fields, and there's a regression test.

VERIFIED 2026-11-05:
- **Python suite:** 219 run, 20 opt-in skipped, all pass, including the new window-safety test (CSP, bundled
  fonts, no remote resources, no unsafe HTML) and the event-feed regression.
- **Type checks and builds:** `tsc` for the window and the repo pass, and so do the window build and
  `npm run build`.
- **In the built-in browser against a demo ARC with synthetic data:**
  - 1440×900 and 375×812 both work.
  - A brief chip sent a real request and got a grounded plan.
  - Save stored the waiting memory (8 → 9 kept).
  - The Ember and Amber accents and the larger text size apply.
  - `/v1/events` returns 200 and long-polls.
  - No sideways scroll on a phone.
- **NOT verified:** the in-window microphone with a real voice, which needs the browser's permission on the real
  PC.

## Everyday tools (2026-11-05)

Added to make ARC useful every day. All are local, and every change needs approval. The owner's guide is
[ARC_DAILY_USE.md](ARC_DAILY_USE.md).
- **Exact answers (`util.answer`):** maths and percentages, unit conversions, world time, dates, days until a
  date, battery. Computed, never guessed, and they work offline.
- **Media keys:** play/pause, next, previous, volume, mute.
- **Focus sessions:** a Clock block if it's free, plus an end reminder.
- **Daily rhythm:** morning briefing and evening wrap-up as scheduled notifications.
- **Spoken notifications:** opt-in, never during a conversation.
- **Bug found and fixed:** dates such as 2026-11-04 were read as subtraction in the new arithmetic check, in both
  the offline fallback and the test router. Dates are now removed before that check.

VERIFIED 2026-11-05:
- **Python suite:** 218 run, 20 opt-in skipped, all pass. This includes `test_daily.py` (7) and a quick-answer
  table: 15% of 2400 = 360, 5 km = 3.1069 miles, 30 °C = 86 °F, days until Dec 25 = 50, a refusal for 1/0, and
  no `eval`.
- **Real Qwen + nomic + vision:** 39/39.
  - New daily routes: 18% of 3500 → 630, Tokyo time, pause music, a 30-minute focus, a morning briefing at 08:00.
  - This run happened before the date fix, which only touches offline routing and the test router.
- **Repo:** all 14 suites, `npx tsc --noEmit` and `npm run build` pass.
- **Not run again for this change:** the live local Grove test. The connector code is unchanged; it last passed
  15/15 checks.
- **NOT verified:** media keys reaching a real player, spoken notifications on real speakers (DEFERRED). The
  owner's running ARC doesn't have these until it is restarted.

## P9 assistant features (2026-11-05)

New, all local and all approval-gated (details: [ARC_P9_ASSISTANT.md](ARC_P9_ASSISTANT.md)):
- **Reminders and watchers:** reminders, plus "overdue" and "due today" watchers. They respect quiet hours and
  arrive as tray notifications that are never spoken unprompted.
- **Whole-plan bundles:** "block my whole plan" in one approval, with one Undo.
- **Personal routines:** typed steps only, either an allowlisted app or a focus block.
- **Evening wrap-up and weekly review.**
- **Memory suggestions:** offered when you mention lasting facts in chat, saved only on approval.
- **Screen understanding:** uses the local Qwen vision model. Off until `cli screen-reading on`; the image is
  never saved.
- **Bug fixed:** a multi-step change that stopped part-way was marked `performed`. It is now `failed` + `partial`
  with an exact report.

VERIFIED 2026-11-05:
- **Python suite (`npm --prefix arc/node run test:python`):** 210 run, 19 opt-in skipped, all pass, including
  `test_assistant_features.py` (11 offline cases).
- **Real models together:** real Qwen 3.5 9B + nomic + vision, 38/38 (`test_real_qwen`, `test_semantic`,
  `test_assistant_features`).
  - Every new intent routed correctly.
  - The vision model read "ARC TEST 42" from a synthetic image in 3.4 s.
  - Screen reading stayed off by default.
- **Live local Grove with real Qwen:** 15/15 connector checks passed.
  - The synthetic voice scenario failed once under heavy load: whisper got no clear text on one utterance, and
    the run took 555 s instead of about 200 s.
  - It passed on a rerun with normal timings: transcribe 0.84 s, ARC 2.74 s, speak 0.44 s. It is recorded as
    flaky under load, not a clean pass.
- **Repo scripts:** all 14 suites, `npx tsc --noEmit` and `npm run build` pass. No Grove app code changed.

NOT verified: real microphone, speakers, wake word, and real tray toasts on screen (DEFERRED). The owner's running
ARC still runs the code from before P9 until it is restarted.

## Python cutover: ACTIVE (2026-11-05, owner-approved)

**Python ARC is now the primary ARC.** The owner ran `cutover startup install --yes`. VERIFIED by Claude
afterwards:
- `startup status` shows `ARC Assistant.lnk` → `pythonw.exe -m arc_agent.assistant`.
- The Startup folder holds ARC Assistant, Grove Intelligent Startup (unchanged) and Send to OneNote.
- `doctor` reports Ready, 0 problems, 0 warnings.
- `cutover verify` passes.
- Node ARC is stopped and kept as the rollback runtime (`cutover rollback-plan`).

Still to do:
- a week of daily use, then freeze `arc/`
- a real-sign-in check after the next reboot (owner)
- the deployed-Grove update and the real voice checklist, at the end


The owner approved the cutover. All the other runbook steps were already done:
- data moved
- no Node memory to migrate
- Grove connected (local)
- Node ARC stopped

The last step adds Python ARC to Windows startup. `python -m arc_agent.cutover startup install --yes` adds one
shortcut, `ARC Assistant.lnk`, and `startup remove --yes` takes it out again. Tested in a temporary folder: it
installs, is idempotent, removes only ARC's own shortcut, never replaces a foreign shortcut with the same name,
and needs `--yes`.

Claude's session was blocked from creating the real startup entry (a safety rule against persistence), so the
owner runs the command. Until it is run, Python ARC is not in Windows startup; check with
`python -m arc_agent.cutover startup status`.

## Memory search by meaning (2026-11-05)

ARC now finds memories by meaning as well as by words: "getting a car" finds "buy a new vehicle". It uses
`text-embedding-nomic-embed-text-v1.5`, which was already in LM Studio, so nothing was downloaded or installed.
Vectors stay in ARC's own SQLite file, and forgetting a memory deletes its vector. If embeddings are unavailable,
ARC falls back to word matching. Details are in [ARC_P8_INTELLIGENCE.md](ARC_P8_INTELLIGENCE.md#memory-search-by-meaning-semanticpy-added-2026-11-05).

VERIFIED 2026-11-05:
- **Python suite:** 196 run, 17 opt-in skipped, all pass. This includes `test_semantic.py` (11 offline cases).
- **Real models:** real nomic and real Qwen together, 25/25 (`test_real_qwen` 13 + the semantic set), including
  the real-model check car → vehicle, APIs → backend, focused study → deep work.
- **Routing fix:** "Summarize my project plan" (a file) was once routed to `review.projects`. The tool descriptions
  were sharpened, and the case then passed 3 out of 3 runs.
- The owner's running ARC still runs the code from before this change until it is restarted.

## Python P7 tooling + P8 personal intelligence (2026-11-05)

**Stage reached:**
- P7 preparation is complete.
- P8 (personal intelligence) is implemented and tested.
- P7b, the actual cutover, still waits on the owner's approval.

Details: [ARC_P7_CUTOVER.md](ARC_P7_CUTOVER.md) §2a and [ARC_P8_INTELLIGENCE.md](ARC_P8_INTELLIGENCE.md). No UI
was added.

**P7 added:**
- `relocate`: a verified, idempotent data move that never overwrites newer data.
- `migrate apply/rollback`: takes a verified backup first, needs ARC stopped and `--yes`, keeps original
  timestamps and source provenance, and never duplicates a record that was already migrated.
- `migrate dry-run`: now truly writes nothing. Before, a read-only SQLite open could leave a `-shm` file.
- `cutover preflight/verify/rollback-check/rollback-plan`.

**Data location:** `%USERPROFILE%\ARC` stays the default. The owner preferred `%LOCALAPPDATA%\ARC\python`,
but that is the exact folder Store Python redirects. The approved move to `%USERPROFILE%\ARC` is complete and
verified, and was not repeated.

**P8 added:**
- **Memory:** schema v2 (provenance, superseding corrections, freshness, the `plan` kind; v1 upgrades in one
  transaction).
- **Context:** `context.py` builds a bounded, labeled context that treats app text as data.
- **Follow-ups:** session-scoped and thread-local ("what if I only have one hour?", "why?", "save this plan").
- **New tools:**
  - `plan.next`: deterministic ranking with one Clock proposal.
  - `plan.goal`: model milestones labeled as suggestions, with deterministic questions.
  - `review.behind`, `review.projects`, `review.changes`.
  - `memory.correct` and `memory.forget`.
- **Honesty:** every reply carries a `basis`, `performed: true` is set only after a confirmed tool ran, and chat
  claims of actions are removed and audited.
- **Offline:** a read-only fallback when the model is off.
- **Router:** the prompt now explains memory kinds. Real Qwen had filed a dated event as `plan`; it now files it
  as `commitment`.

VERIFIED 2026-11-05 (synthetic data; no real microphone, speaker or wake word):
- **Python suite (`npm --prefix arc/node run test:python`):** 181 run, 13 opt-in skipped, all pass.
  - `test_p8.py` (24) and `test_p7.py` (20) are included.
  - Four older expectations were updated for deliberate behavior changes:
    - the confirm result now includes `performed`
    - "plan my day" while the model is offline now gets the read-only answer
    - the synthetic voice utterance "what should I work on today" now reaches the planner
    - a raw-SQL test now names its columns for schema v2
- **Real Qwen 3.5 9B:** `tests.test_real_qwen` 13/13, including the plan, the one-hour follow-up, the
  multi-step request, the goal plan, both reviews and the correction.
- **Cutover tools on the owner's PC:**
  - `cutover preflight` passed: doctor clean, one active agent, no Node memory to migrate.
  - `cutover rollback-check` passed: Node ARC started and answered in a throwaway folder.
- **Live local Grove with real Qwen** (`tests.test_live_grove`, disposable `@grove.test` accounts, cleaned up):
  - 2/2 tests, all 16 connector checks. They cover read, propose, approve, reject, Undo, priority, the Clock
    (overlap refused), focus, stale-revision refusal, idempotent retry, scopes, rate limit, offline and the
    voice scenario.
  - Voice timings: transcribe 1.54 s, ARC 3.72 s, speak 0.76 s.
- **Repo scripts, all pass:**
  - `test:arc:connectors`, `test:arc:hardening`, `test:grove:connector-ops`, `test:arc:standalone`,
    `test:arc:briefing`, `test:arc:google-calendar`, `test:arc:memory-import`, `test:arc:voice`,
    `test:arc:scheduler`
  - `test:local-ai`, `test:voice`, `test:briefing`, `test:startup`
  - `npx tsc --noEmit` and `npm run build`
  - No Grove app code changed.

NOT done (approval or deferred):
- The owner's running ARC still runs the pre-P8 code. Restarting it upgrades its memory file from schema v1 to v2
  (0 records today; transactional, keeps every record). Replacing the running agent needs the owner's go-ahead.
- Actual cutover, startup entry, real Node memory migration and the Grove key are approval items.
- **DEFERRED, NOT VERIFIED:** real microphone, physical speaker playback, the hotkey in real applications, and
  wake-word accuracy.

## Python P7a: stabilization and cutover preparation (2026-11-05)

**Stage reached:** P1–P5 done. P6 has nothing to migrate from Node; the Grove legacy export waits for the owner.
**P7a (preparation) is done. P7b (the cutover itself) is not started and needs approval.**
Runbook, rollback, recovery and the owner's voice checklist: [ARC_P7_CUTOVER.md](ARC_P7_CUTOVER.md).
The UI stays removed, and nothing in P7 needs a window.

Changed:
- **Duplicate agents:** a second ARC could bind 43191 alongside the first, because of Windows `SO_REUSEADDR`
  (reproduced). It is now refused: the port is bound exclusively and an OS lock on `arc.lock` allows one ARC per
  data folder. A second start exits with code 3. A crash releases the lock.
- **Grove reads:** retried once on a network error or a 502/503/504. Writes are never retried.
- **New commands:** `cli doctor` (read-only readiness) and `cli shutdown`.
- **Tray → Open settings:** opens the real settings file.
- **Tests:** `tests/test_p7.py` (17).

**Found, then fixed with the owner's approval (same day):** ARC runs on the Microsoft Store Python, which
silently stored ARC's data inside its app package (`%LOCALAPPDATA%\Packages\PythonSoftwareFoundation.Python.3.13_…\LocalCache\Local\ARC\python`),
not at `%LOCALAPPDATA%\ARC\python`. Resetting or uninstalling that Python would delete it. Moved to
`%USERPROFILE%\ARC`, now the default:
- **Copy:** 8 files, SHA-256 verified.
- **Identity:** the same profile id. 0 memory records, as before.
- **doctor:** Ready, 0 problems, 0 warnings.
- **Old copy:** kept as a backup.
- **Guard:** ARC refuses to start fresh (exit code 4) while its data is still only in the old folder.
- **Tests:** 3 more in `test_p7.py` (20 in total).

VERIFIED 2026-11-05:
- `npm --prefix arc/node run test:python`: 157 run, 13 opt-in skipped, all pass (154 before the data-folder tests).
- `tests/test_p7.py`: 20 pass. They cover the owner's acceptance list:
  - A: a normal question is answered.
  - B: approved memory survives a restart.
  - C: Grove tasks and the Clock are readable.
  - D: a proposal changes nothing.
  - E: approval applies exactly once, and a second confirm is refused.
  - F: rejection changes nothing.
  - G: Undo restores.
  - H: Grove offline is handled.
  - I: LM Studio off is handled.
  - J: unknown tools are refused, there are no secrets in files or status, origins and tokens are enforced, and
    profiles are isolated.
  - K: the microphone is never opened with "Hey Arc" off, and it's off by default.
  - L: the removed window isn't needed, and `/ui` returns 404.
  - Plus a real process kill (crash recovery), a duplicate process refused, and retries.
- Real Qwen 3.5 9B in LM Studio: `tests.test_real_qwen` 10/10.
- Live local Grove (`npx vinext dev`, disposable `@grove.test` accounts, cleaned up) with real Qwen:
  `tests.test_live_grove` 2/2, all 16 connector checks. This includes the voice scenario: synthetic speech →
  whisper.cpp → Qwen → Grove propose, edit by voice, spoken yes, verified. Mean timings: transcribe 0.89 s, ARC
  2.73 s, speak 0.49 s.
- Node rollback runtime and Grove:
  - `test:arc:standalone`, `briefing`, `google-calendar`, `memory-import`, `voice`, `connectors`, `scheduler`,
    `hardening` and `test:grove:connector-ops`
  - `test:local-ai`, `test:voice`, `test:briefing`, `test:startup`
  - `npx tsc --noEmit` and `npm run build`
  - all pass, with no Grove app code changed
- The owner's running ARC was restarted on this code:
  - `doctor` reports Ready (0 problems, 2 warnings, both the Store Python location).
  - A second `python -m arc_agent` against it was refused with exit code 3.
  - The companion (43177) and LM Studio were not touched.

NOT verified: anything on the real microphone or speakers. Synthetic speech and fake audio sources don't count.
The owner's checklist is in ARC_P7_CUTOVER.md §6.

## ARC window design removed (2026-11-05, owner's request)

The owner wasn't happy with the window's design and polish, so the design is deleted to be redone later:
- `arc/python/ui-app/` (the React source)
- `arc_agent/ui/` (the built page)

It is recoverable from git history (`90568e1`). The backend a new design will use stays:
- serving `/ui`, one-time sign-in and window sessions
- `/v1/events`, `/v1/overview` and `/v1/skills`

The tray hides "Open ARC window" while no design exists, and `cli window` says so. The voice assistant and
tray are unchanged. The sections below describe the removed design.

## ARC window UX and Ambient mode (2026-11-05)

UX only, with the same black-and-gold look (commits `ca502c6`, `90568e1`):
- command palette (Ctrl+K or /)
- decision dock (Y/N)
- undo bar (U, 8 s)
- Today timeline in the rail
- tap-or-hold talk
- a time-aware first action
- slash autocomplete
- message actions
- New chat
- **Ambient mode:** an idle desk display with a day ring, a big clock, now/next and ARC's last reply.

`/v1/overview` now also returns `blocks`, `day_start`, `day_end` and `minute`. Details are in
[ARC_VOICE_ASSISTANT.md](ARC_VOICE_ASSISTANT.md#the-arc-window).

VERIFIED 2026-11-05:
- `npm --prefix arc/node run test:python` (`python -m unittest`): 136 run, 13 opt-in skipped, all pass.
- `tsc` and the Vite build pass.
- In the built-in browser against a demo ARC with synthetic data:
  - The palette, dock approval with Y, the undo bar with U, slash autocomplete and the Today timeline all work.
  - Ambient mode starts on its own after the idle timeout, shows the current block with time left and what's
    next, wakes on Y without passing the key on, and fits an 800×450 window.
- Fixed during the check: the palette sent "ambient" to ARC instead of running the matching command.

Not verified: the Ambient mode card in Settings in a live click-through (it is in the build), and Space-to-talk
from Ambient mode with a real microphone.

## ARC window redesign (2026-11-05)

The window was rebuilt in the owner's black-and-gold design: left nav, glass orb with a silk ribbon, status
steps, quick actions, and a right rail (clock and model, Connected Systems, Next in Grove, Suggestions), plus
full Memory, Actions, Integrations, Skills and Settings views. New read-only `/v1/overview` and `/v1/skills`,
and a `display_name` preference. Every card shows real data: there is no weather, and no fake "connected".

VERIFIED 2026-11-05:
- `npm --prefix arc/node run test:python`: 123 pass, 13 skipped.
- In the built-in browser at 1672×941 and 375×812, against a demo ARC:
  - greeting with the name
  - Next in Grove from the Clock, and suggestions from real tasks
  - a briefing with its card, and a change card approved from Actions, moving to Recent with Undo
  - Skills and Settings
  - phone layout with a bottom nav and no sideways scroll
- Fixed during the check:
  - Squashed rail cards.
  - A briefing hidden behind the short card text.
  - Phone overflow and overlap.


ARC now has its own window, opened from the tray. It shows a live state orb and a chat that includes spoken
turns, approval cards with Approve, Reject and Undo, and push-to-talk (hold Space). The side panel covers Today,
Connections, Memory and Settings. Sign-in uses a one-time code, sessions are accepted only from ARC's own
origin, the page has a strict CSP, and text is never inserted as HTML. See
[ARC_VOICE_ASSISTANT.md](ARC_VOICE_ASSISTANT.md#the-arc-window).

VERIFIED 2026-11-05:
- **`npm --prefix arc/node run test:python`:** 122 pass, 13 opt-in skipped. This includes 9 window tests: security headers,
  one-time codes, same-origin sessions, the forbidden routes, the live feed, approve and undo through the window,
  and the tray opening a signed-in window.
- **In the built-in browser** against a demo ARC (fake Grove, silent speech):
  - sign-in and code removal
  - a chip and a typed request
  - an approval card → Approve → Done with Undo
  - the side-panel pending list
  - all four tabs
  - a spoken turn and the assistant state arriving live
  - reload restoring the conversation
  - phone width with no sideways scroll
- **Fixed along the way:**
  - The orb's state colors are now set on the page root, so every element agrees.
  - ARC now drains unread request bodies, which removes a Windows connection-reset flake on early 403s.

Not verified: the in-window microphone with a real voice (it needs your browser's permission).

## Windows voice assistant milestone (2026-11-05)

Details are in [ARC_VOICE_ASSISTANT.md](ARC_VOICE_ASSISTANT.md). `python -m arc_agent.assistant` runs:
- a tray icon whose color shows ARC's state
- a global shortcut (Ctrl+Alt+A; a conflict is reported)
- hands-free, half-duplex conversation with opt-in "Hey Arc" listening (local whisper.cpp, not a trained
  wake-word model)
- voice detection, spoken replies with a choice of voice and speed, replay and stop
- voice confirmation for low-risk changes, and an on-screen dialog for deletions

Everything below was VERIFIED on 2026-11-05.

| Check | Result |
| --- | --- |
| `npm --prefix arc/node run test:python` | PASS: 113 tests, 13 skipped (opt-in hardware/live tests). This includes the detector, wake phrase, conversation controller, a real Win32 tray and shortcut (press and conflict), the assistant's on-screen approval, and starting/stopping the service process. |
| Synthetic-speech pipeline | Windows-synthesized "Hey Arc" and the commands went through the detector, real whisper.cpp, the ARC service and Grove, and the spoken yes was applied. |
| Acceptance flow, real Qwen + real local Grove | PASS: "Hey Arc, what's the capital of France?" → Paris. Read Grove tasks, proposed "move portfolio research to 7" (as 19:00), edited by voice to 8, confirmed by voice, then checked 20:00–21:00 in Grove. Grove disconnected → "not connected", and ARC still answered "2+2". All 16 live checks pass with real Qwen; 15/15 with the fixture; the Node live test passes; 0 test accounts left over. |
| Real Qwen unit run | PASS 10/10 |
| Performance (`tools/measure_voice.py`) | "Hey Arc" listening on room noise: 1.2% of one core and about 42 MB. Transcription 0.76–0.88 s; Qwen turn 3.1 s; speech start 0.41 s (silent); about 4.3 s from end of speech to first spoken word. |

Fixed during the milestone:
- **Wake prompt:** prompting whisper with "Hey Arc." made it drop the phrase from the transcript. It now names
  the assistant instead (8/8 synthetic phrases correct).
- **Detector:** it now calibrates on room noise first.
- **Tool routing:** Qwen sent a plain question to the echo test tool; that tool is now limited to explicit
  echo requests. A bare hour now means PM.
- **First-run log:** the very first run now also writes to `arc.log`.

**Not verified, and needing you at the PC:**
- a human voice through the real microphone, and the real microphone's idle CPU
- playback through the laptop speakers
- clicking the tray by hand
- the shortcut pressed while VS Code or a browser has focus
- how reliably "Hey Arc" is detected on a real microphone in a real room

The production Grove (`55e1fe4`) does not have the connector API yet; deploying it needs your approval.
Everything ran against the local Grove.

## Stage P6 dry run: real memory (2026-11-05, owner-approved, read-only)

There is nothing to migrate on this PC. `%LOCALAPPDATA%\ARC` does not exist, so the Node ARC has never run
with its real profile here; every earlier run used temporary test folders. `ARC_DATA_DIR` is not set, and the
Python ARC folder (`%LOCALAPPDATA%\ARC\python`) does not exist either. The check only looked at file
metadata, and nothing was created or written. The only other possible source is legacy memory saved in the
retired in-Grove ARC (`state.arc.memory` in production Grove). That is production data, which ARC must not
read. The owner can download it from Grove → Settings → Connect ARC → Export, and P6 can then dry-run that
file (`migration.plan_migration` accepts the Grove export format).

## Python ARC, stage P5: push-to-talk voice (2026-11-05)

Python ARC now has its own voice. You start it with `python -m arc_agent.voice_client`, a foreground console:
- **Talking:** press Enter, Space or the global shortcut (Ctrl+Alt+Space, or the first free fallback) to start and stop talking. Pressing while ARC speaks interrupts it.
- **Keys:** y/n confirm or reject a proposal, m turns the microphone off, and q quits.
- **Transcription:** speech is transcribed locally by the existing CPU whisper.cpp, in memory only. The runtime is found through `ARC_SPEECH_DIR`, then `%LOCALAPPDATA%\ARC\speech`, then (during the transition) the checkout's `.local-speech`.
- **Replies:** spoken with Windows' built-in English voices; the speech script now ships inside the ARC package.
- **What it never does:** listen in the background, use a wake word, run at startup, write audio files, or confirm anything by voice.

Everything below was VERIFIED on 2026-11-05. The microphone was never opened and no speaker played.

| Check | Result |
| --- | --- |
| `npm --prefix arc/node run test:python` | PASS: 93 tests, 12 skipped (opt-in hardware tests), including 9 new voice tests ported from `check-arc-voice.mjs` |
| Real engines | whisper.cpp transcribed the synthetic recording in 1.3–2.3 s. Silent Windows speech took 0.7–1.3 s and stops on interrupt. The capture helper compiles without opening the microphone. The shortcut ctrl+alt+a registered and was released (ctrl+alt+space was taken on this PC). |
| Full voice turn, real Qwen | PASS in 5.2 s: "What should I work on today?" → `briefing.today` → silent spoken reply |
| Regressions | `test:arc:voice`, `test:voice`, `test:local-ai`, `test:arc:standalone`, `test:arc:connectors`, `test:arc:google-calendar`, `test:arc:hardening`, `test:startup` and `tsc` PASS; companion on 43177 untouched |

Not tested: a physical microphone, speaker playback, and the job object that kills whisper.cpp if ARC
crashes (it is created, but a crash was not simulated).

## Python ARC, stage P4: Calendar, files, apps and GitHub (2026-11-05)

Python ARC now has the remaining Node connectors:
- **Google Calendar**, read-only. It uses the single `calendar.events.readonly` scope, PKCE with one-use state, and a loopback-only callback. Only the refresh token and scope are stored, with DPAPI. Reads are bounded and retried, and disconnect revokes access and voids pending sign-ins. It feeds the briefing.
- **Files**, read-only, limited to shared folders. Secret-looking files, tool folders, binaries, files over 64 KB, and links or junctions that lead outside are all refused. File text goes to the model only as untrusted data.
- **Apps**, from an allowlist, with confirmation required. The model can name an app but never supply a path or arguments.
- **GitHub**, read-only, for listed repositories. A token is optional and stored with DPAPI.

**Google sign-in stays disabled.** No OAuth client was created and no consent was started. Enabling it still needs
the owner's approval. Everything below was VERIFIED on 2026-11-05.

| Check | Result |
| --- | --- |
| `npm --prefix arc/node run test:python` | PASS: 84 tests, 11 skipped (opt-in hardware tests), including 12 new P4 tests. Every Node connector and Calendar case is ported, with simulated Google and GitHub and a fake launcher. The junction-escape case ran. |
| Real Qwen | PASS 10/10. At first, "Summarize my project plan" was routed to `chat`; after clarifying the `files.summarize` description and the router hint, it routed correctly in 3 of 3 runs. Calls take 2.4–7 s. |
| Live local Grove (20-tool catalog) | PASS 15/15 with the fixture and 15/15 with real Qwen. Node `test:arc:grove-connector` PASS; 0 test accounts left over. |
| Node regressions | `test:arc:connectors`, `test:arc:google-calendar`, `test:arc:briefing`, `test:arc:scheduler`, `test:arc:standalone`, `test:arc:hardening`, `test:arc:memory-import`, `test:arc:voice`, `test:grove:connector-ops`, `test:local-ai`, `test:voice`, `test:briefing`, `test:startup` and `tsc` PASS; companion untouched |

Fixed along the way: `arc/node/scripts/check-arc-google-calendar.mjs` ran its service on the real clock, but its
synthetic events are dated 2026-11-04, so it failed from 2026-11-05 onward. It now passes the test clock
(`now: () => clock`). That is a test-only change.

## Python ARC, stage P3: briefing and daily job (2026-11-05)

Python ARC now answers "what's my plan today?" (or `/today`) with a grounded briefing. It covers overdue
tasks, tasks due today and in the next three days, the Grove Clock, the calendar (when one is connected),
overlaps, focus and a next step. Any free slot it suggests becomes a Clock proposal. The model may only pick
among the three most urgent tasks. Missing sources are stated, and private memory is never used. There are
ARC day preferences (`/v1/settings`) and a daily briefing job that is off by default. The job is claimed once
per day, a crash leaves it uncertain, and missed days are not replayed. Its result goes to `/v1/notifications`
and never leaves a proposal waiting. Everything below was VERIFIED on 2026-11-05.

| Check | Result |
| --- | --- |
| `npm --prefix arc/node run test:python` | PASS: 70 tests, 10 skipped (8 opt-in hardware tests and 2 that need `tzdata`), including 13 new P3 tests ported from `check-arc-briefing.mjs` and `check-arc-scheduler.mjs`. One run of the full suite reported 1 error that did not recur in 7 later runs, and its traceback was not captured. A likely suspect is a free-port race in a loopback test; it is unconfirmed. |
| Live local Grove, fixture router and real Qwen | PASS 15/15 each, now including the briefing (suggested slot → confirm → Undo). That covers every ARC check in the Node live script; only Grove's own Settings UI check stays in Node. |
| Real Qwen unit run | PASS 7/7. The briefing took 5.2 s; other routed calls took 2.2–4.3 s. |
| Regressions | `test:arc:grove-connector` (Node, live), `test:arc:briefing`, `test:arc:scheduler`, `test:grove:connector-ops`, `test:arc:connectors`, `test:arc:standalone`, `test:arc:hardening`, `test:startup` and `tsc` PASS; 0 test accounts left in local D1; companion untouched |

Time zones: Windows Python has no time-zone database of its own. With the owner's approval, `tzdata` 2026.6
was installed for the current user on 2026-11-05 (`python -m pip install --user tzdata`). The New York DST
tests now pass, and the suite is 72 passing with 8 opt-in tests skipped. Without `tzdata`, Asia/Kolkata and UTC
still work through a fixed offset; zones with daylight saving need `pip install arc-agent[tz]`.

## Python ARC, stage P2: full Grove connector (2026-11-05)

Python ARC now covers all of Grove connector v1. That includes creating tasks, changing priority, completing
and deleting tasks; showing the Grove Clock and putting a task on it, moving it without duplicating, refusing
overlaps and removing it; reading focus records; and Undo by receipt. Every change is a proposal that re-reads
Grove before it is sent. Everything below was VERIFIED on 2026-11-05.

| Check | Result |
| --- | --- |
| `npm --prefix arc/node run test:python` | PASS: 59 tests (7 opt-in tests skipped), including 12 new P2 tests against a fake Grove that enforces scopes, expected state and safe Undo |
| Live local Grove, fixture router | PASS 14/14 checks ported from the Node script, with 0 disposable accounts left in local D1 |
| Live local Grove, real Qwen routing | PASS 14/14 (74 s for the whole run) |
| Real Qwen unit run | PASS 6/6. Routed calls now take 2–4 s, up from 1.1–1.8 s at P1, because the router catalog grew from 6 to 14 tools. |
| Regressions | `test:arc:grove-connector` (Node, live), `test:grove:connector-ops`, `test:arc:connectors`, `test:arc:standalone`, `test:arc:hardening`, `test:startup` and `tsc` PASS. The companion on 43177 was untouched. |

Not ported: the Node daily-briefing live check moves with stage P3. Grove's Settings UI check stays in the
Node script because it tests Grove, not ARC. Undo receipts are held in memory for one ARC run, as in Node.

## Python ARC, stage P1 vertical slice (2026-11-04)

`arc/python/` is a standalone Python ARC core using the standard library only. It runs on 127.0.0.1:43191 with
its own data folder. Architecture and plan: [ARC_PYTHON_MIGRATION.md](ARC_PYTHON_MIGRATION.md). Everything below
was VERIFIED on 2026-11-04.

| Check | Result |
| --- | --- |
| `npm --prefix arc/node run test:python` (offline: core, LLM adapter vs fake LM Studio, Grove connector vs fake Grove, agent, service, real process and CLI, migration) | PASS, 47 tests (7 opt-in tests skipped) |
| Real Qwen, `ARC_REAL_MODEL=1 python -m unittest tests.test_real_qwen` | PASS 6/6: chat, echo routing, Grove read, reschedule proposal then confirm, remember then confirm, timeout code |
| Live local Grove, `ARC_GROVE_TEST_ORIGIN=http://localhost:3000 python -m unittest tests.test_live_grove` | PASS with the fixture router and with real Qwen. Covers: scoped key, read limited to the authorizing account, confirmed reschedule, other account untouched, stale proposal refused, Undo, revoked key reported while ARC keeps working, Grove saves with ARC stopped. Disposable accounts removed (0 left over). |
| Coexistence | The live companion on 43177 kept answering; ports 43177 and 43190 are refused by config |
| Node and Grove regressions after the Python work | `test:grove:connector-ops`, `test:arc:connectors`, `test:arc:standalone`, `test:arc:hardening`, `test:startup`, `test:arc:grove-connector` (live local Grove, run after waiting out the sign-up rate limit) PASS |

Real-hardware timings for the Python vertical slice: the first chat reply took 8.4 s on a cold call; routed
tool calls took 1.1–1.8 s.

Memory migration: tooling is built and tested on synthetic records only. No real memory was read, moved or
deleted.

## History: Phase 2 combined prototype (retired in stage 7)

Kept for the record. These Phase 2 results describe code removed in stage 7; the
`test:arc`, `test:arc:phase2`, `test:arc:calendar` and `bench:arc:qwen` commands no longer exist.

- **Phase 2 combined code: verified, but deployment is on hold** pending the architecture correction. Offline, build, real-Qwen and
  local browser suites (Brave, Opera, Chrome) pass. Not deployed. Physical
  speaker/microphone checks remain (release doc section 4).
- **Real Google Calendar: NOT verified.** OAuth paused by the owner; no client,
  consent or token exists. Only synthetic Calendar behaviour is verified.

## Repository

| Item | State |
| --- | --- |
| Checkout | `C:\Users\siddh\Documents\Codex\2026-09-06\can\work\grove-cloudflare` |
| Branches | `arc/claude-handoff` (working), `master` (`8ac3536`, untouched). Never merge without approval. |
| Private remote | `https://github.com/Siddhartha-x2/arc-grove` (backup by Codex, see `ARC_BACKUP.md`). Claude cannot push; the owner pushes from an authenticated environment. Run `git status -sb` to see how far local is ahead. |
| Commit identity | Repo-local `user.name=siddh`, `user.email=siddhuchaparala@gmail.com`. Codex commits show `Codex <codex@local>`. |
| File owner | Files owned by the Codex sandbox account; a global git `safe.directory` entry lets `siddh` use git. |
| **Live companion source** | **The Windows startup companion runs `scripts/grove-startup.mjs` from this working tree** (VERIFIED via process command line). Whatever branch is checked out when Windows starts it is the live companion. Keep the checked-out branch working and backward compatible with the deployed frontend. |

## Deployment (production unchanged this session)

| Check | Result |
| --- | --- |
| Public site | Responds (VERIFIED 2026-11-04). |
| `/api/arc/context` on production | 404: ARC Phase 1/2 server code is not live (VERIFIED). |
| Live Worker version id | UNKNOWN. Wrangler is not logged in for `siddh`; reading it needs `wrangler login` (owner approval). README reports `88d5b79d-41c1-4deb-8583-2d9f47c5f88b` (Voice v1, `55e1fe4`). |
| Schema | Phase 2 needs **no D1 migration**: ARC data is an optional `arc` key inside existing planner JSON (VERIFIED by code). |
| Rollback data compatibility | The production-era (`55e1fe4`) validator accepts planner JSON containing Phase 2 `arc` data, and its client spreads unknown keys on save (VERIFIED 2026-11-04 by compiling the old validator). |

## Local services (2026-11-04)

| Service | Result |
| --- | --- |
| LM Studio `127.0.0.1:1235` | Qwen3.5 9B Q4_K_M (`qwen/qwen3.5-9b`), context 16384, loaded (VERIFIED). |
| Companion `127.0.0.1:43177` | Running (PID unchanged across all tests this session); rejects requests without an allowed Origin (VERIFIED). |

## Tests run 2026-11-04 on `arc/claude-handoff`

| Command | Result |
| --- | --- |
| `npx tsc --noEmit` | PASS |
| `npm run build` | PASS |
| `npx oxlint` (full repo) | 20 errors, all pre-existing and unchanged: 18 in vendored `components/ui/*`, 1 `hooks/use-mobile.ts`, 1 `scripts/check-daily-pilot.mjs`. No new errors. |
| `test:arc`, `test:arc:phase2`, `test:arc:calendar` | PASS |
| `test:arc:hardening` (new) | PASS: see the coverage list in `ARC_PHASE2_RELEASE.md` |
| `test:local-ai`, `test:voice`, `test:briefing` | PASS |
| `test:startup` | PASS (now isolated on an OS-assigned port; live companion untouched) |
| `bench:arc:qwen` (real Qwen) | PASS, numbers below |
| Secret scan (pattern-based) | Client bundle: no secret names, Google token or private-key patterns. Tracked files: none. `secrets/` and `.env*` never committed. Actual secret values were **not** compared (reading secret files is prohibited). |
| Browser suites | PASS in Brave/Opera/Chrome: ux, arc, arc-phase2, briefing, voice, local-coach-ui, startup (SW cold-cache step skipped). `check-local-ai-browser` not run (targets production and the live companion). Details and recipe: release doc section 3. |
| Physical speaker / microphone | NOT TESTED |

### Real-model benchmark (2026-11-04, `npm run bench:arc:qwen`, 3 runs each)

Intel Core Ultra 9 275HX, 31 GB RAM; Qwen3.5 9B Q4_K_M via LM Studio; synthetic data.

| Request | Median | Min–max |
| --- | --- | --- |
| Local Coach chat, streamed (first byte ~33 ms) | 7.7 s | 4.1–10.1 s |
| Morning briefing, Grove only | 1.44 s | 1.34–2.25 s |
| Memory-aware briefing | 1.36 s | 1.32–1.78 s |
| Calendar-aware briefing (2 synthetic events) | 1.31 s | 1.29–1.84 s |
| Focus-reservation proposal (no model call) | 30 ms | 26–32 ms |

Benchmark process RSS: 117 MiB. GPU/VRAM was not measured.

## Feature status

| Area | Status |
| --- | --- |
| Grove Clock, Time-first UI, five themes, auth, planner, tasks, focus | Deployed (REPORTED). No source change to Clock, themes, auth or layout this session. |
| Local Coach, voice v1 | Deployed (REPORTED); regression suites PASS locally |
| ARC branding, Phase 1 agent | Local, VERIFIED by tests, not deployed |
| Phase 2 memory (account planner JSON, CRUD/export, private default, confirmed+shared+relevant ≤12) | Local, VERIFIED by tests; corrupt-record recovery added |
| Phase 2 actions (create, reschedule, priority, reserve; review/edit/reject; CAS; receipts; Undo) | Local, VERIFIED by tests |
| Calendar connector | Synthetic VERIFIED, including timezone/DST, retry and rate limits. Real OAuth disabled. |
| Automatic spoken briefing | FIXED in code: a startup launch no longer covers the voice controls with the ARC modal (`ca442ef`), and blocked browser speech offers one-click Windows voice. Root cause confirmed: Brave/Opera return `not-allowed` without a user gesture. Physical playback not tested. |
| Real Google Calendar | BLOCKED: owner pause |
| ChatGPT import, proactive monitoring, wake word, mobile cloud AI | Later phases, not started |

## Google Calendar OAuth: paused (unchanged)

The Desktop client "ARC Grove Windows Read-only Calendar Trial" was prepared in
Google Cloud but **not submitted**. No client JSON, consent, token or event read
exists. Sole planned scope: `https://www.googleapis.com/auth/calendar.events.readonly`.
Google Cloud was not opened this session. Details: `ARC_CALENDAR_TRIAL.md`.

## Known risks

1. **Live companion follows the checkout.** A broken branch checked out at sign-in breaks Local Coach/voice for production users of this laptop.
2. Planner timezone is fixed to Asia/Kolkata (contract-pinned). Calendar events from any zone convert correctly, but Grove blocks remain IST wall-clock times. A per-account zone needs a contract change in both frontend and companion.
3. Calendar titles reach Qwen as labelled untrusted data. The output is schema-constrained to supplied IDs and every write needs review, but re-evaluate before adding any model-selectable tool.
4. Memory is D1 account data, not end-to-end encrypted. Deletion retention is described in the release doc.
5. Physical speaker/microphone behaviour is unverified; see release doc section 4.
