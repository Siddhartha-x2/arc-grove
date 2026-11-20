# ARC as an independent agent — architecture and migration

**Decision (owner, 2026-11-04):** ARC is the product, a standalone local-first
personal agent. Grove is one independent application that ARC reaches through
a connector, exactly like Google Calendar. Neither needs the other to run.
This supersedes "Grove is ARC's workspace" in older docs.

**Decoupling cleanup (2026-11-08):** Grove's in-browser AI is removed on this branch: Local Coach, the voice
assistant, briefing read-aloud and the companion pairing hand-off. ARC loads Qwen itself (opt-in), so Grove's
startup can be retired. The dependency map, what was removed and kept, the startup proposal, rollback and approvals
are in [ARC_GROVE_DECOUPLING.md](ARC_GROVE_DECOUPLING.md).

**Python migration (started 2026-11-04):** ARC's core is moving to Python in
`arc/python/` (future `arc-agent` repo). Architecture diagram, ownership table
and stages P1–P7: [ARC_PYTHON_MIGRATION.md](ARC_PYTHON_MIGRATION.md). The Node
`arc/` service below stays the full-featured ARC until cutover.

## 1. Where ARC depended on Grove before this work (verified in code; resolved by stages 1–7)

| # | Coupling | Where |
| --- | --- | --- |
| 1 | ARC's only client is the Grove page; the companion trusts only the Grove origin and pairing is started from Grove UI | `scripts/local-ai-companion.mjs` (`PRODUCTION_ORIGIN`), `app/local-coach.tsx` |
| 2 | ARC reads data only through a 90 s snapshot that a signed-in Grove tab mints | `app/api/arc/context/route.ts`, `scripts/arc-agent.mjs` `verified()` |
| 3 | ARC's actions are executed by the Grove browser tab (`PUT /api/planner`) | `app/arc-agent.tsx`, `app/planner.tsx` |
| 4 | ARC memory and receipts are stored in the Grove planner row, keyed by Grove account | `state.arc.memory`, `state.arc.actions`, `lib/arc-memory.ts` |
| 5 | ARC's context model is Grove's planner projection (`CoachContext`) | `lib/local-ai-contract.ts`, `lib/arc-contract.ts` |
| 6 | All ARC UI (briefing, memory, voice, talk) is Grove React | `app/arc-*.tsx`, `app/voice-assistant.tsx`, `app/briefing-voice.tsx` |
| 7 | Voice capture and playback run inside Grove pages | `public/voice-capture.js`, `lib/voice-audio.ts` |
| 8 | Startup launches the companion and then opens Grove | `scripts/grove-startup.mjs` |
| 9 | Calendar authorization is keyed by the Grove account and started from Grove | `scripts/arc-calendar.mjs`, `/arc/calendar/*` |
| 10 | Companion code imports Grove's `lib/` modules | `scripts/arc-agent.mjs`, `scripts/arc-calendar.mjs` |

## 2. OpenJarvis patterns adopted (not its runtime)

OpenJarvis (Apache-2.0, Python + Rust + Tauri) uses typed registries (Engine,
Agent, Tool via `BaseTool`/`ToolSpec`/`ToolExecutor` with call events, Memory
via `MemoryBackend` with SQLite/FTS5, Channel via `BaseChannel`), a persistent
`TaskScheduler`, an SQLite `AuditLogger`, guardrail scanners and optional
container sandboxing. Its documented engines don't include LM Studio, and its
shared Google consent requests broader scopes than read-only Calendar.

**Adopted as patterns in Node:**
- A tool registry with declared connector, effect and argument validation (`arc/core/agent.mjs` `ToolRegistry`)
- Channels as independent clients (CLI now; tray, hotkey, voice later)
- A memory backend interface (`arc/core/memory.mjs`, SQLite/FTS later)
- An audit log
- A scheduler with run receipts (stage 6)

**Not adopted:** the Python stack, its engines, its Google OAuth, or container sandboxing. ARC keeps Qwen in LM Studio and needs no Docker.

## 3. Target architecture

```text
Voice / text / wake word (opt-in) ─► channels: CLI · tray · hotkey · voice
                                         │
ARC service (own process, 127.0.0.1:43190, own %LOCALAPPDATA%\ARC profile)
 ├ router: Qwen JSON-schema choice over registered tools
 ├ tool registry: connector · effect (read / confirm) · validation
 ├ approvals: propose → confirm/reject → execute → receipt → Undo
 ├ memory (ARC-owned) · credentials (DPAPI) · audit · scheduler (later)
 └ connectors ──► Grove API (scoped token) · Google Calendar (read-only) · Windows desktop · GitHub · files …
```

Grove keeps its own UI, auth, D1, revision protection and Undo semantics, and
exposes a documented connector API. ARC never touches Grove's database.

## 4. Grove connector interface v1 (stage 1 implemented)

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /api/connector/token` `{scopes}` | Grove session + same Origin | Issue (rotate) the ARC key; shown once. Also in **Settings → Connect ARC** |
| `GET /api/connector/token` | Grove session | Key status (no secret) |
| `DELETE /api/connector/token` | Grove session + same Origin | Revoke |
| `GET /api/connector/v1/tasks` | `tasks:read` | `{revision, today, timezone, tasks[]}` |
| `GET /api/connector/v1/schedule?from&days≤14` | `schedule:read` | Grove Clock blocks per day (minutes from midnight; `source` day or routine) |
| `GET /api/connector/v1/focus?days≤30` | `focus:read` | Focus sessions, totals, daily goal, focus length, timer |
| `POST /api/connector/v1/actions` `{id, revision, op}` | scope of `op` | Apply one typed operation; the same `id` again returns the original receipt |
| `POST /api/connector/v1/undo` `{id}` | scope of the original op | Undo only if the task or day is exactly as the operation left it |

**Operations and the permission each needs:**

| Operation | Permission |
| --- | --- |
| `task.create`, `task.update` (title, due, subject, priority), `task.complete` | `tasks:write` |
| `task.delete` | `tasks:delete` (separate; off by default in the UI) |
| `block.set` (add or move a Clock block, optionally linked to a task), `block.delete` | `schedule:write` |

Every update or delete carries the expected current task or block. Grove applies
its own rules:
- Completion and postponement history go through `togglePilotTask`/`recordTask`.
- `blockError` refuses overlapping blocks.
- The first change to a day that follows the routine turns that day into its own copy; Undo returns it to the routine.

Receipts (max 100) and the key hash live in the owner's planner row under
`connectors`. They're never sent to or accepted from the browser, and rotating
or revoking a key keeps the receipts.

**Errors:** 401 for a bad, revoked or replaced key; 403 for a missing permission
or any request with an `Origin` header (browsers are refused); 409 for a stale
revision or changed target; 429 past a per-key limit (120 reads and 30 writes per
minute, per Worker isolate, so best-effort; a durable limit needs the Workers
Rate Limiting binding and approval).

**ARC side:** `arc/connectors/grove.mjs` and the `grove.*` tools in
`arc/core/agent.mjs` (list, create, reschedule, set priority, complete, delete,
show schedule, schedule a block, remove a block, focus summary). On confirm, ARC
re-reads Grove and refuses if the target changed. The model never supplies task
or block IDs.

## 5. What happens to each existing component

| Component | Destination |
| --- | --- |
| `scripts/arc-agent.mjs` orchestration, `ArcTools` | **Move to ARC core**: replaced by `arc/core/agent.mjs`; port the briefing composer next |
| Model status/inference in the companion | **ARC core**: `arc/core/model.mjs` |
| `lib/arc-contract.ts` time and slot helpers, memory schema | **ARC core**: time and slot logic now in `arc/core/time.mjs` and `briefing.mjs`; memory schema in `arc/core/memory.mjs` |
| `scripts/arc-calendar.mjs` OAuth, PKCE, DPAPI | **Calendar connector**: ported to `arc/connectors/google-calendar.mjs` (ARC profile, ARC DPAPI store, ARC callback). The original stays only for the legacy companion |
| `scripts/local-speech.mjs`, `speech-worker.mjs`, `windows-speech.mjs` | **ARC voice controller**: used by the ARC service for `/v1/voice/*` now; move into `arc/voice/` at the repo split |
| `/api/arc/context` snapshot bridge | **Retired** (stage 7) |
| `state.arc.memory` in the planner | **Retire**: the reviewed, reversible import into ARC exists (`memory-import`); retire after the owner migrates |
| `state.arc.actions` receipts, `applyArcAction`/`undoArcAction` | **Keep in Grove**: Grove's action semantics behind the connector API |
| Grove Clock, themes, planner, tasks, focus, auth, D1 | **Keep in Grove**, unchanged |
| `app/arc-agent.tsx`, `arc-memory.tsx`, `local-coach.tsx` | **Retired** ARC panel and memory editor (stage 7); Local Coach kept as deployed; `app/connect-arc.tsx` is Grove's only ARC surface |
| Companion on 43177, `grove-startup.mjs` | **Adapt for compatibility**: keep serving the deployed Grove (Local Coach, voice) until ARC's own startup replaces it (needs approval) |

## 6. Staged migration plan

0. **Done:** standalone ARC service, ARC-owned memory, DPAPI credentials, Grove
   connector v1 (read, reschedule, priority, Undo), independent Calendar state, tests.
1. **Done: Grove connector stage 1.**
   - Task create, complete and delete (delete has its own permission).
   - Clock: read, add, move and remove blocks.
   - Focus and planning reads.
   - Settings "Connect ARC" with chosen permissions and revoke.
   - Best-effort rate limits.
   - Still open: a durable rate limit (needs a config change and approval), multiple named keys and key expiry.
2. **Done: ARC capabilities.**
   - **Briefing:** `briefing.today` (and `/today`) in `arc/core/briefing.mjs`.
     - Combines Grove tasks, Clock and focus, Calendar when connected, and confirmed shared memory.
     - Lists any missing or unpermitted source as "not included".
     - Reports Clock/Calendar overlaps and finds a free slot in ARC's waking window.
     - Qwen may only choose among the three most urgent candidates.
     - The slot is offered as a Grove Clock proposal you confirm.
   - **Time:** helpers ported to `arc/core/time.mjs`.
   - **Settings:** `arc/core/settings.mjs` (time zone, waking window, focus length).
   - **Conversations:** bounded in-memory history in `arc/core/conversation.mjs`, used as router context.
3. **Done in code: Calendar connector.** `arc/connectors/google-calendar.mjs` now owns the
   tested OAuth flow, keyed to the ARC profile, with credentials in ARC's DPAPI store
   and the callback on ARC's port.
   - **Still off:** real sign-in stays disabled until the owner approves it and a Desktop client exists.
   - **Legacy copy:** the Grove prototype's companion version stays until that prototype retires.
4. **Done in code: memory migration.** `arc/core/memory-import.mjs` takes a Grove
   memory export (or a plain list) and saves only records the owner accepts.
   - **Offered:** only records confirmed in Grove; every other record is skipped with its reason.
   - **Review:** each record is accepted, edited or skipped, and the review survives restarts.
   - **Commit:** happens once; a batch Undo keeps anything edited since.
   - **Grove's copy is never touched.**
   - **Still to do:** stop Grove-side memory writes once the owner has moved their memory (part of stage 7). Production Grove has no memory panel today, so this applies to memory in a local or future Grove, or to the owner's own lists.
5. **Voice and presence.**
   - **Done:** push-to-talk with a global shortcut, local whisper.cpp transcription,
     spoken replies you can interrupt, and a microphone mute. It all lives in
     `arc/voice/`, `arc/node/voice-client.mjs` (`npm run arc:voice`) and ARC's
     `/v1/voice/*` routes, and is tested with a synthetic recording. Proposals are
     confirmed by key, never by voice.
   - **Not yet tested:** a physical microphone and speakers.
   - **Still to do:** a tray with mute/disable, an ARC startup entry *(approval)*,
     and an opt-in "Hey Arc" wake word *(approval; no background microphone before that)*.
6. **Done: more connectors.**
   - **Desktop** (`arc/connectors/desktop.mjs`): opens only allowlisted apps, by name, with
     confirmation, and never through a shell.
   - **Files** (`files.mjs`): read-only, limited to folders the owner shares. Secret-looking
     files are hidden, files must be small and text, and links can't lead outside a folder.
   - **GitHub** (`github.mjs`): read-only commits and pull requests for listed repos, with an
     optional DPAPI-protected token.
   - **Scheduler** (`arc/core/scheduler.mjs`): an optional daily briefing with run receipts.
     It never repeats, never replays missed days, and proposes nothing.
   - **Lists:** the app, folder and repo lists are owner-only (CLI); the model only names a target.
   - **Still open:** Windows toast notifications or a tray (approval), richer GitHub
     summaries, and write access anywhere (each needs its own review).
7. **Done locally: retirement.** The ARC panel, memory editor, signed-snapshot bridge
   (`/api/arc/context`) and the companion's `/arc/*` routes and Calendar copy are removed.
   - **Grove keeps:** Settings → Connect ARC (keys, plus export of legacy memory for ARC
     import), and the deployed Local Coach and voice.
   - **Data:** legacy `state.arc` data stays valid.
   - **Still to do:** splitting `arc/` into an `arc-agent` repository *(approval)*.

**Deployment order (each needs approval):** the Grove connector API first (dormant
until a token is issued), then ARC uses it against production Grove. The combined
Phase 2 Grove UI is **not** to be deployed as-is.

## 7. Independence acceptance tests

| # | Requirement | Status (2026-11-04) |
| --- | --- | --- |
| 1 | ARC starts and takes text without Grove | PASS (`test:arc:standalone`) |
| 2 | ARC keeps working when Grove is unavailable | PASS (offline and revoked Grove; memory and chat continue) |
| 3 | Grove works with ARC stopped | PASS (`check-ux-browser`, 16 checks; planner saves) |
| 4 | Authenticated ARC → Grove interface | PASS (scoped token; forged and cross-account refused) |
| 5 | ARC reads an authorized Grove task | PASS, fixture and real Qwen |
| 6 | ARC proposes a Grove change | PASS |
| 7 | Change needs confirmation | PASS (planner unchanged until confirm; reject is a no-op) |
| 8 | Confirmed change appears in Grove | PASS (plus receipt and Undo) |
| 9 | ARC memory without a Grove connection | PASS |
| 10 | Independent Calendar and Grove permissions | PASS (separate state; Calendar not authorized) |
| 11 | ARC converses while another app is active | PARTIAL: the background service and CLI work; tray, hotkey and voice are stage 5 |
| 12 | No loss of production data, auth or Grove features | Local only; nothing deployed. Grove regression suites pass. |
