# arc-agent (Python)

ARC is a standalone, local-first personal agent. This directory is its Python core, the future `arc-agent`
repository. It runs with no Grove, no Node companion and no Node ARC. Grove is one optional connector,
reached only through Grove's connector API with a scoped key.

- It needs Python 3.11 or later and uses only the standard library. `pip install .[tz]` adds `tzdata`, which
  is needed only for time zones with DST on Windows.
- The model is the Qwen3.5 9B already loaded in LM Studio at `127.0.0.1:1235`. ARC never loads, downloads or
  replaces a model.
- The service listens on `127.0.0.1:43191` and keeps its data in `%USERPROFILE%\ARC` (override with `--data-dir` or `ARC_DATA_DIR`). It refuses
  ports 43177 (Grove companion) and 43190 (Node ARC).

```bash
python -m arc_agent                       # run the service
python -m arc_agent.cli "/status"         # talk to it
python -m arc_agent.cli doctor           # read-only readiness check (works with ARC stopped)
python -m arc_agent.cli shutdown         # stop ARC cleanly
python -m arc_agent.cli connect-grove https://<your-grove>   # paste the key from Grove Settings → Connect ARC on stdin
python -m unittest discover -s tests -t . # tests
```

Settings come from environment variables: `ARC_DATA_DIR`, `ARC_PORT`, `ARC_LM_PORT`, `ARC_LM_API_KEY` and
`ARC_MODEL_TIMEOUT`.

| Module | Role |
|---|---|
| `config.py` | typed settings, reserved-port refusal |
| `identity.py` | ARC's own profile id |
| `llm.py` | provider protocol and LM Studio adapter (status, structured output, failure codes) |
| `memory.py` | SQLite memory scoped to the profile, confirmed records only, recovers from a corrupt file |
| `secrets.py` | DPAPI credential store |
| `tools.py` | typed tool registry and argument validation |
| `approvals.py` | single-use, expiring proposals and an audit log with no content |
| `sessions.py` | short, bounded conversation context |
| `agent.py` | routing and orchestration |
| `connectors/` | connector contract and registry: `grove.py` (Grove API), `google_calendar.py` (read-only Calendar, sign-in off by default), `files.py` (read-only shared folders), `desktop.py` (allowlisted apps), `github.py` (read-only repos), `http.py` (transport) |
| `timeutil.py` | time-zone helpers: day windows, event clipping, free-window search |
| `preferences.py` | ARC day preferences (zone, waking window, focus length, briefing time) |
| `briefing.py` | the grounded "what's my plan today" briefing |
| `scheduler.py` | once-a-day jobs with receipts and notifications (daily briefing, off by default) |
| `voice/` | push-to-talk voice: `whisper.py` (local whisper.cpp), `windows_speech.py` (+ `.ps1`, spoken replies), `capture.py` (microphone only while talking, one shortcut), `session.py` (record → ARC → speak; confirm by key) |
| `voice_client.py` | the foreground push-to-talk console: `python -m arc_agent.voice_client` |
| `voice/mic.py`, `voice/vad.py`, `voice/conversation.py` | live microphone (open only while listening), voice detection, hands-free conversation with opt-in "Hey Arc" |
| `assistant/` | the Windows assistant: `python -m arc_agent.assistant` (tray, Ctrl+Alt+A, on-screen approvals); see `arc/docs/ARC_VOICE_ASSISTANT.md` |
| `migrate.py` | memory migration CLI: dry run (writes nothing), apply and rollback (backup first, `--yes`) |
| `ui_support.py`, `ui/`, `../ui-app/` | ARC's window, "Intelligence Layer" (Noir · Instrument Serif + Manrope): one-time sign-in, window sessions, live event feed; source in `ui-app/` (`npm run build` writes `arc_agent/ui/`, committed) |
| `migration.py` | memory migration: dry run, identity mapping, atomic apply, rollback |
| `service.py`, `__main__.py`, `cli.py` | loopback HTTP service and the text client |
| `instance.py` | one ARC per data folder (OS lock on `arc.lock`, released on crash) and an exclusive port bind |
| `doctor.py` | read-only cutover readiness check (`cli doctor`); see `arc/docs/ARC_P7_CUTOVER.md` |
| `relocate.py`, `cutover.py` | verified data-folder move; cutover preflight, verify and rollback-check (P7) |
| `context.py` | bounded, labeled model context: confirmed memory, conversation, retrieved data (P8) |
| `proactive.py` | reminders, typed watchers and quiet hours you approve; delivered as tray notifications (P9) |
| `local_tools.py` | exact everyday answers (maths, conversions, world time, dates, battery) and media keys |
| `vision.py` | screen understanding with the local vision model: off until enabled, on request only, never saved (P9) |
| `semantic.py` | memory search by meaning with LM Studio's nomic embedding model; hybrid with word matching, falls back to words |
| `planner.py` | grounded plans and reviews: what to work on, goal plans, behind, projects, what changed (P8); see `arc/docs/ARC_P8_INTELLIGENCE.md` |

Architecture, ownership table and the staged plan are in `../docs/ARC_PYTHON_MIGRATION.md`.
