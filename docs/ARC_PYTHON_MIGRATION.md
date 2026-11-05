# ARC → Python: architecture and staged migration

**Started:** 2026-11-04 (IST), branch `arc/claude-handoff`. The code is in `arc-python/`, which will become the
future `arc-agent` repository. **ARC is a standalone agent; Grove is one optional connector.** Nothing in
`arc-python/` imports Grove code, reads Grove's database, or needs Grove, the Node companion or the Node ARC to
run.

## 1. Architecture

```mermaid
flowchart LR
  subgraph PC["This PC (loopback only)"]
    CLI["arc CLI / future voice + UI clients"] -- "Bearer control token<br/>no Origin, Host checked" --> SVC
    subgraph PY["Python ARC — 127.0.0.1:43191 — %USERPROFILE%/ARC"]
      SVC["service.py<br/>HTTP API"] --> AG["agent.py<br/>orchestration"]
      AG --> TR["tools.py<br/>typed registry"]
      AG --> AP["approvals.py<br/>propose → confirm, audit"]
      AG --> SE["sessions.py"]
      AG --> MEM[("memory.py<br/>SQLite, per profile")]
      AG --> LLM["llm.py<br/>LMStudioProvider"]
      SVC --> ID["identity.py<br/>ARC profile"]
      SVC --> SEC["secrets.py<br/>DPAPI"]
      SVC --> CR["connectors/<br/>registry"]
      CR --> GC["connectors/grove.py"]
      SCH["scheduler.py (no jobs yet)"]
      MIG["migration.py<br/>dry run · apply · rollback"] --> MEM
    end
    LLM -- "OpenAI-compatible" --> LMS["LM Studio :1235<br/>Qwen3.5 9B Q4_K_M"]
    NODE["Node ARC :43190 (arc/)<br/>voice, briefing, Calendar,<br/>files, apps, GitHub"]
    COMP["Grove companion :43177<br/>(untouched)"]
  end
  GC -- "https + scoped gv1 key<br/>/api/connector/v1" --> GROVE["Grove (Cloudflare Worker)<br/>independent app"]
  NODE -. "same connector API" .-> GROVE
```

Rules the design enforces:

- **Model output only selects a tool and fills typed fields.** The router's JSON schema is an enum of
  registered tools plus four string fields. Record IDs come from connector reads, never from the model.
  Unknown tools, unknown arguments, wrong types and over-long values are refused before anything runs.
- **Every change is a proposal.** It is previewed with before and after, single-use, and expires after 10
  minutes. It runs only on an explicit confirm. Grove changes re-read the task and send Grove's
  `expected` state and `revision`, so a stale proposal is refused and nothing is saved. Grove's receipt
  enables Undo.
- **Memory is ARC-owned.** It lives in SQLite under ARC's own profile id, and every query is scoped to that
  profile. The database's CHECK constraints refuse anything not `confirmed`. A corrupt file is set aside and
  a clean store is opened. A newer schema is refused.
- **Credentials** are stored with Windows DPAPI (CurrentUser plus ARC entropy). The Grove key is never written
  to `connectors.json`, logs or the audit file. The audit file holds IDs, tool names and outcomes only.
- **One ARC.** An OS lock on `arc.lock` allows one ARC per data folder, and the port is bound exclusively (Windows'
  `SO_REUSEADDR` would otherwise let a second ARC share 43191). A crash releases the lock.
- **Coexistence.** Ports 43177 (companion) and 43190 (Node ARC) are refused in config. Python ARC uses its own
  data folder, `%USERPROFILE%\ARC`, separate from the Node ARC profile (`%LOCALAPPDATA%\ARC`).
- **Degradation, not failure.** If LM Studio is off, `/status`, `/memory`, `/tasks` and `/echo` still work. If
  Grove is down or its key is revoked, connector status shows it and the rest of ARC keeps working.

OpenJarvis was studied for patterns only, and its runtime was not adopted. The patterns used are the
registry-of-specs tool model, the engine protocol behind one provider interface, the SQLite memory backend,
the audit log, and the scheduler with a persisted store. It has no LM Studio engine, and its Google consent
asks for broad scopes.

## 2. Who owns what during the migration

| Responsibility | Python ARC (`arc-python/`) | Node ARC (`arc/`) | Grove |
|---|---|---|---|
| Process, port, data folder | **43191**, `%USERPROFILE%\ARC` | 43190, `%LOCALAPPDATA%\ARC` | Worker + D1 |
| Identity / profile | **own profile.json** | own profile | Grove accounts |
| Orchestration, routing, tool registry | **yes** (vertical slice) | yes (full feature set) | — |
| LLM provider (LM Studio Qwen) | **yes** | yes | — |
| Persistent memory | **SQLite, new** | JSON (current source of truth) | legacy `state.arc.memory` export only |
| Approvals / audit | **yes** | yes | receipts for its own data |
| Grove connector | **full v1: tasks, Clock, focus, Undo** (P2) | full v1 (fallback) | owns `/api/connector/v1` |
| Briefing | **yes** (P3; calendar source arrives with P4) | yes (fallback) | — |
| Google Calendar connector | **yes** (P4; sign-in disabled until the owner approves) | yes (fallback; OAuth trial paused) | — |
| Files / apps / GitHub connectors | **yes** (P4) | yes (fallback) | — |
| Voice (whisper.cpp, Windows speech) | **yes**: push-to-talk (P5) plus the Windows assistant (tray, shortcut, hands-free, opt-in Hey Arc) | yes (fallback) | — |
| Scheduler | **daily briefing job** (P3, off by default) | daily briefing job (off by default) | — |
| Grove UI, Clock, themes, planner | — | — | **yes** |

## 3. Staged plan (TS/Node → Python)

Each stage ends with both services working. Node ARC is the fallback until stage P6, and none of these stages
changes Grove.

| Stage | Scope | Done when |
|---|---|---|
| **P1 — vertical slice** *(this session, done)* | core modules, real Qwen, SQLite memory, approvals, Grove tasks read + reschedule, migration tooling with synthetic data | Python suite plus real-Qwen and live-Grove runs pass; Node and Grove regressions still pass |
| **P2 — full Grove connector** *(2026-11-05, done)* | task create/priority/complete/delete, Clock show/schedule/move/remove, focus read, Undo (`POST /v1/undo/<receipt>`, `cli undo`); 14 live checks ported from `check-arc-grove-connector.mjs` | 14/14 live checks pass with the fixture router and with real Qwen (the Node briefing check moves with P3; Grove's Settings UI check stays a Grove check) |
| **P3 — briefing + scheduler job** *(2026-11-05, done)* | `briefing.py`, `timeutil.py`, `preferences.py` (`/v1/settings`); daily briefing job in `scheduler.py` with notifications (`/v1/notifications`), off by default | `test:arc:briefing` and `test:arc:scheduler` cases pass in Python, except the New York DST cases, which skip until `tzdata` is installed; the live briefing check passes with the fixture and real Qwen. Node's own job is also off by default and was not changed. |
| **P4 — other connectors** *(2026-11-05, done)* | Google Calendar (the same single read-only scope, PKCE, loopback callback, DPAPI refresh token; disabled unless `ARC_GOOGLE_OAUTH=1` with an owner-approved client), read-only files, allowlisted apps, read-only GitHub; CLI and `/v1/apps`, `/v1/folders`, `/v1/github/*`, `/v1/connectors/google-calendar` | every case in `check-arc-connectors.mjs` and `check-arc-google-calendar.mjs` passes in Python against simulated Google and GitHub and a fake launcher. Real Qwen routes all five new tools. No real Google consent was run. |
| **P5 — voice** *(2026-11-05, done)* | `voice/`: local whisper.cpp transcription (in memory, killed with ARC by a job object), Windows speech replies, push-to-talk capture and one global shortcut, the session (confirm by key only); `/v1/voice/*`; `python -m arc_agent.voice_client` | Every `check-arc-voice.mjs` case passes in Python. Real whisper.cpp, silent Windows speech and a full real-Qwen voice turn pass. No background listening or wake word. The microphone and speakers were not used in tests. |
| P6 — real memory migration *(2026-11-05: nothing to migrate from Node)* | owner-approved run of `migration.py` on real Node `memory.json`: dry run reviewed by owner, apply, verify, keep Node file read-only as backup | The dry run found no Node ARC profile on this PC. The only remaining source is the Grove legacy export, which waits for the owner's download (see ARC_STATUS.md). |
| **P7a — cutover preparation** *(2026-11-05, done; data moved to `%USERPROFILE%\ARC` with approval)* | one ARC per data folder and port (`instance.py`), crash recovery, Grove read retries (writes never retried), `cli doctor` readiness check, `cli shutdown`, acceptance list A–L (`tests/test_p7.py`), runbook and rollback in [ARC_P7_CUTOVER.md](ARC_P7_CUTOVER.md) | 17 P7 tests plus the full suite pass; `doctor` runs against the real install |
| **P7a+ — cutover tooling** *(2026-11-05, done)* | `relocate` (verified, idempotent data move), `migrate apply/rollback` (backup first, timestamps and provenance kept, repeat-safe), `cutover preflight/verify/rollback-check` (Node ARC proven to start in isolation) | `tests/test_p8.py` P7 cases pass; preflight and rollback-check pass on the owner's PC |
| **P8 — personal intelligence** *(2026-11-05, done; see [ARC_P8_INTELLIGENCE.md](ARC_P8_INTELLIGENCE.md))* | memory schema v2 (provenance, superseding corrections, freshness, `plan` kind), context selection with labels and budget, session follow-ups, `plan.next`/`plan.goal`, reviews (behind, projects, what changed), honest replies (`basis`, `performed`, claim guard), read-only offline fallback | 24 P8 tests plus the full suite pass; real Qwen routes every P8 intent |
| **P9 — assistant features** *(2026-11-05, done; see [ARC_P9_ASSISTANT.md](ARC_P9_ASSISTANT.md))* | reminders and watchers with quiet hours (tray notifications), whole-plan bundles with exact partial-failure reports, personal routines, evening and weekly reviews, memory suggestions, screen understanding with the local vision model (off by default) | `test_assistant_features.py` plus real Qwen routing and vision |
| P7b — cutover *(done 2026-11-05; startup entry by the owner)* | owner's Grove key on Python ARC; Python ARC becomes the default ARC (startup entry only with owner approval); Node `arc/` frozen, then removed; move `arc-python/` to the `arc-agent` repo (creating it needs approval) | the owner's real-device voice checklist passes, then a week of daily use with no fallback to Node |

## 4. Memory migration status

- **Built and tested with synthetic records only:**
  - It reads the Node ARC `memory.json` (v1) and the Grove memory export (`{memory:{version:1}}`).
  - A dry run reports what would be imported and why each record is skipped: unconfirmed, unknown kind,
    too long or control characters, duplicate, or a Grove synthetic example.
  - Kinds are mapped (`milestone→project`, `progress→context`).
  - Privacy defaults are kept: Grove records are private unless shared; Node records are shared unless
    marked private.
- **Identity mapping.** `migrations.json` maps each source identity (`node-arc:<profile>`,
  `grove:<account>`) to exactly one ARC profile. Mapping an identity to a second profile is refused.
- **Apply** writes the whole batch in one SQLite transaction, tagged `source_ref = migration:<batch>`. If any
  record fails, nothing is written. Re-applying the same content is refused.
- **Rollback** removes the batch's records unless the user has edited them since. Records the user added
  later are kept.
- **Isolation.** A plan made for profile A can't be applied to B, and B can't roll back A's batch or see A's
  records.
- **The source file is never modified.**
- **Not done:** no real user memory has been read, migrated or deleted. That is stage P6 and needs owner
  approval.

## 5. Running it

```bash
cd arc-python
python -m arc_agent                         # start (port 43191, %USERPROFILE%\ARC)
python -m arc_agent.cli "/echo hello"       # in another terminal
python -m arc_agent.cli "what are my grove tasks?"
python -m arc_agent.cli confirm <proposal-id>
python -m arc_agent.cli undo <receipt-id>   # Grove changes only, while Grove still holds what ARC left
python -m arc_agent.cli doctor             # read-only readiness check (works with ARC stopped)
python -m arc_agent.cli shutdown           # stop ARC cleanly
python -m unittest discover -s tests -t .   # offline suite
```

Opt-in real-hardware runs, reported separately:

- `ARC_REAL_MODEL=1 python -m unittest tests.test_real_qwen`
- `ARC_GROVE_TEST_ORIGIN=http://localhost:3000 python -m unittest tests.test_live_grove`. This needs
  `npx vinext dev --port 3000`. It creates and removes disposable `@grove.test` accounts in local D1 only.
  Grove allows 4 sign-ups per minute, so space it at least a minute away from the Node live test.
