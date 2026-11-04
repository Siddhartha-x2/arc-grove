# ARC as an independent agent — architecture and migration

**Decision (owner, 2026-11-04):** ARC is the product, a standalone local-first
personal agent. Grove is one independent application that ARC reaches through
a connector, exactly like Google Calendar. Neither needs the other to run.
This supersedes "Grove is ARC's workspace" in older docs.

## 1. Where ARC depends on Grove today (verified in code)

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

## 4. Grove connector interface v1 (implemented)

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /api/connector/token` `{scopes}` | Grove session + same Origin | Issue (rotate) the ARC grant; token shown once |
| `GET /api/connector/token` | Grove session | Grant status (no secret) |
| `DELETE /api/connector/token` | Grove session + same Origin | Revoke |
| `GET /api/connector/v1/tasks` | Bearer, `tasks:read` | `{revision, today, timezone, tasks[]}` |
| `POST /api/connector/v1/actions` `{action}` | Bearer, `tasks:write` | Apply one typed action (`reschedule`, `priority`, `create`, `reserve`) with expected revision; returns `{revision, receipt}` |
| `POST /api/connector/v1/undo` `{id}` | Bearer, `tasks:write` | Undo a receipt only if nothing changed since |

- **Token format:** `gv1.<base64url(planner user id)>.<grant id>.<secret>`.
- **Storage:** only the secret's SHA-256 is kept, under `connectors.arc` in the owner's planner row (no migration). `/api/planner` hides it and re-attaches it on every save.
- **Errors:** 401 for a bad token, 403 for a missing scope or any request carrying an `Origin` header (browsers are refused), 409 for a stale revision or changed task.
- **Not yet built:** rate limiting, multiple named grants, grant expiry, and a Settings UI.

ARC side: `arc/connectors/grove.mjs` re-reads tasks when the user confirms and builds
the action from that fresh data. The model never supplies task IDs; ARC matches
the user's words against the connector's task list and asks when it's ambiguous.

## 5. What happens to each existing component

| Component | Destination |
| --- | --- |
| `scripts/arc-agent.mjs` orchestration, `ArcTools` | **Move to ARC core**: replaced by `arc/core/agent.mjs`; port the briefing composer next |
| Model status/inference in the companion | **ARC core**: `arc/core/model.mjs` |
| `lib/arc-contract.ts` time and slot helpers, memory schema | **ARC core** (copy into `arc/core`, then drop the Grove import) |
| `scripts/arc-calendar.mjs` OAuth, PKCE, DPAPI | **Calendar connector**: move behind `arc/connectors/calendar.mjs`, keyed by ARC profile instead of Grove account |
| `scripts/local-speech.mjs`, `speech-worker.mjs`, `windows-speech.mjs` | **ARC voice controller** |
| `/api/arc/context` snapshot bridge | **Retire** after the Grove connector covers briefing reads |
| `state.arc.memory` in the planner | **Retire** after a reviewed, reversible export → ARC import |
| `state.arc.actions` receipts, `applyArcAction`/`undoArcAction` | **Keep in Grove**: Grove's action semantics behind the connector API |
| Grove Clock, themes, planner, tasks, focus, auth, D1 | **Keep in Grove**, unchanged |
| `app/arc-agent.tsx`, `arc-memory.tsx`, `local-coach.tsx` | **Adapt**, then shrink to "Connect ARC" + status; keep for compatibility until ARC channels exist |
| Companion on 43177, `grove-startup.mjs` | **Adapt for compatibility**: keep serving the deployed Grove (Local Coach, voice) until ARC's own startup replaces it (needs approval) |

## 6. Staged migration plan

0. **Done:** standalone ARC service, ARC-owned memory, DPAPI credentials, Grove
   connector v1 (read, reschedule, priority, Undo), independent Calendar state, tests.
1. **Grove connector completion:**
   - task create, complete and delete (explicit confirmation)
   - Clock blocks: read, and propose/modify
   - focus sessions and planning reads
   - Settings "Connect ARC" UI with scopes and revoke
   - rate limits
2. **ARC capabilities:** a "what's my day" briefing tool combining the Grove and
   Calendar connectors with memory; port the slot and timezone helpers; a
   conversation history store.
3. **Calendar connector:** move the tested OAuth/DPAPI code behind the ARC connector,
   keyed by ARC profile. Still paused until the owner approves.
4. **Memory migration:** Grove export → ARC import with per-record review. Keep
   the Grove copy until the owner deletes it, so the step is reversible. Then stop
   Grove-side memory writes.
5. **Voice and presence:**
   - push-to-talk with a global hotkey
   - tray with mute/disable
   - spoken replies and interruption
   - ARC startup entry *(approval)*
   - opt-in "Hey Arc" wake word *(approval; no background mic before that)*
6. **More connectors:**
   - Windows desktop: an allowlisted app launcher such as VS Code, with confirmation
   - read-only files
   - GitHub
   - scheduler with run receipts for proactive briefings
7. **Retire** the snapshot bridge and the Grove-hosted ARC UI. Split `arc/` into an
   `arc-agent` repository *(approval)*.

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
