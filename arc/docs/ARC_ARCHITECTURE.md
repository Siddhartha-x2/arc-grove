# ARC × Grove — architecture assessment

The accepted assessment below is retained as the baseline. The subsequent local
implementation and verification are documented in [ARC Phase 1](ARC_PHASE1.md).
Persistent memory and Calendar intelligence follow in [ARC Phase 2](ARC_PHASE2.md).

Status: assessment and branding only. The owner selected **proof of concept after review**.
No OpenJarvis installation, new model, external-account authorization, Windows startup
change, migration or production deployment is part of this candidate.

ARC is the personal agent. Grove is the visual control center. Qwen3.5 9B Q4_K_M
is the local model served by LM Studio at `127.0.0.1:1235`. The existing authenticated
Node companion stays at `127.0.0.1:43177`. OpenJarvis is a reference, not ARC's name
or an installed dependency. The interactive Grove Clock and all five themes remain.

## Decision

**Recommend extending the existing TypeScript/Node architecture with selected
OpenJarvis patterns (approach 3).** This is a compatibility and maintenance judgment
based on source inspection, not a claim that an OpenJarvis runtime was installed
or benchmarked. It preserves today's authentication, reviewed action flow, local
voice, bounded inference and Windows lifecycle without introducing another owner
of tasks, model loading or startup.

| Approach                                         | Actual fit                                                                                                                | Cost and risk                                                                                                                                                                                                                           | Decision                                                                                               |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Adopt OpenJarvis as the agent engine             | Python agents, connectors, memory and scheduling exist. An LM Studio engine can target a custom host.                     | Additional Python runtime/dependencies, integration boundary and persistence/authorization system; default Google consent exceeds read-only Calendar. Must disable unsuitable tools, inspect telemetry and reconcile startup/lifecycle. | Do not adopt for the first proof of concept. Reconsider only if a measured need justifies the runtime. |
| Import selected components                       | Engine abstraction, connector contracts, scheduler and memory stores are useful.                                          | Python components are not drop-in imports for the dependency-free Node companion or Cloudflare Worker. A sidecar or audited port is required, with license attribution for copied source.                                               | Reuse designs now; consider narrow components later after a separate compatibility test.               |
| Extend the existing companion using the patterns | Existing exact-origin pairing, Qwen API, typed proposals, revision protection, Undo and Windows supervision already work. | Must implement a small explicit context/approval/run ledger; calendars and durable agent memory are still future work.                                                                                                                  | Safest and simplest starting point. Keep Grove authoritative for tasks and schedules.                  |

## What was inspected

OpenJarvis source snapshot: `c6c782b924c9040d7c35f76ff693d4057bc0032f`,
reviewed November 3, 2026. File links below pin the reviewed revision; upstream
may change. No upstream code was executed.

- **License/dependencies:** Apache-2.0; Python `>=3.10,<3.14`. Core dependencies
  include HTTP, scheduling, dataset and telemetry-related packages. Optional desktop,
  voice and native Rust components expand the footprint. This is materially different
  from Grove's current Node-only companion. No dependency was installed. Any future
  source reuse must retain applicable license/notices and identify modifications;
  third-party dependency licenses still need review.
  [License](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/LICENSE),
  [dependency manifest](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/pyproject.toml).
- **Agent modes:** On-demand simple/orchestrator/ReAct/research, scheduled digest,
  and continuous operative/monitor modes are documented. Native code-executing
  agents are inappropriate for ARC's initial allowlist. The installer also provisions
  infrastructure/model components that this project explicitly must not add blindly.
  [Project overview](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/README.md).
- **Local engines:** A registered `lmstudio` backend uses an OpenAI-compatible API;
  its default port is 1234, so this laptop needs an explicit 1235 override. The base
  accepts a custom host/API key. Compatibility is plausible at the HTTP boundary;
  reuse does not require Ollama or another Qwen instance. The existing companion
  already uses the running model, so switching engines provides little initial value.
  [Engine registrations](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/src/openjarvis/engine/openai_compat_engines.py),
  [HTTP implementation](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/src/openjarvis/engine/_openai_compat.py).
- **Connectors/tools:** Connector contracts separate connection, sync and document
  retrieval; tool specifications separate named parameters and execution. These are
  useful design boundaries. ARC should expose only specific Grove reads and reviewed
  writes, never register general shell, arbitrary files, arbitrary SQL or browser tools.
  [Connector interface](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/src/openjarvis/connectors/_stubs.py),
  [tool interface](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/src/openjarvis/tools/_stubs.py).
- **Calendar caution:** Although the Calendar connector declares a read-only scope,
  its authorization path uses the shared Google scopes. Those include calendar writes
  and Gmail modification. Do not transplant that consent path into ARC. The connector
  also contains mutation helpers, so a read-only adapter must exclude them explicitly.
  [Calendar source](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/src/openjarvis/connectors/gcalendar.py),
  [shared OAuth scopes](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/src/openjarvis/connectors/oauth.py).
- **Memory:** Searchable document memory and extracted personal facts are separate
  systems. The fact store has source/trust fields, reviewed promotion and concurrent
  file locking. ARC should borrow provenance/review, not automatically promote
  extracted statements to confirmed user facts. Search/vector backends are optional;
  embeddings are unnecessary for the small first memory profile.
  [Memory architecture](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/docs/architecture/memory.md),
  [fact store](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/src/openjarvis/memory/store.py).
- **Scheduler/approvals:** SQLite scheduling stores tasks and run logs; the scheduler
  polls cron/interval/once work. Approval storage models pending, approved, denied,
  expired and executed states. These are useful patterns, but do not substitute for
  Grove's account checks and compare-and-swap revision protection. Restart-safe
  action idempotency and speech receipts require explicit tests in ARC.
  [Scheduler](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/src/openjarvis/scheduler/scheduler.py),
  [scheduler store](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/src/openjarvis/scheduler/store.py),
  [approval store](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/src/openjarvis/tools/approval_store.py).
- **Briefings:** Its digest agent collects source-specific context before synthesis,
  retains digest artifacts and constrains invented personal context. Adapt that
  staged collection/validation approach to Grove tasks, Calendar and confirmed
  memory; do not use the default unrelated news/health/email sources.
  [Digest source](https://github.com/open-jarvis/OpenJarvis/blob/c6c782b924c9040d7c35f76ff693d4057bc0032f/src/openjarvis/agents/morning_digest.py).

**Reusable code in this release: none.** The assessment identifies reusable contracts
and patterns; it does not claim selected Python components already run in Grove.

## Proposed separation — not implemented yet

```mermaid
flowchart LR
  G[Grove: clock, tasks, schedule, progress] -->|authorized snapshot| A[ARC: bounded context and proposal orchestration]
  C[Read-only Calendar adapter] -->|source records| A
  M[Reviewed memory] -->|confirmed facts and provenance| A
  A -->|limited context| Q[Existing Qwen in LM Studio]
  Q -->|validated draft| A
  A --> R[Grove: review and edit proposal]
  R -->|explicit approval and expected revision| W[Existing authenticated planner API]
  W --> L[Verified result, activity record and Undo]
```

The browser remains responsible for the authenticated Grove write. The local model
never receives account cookies, companion control keys, refresh tokens or a general
execution capability. A later lightweight ARC window can reuse the same conversation
component and Grove deep links; a second task system/dashboard is unnecessary.

### Calendar and ChatGPT context

For a first Google connection, use a separately approved OAuth client and only
`calendar.events.readonly` for an explicitly selected calendar. Add calendar-list or
free/busy access only if the chosen workflow needs it. Keep refresh tokens out of
browser storage and models; propose Windows CurrentUser-protected local credentials,
with disconnect/revoke, rather than copying broad OpenJarvis consent. No account
has been connected in this assessment. A Codex connector connection would not by
itself authorize ARC's independent runtime.
[Google scopes](https://developers.google.com/workspace/calendar/api/auth).

Use bounded time windows, pagination, recurrence expansion and source IDs. Retain
RFC3339 offsets/IANA zones, date-only all-day semantics and cancellation updates.
Busy intervals must block candidate focus slots; imported records remain read-only
and distinguishable from Grove blocks. Initial read-only access creates no events,
so it cannot create a calendar write-back loop.
[Event listing contract](https://developers.google.com/workspace/calendar/api/v3/reference/events/list).

Start ChatGPT sharing with selected summaries or structured files the user provides.
An export importer should let the user choose individual conversations/fields before
saving any fact. Keep source, import timestamp, confirmation status and correction/
delete/export controls. Do not scrape ChatGPT, borrow browser cookies or silently
read history. OpenAI's documented Conversations API manages API conversation objects;
it is not evidence of access to a consumer ChatGPT account's history. Any broader
history access remains unverified and is not assumed. Calling an OpenAI model would
be a separate optional integration and is not required for the local Qwen workflow.
[Official conversation-state documentation](https://developers.openai.com/api/docs/guides/conversation-state),
[API retrieval contract](https://developers.openai.com/api/reference/resources/conversations/methods/retrieve).

### Memory, scheduling and safe actions

Propose small records with stable IDs, kind (goal/project/constraint/commitment/
decision), source reference, timestamps, trust category and an explicit confirmed
flag. Keep AI inferences and external records distinct from confirmed user facts.
Use the existing planner JSON/D1 storage only after reviewing an additive schema and
validator change; no SQL migration appears necessary for a bounded JSON extension,
but this must be validated in the proof of concept. Store no new memory in this pass.

Add a bounded scheduler inside the existing companion, not another Windows service.
Persist minimal run receipts privately with keys based on account, rule, due instant
and rule version. Claim before running; distinguish attempted, started, completed,
failed and uncertain outcomes. After a restart, coalesce stale notifications rather
than burst them. Completion of audio must come from real events. A crash between an
external effect and a receipt creates uncertainty: surface it, never promise
unconditional exactly-once execution. Nothing runs with the laptop powered off.

Typed reads can gather the currently authorized snapshot. Draft actions carry exact
parameters, owner, expected planner revision, expiration and idempotency ID. Show
an editable diff before approval. Re-read/revalidate stale state; reject conflicts.
Commit through the existing API, verify the new revision, then record success and
make Undo available only while the before/after conditions still hold. Errors are
errors, not successful activity. Untrusted event descriptions and imported text are
context data and cannot grant permissions or change tool rules.

## Proof of concept proposed for the next review gate

1. Use a disposable local Grove account with clearly synthetic tasks, a small approved
   profile and clearly labeled synthetic calendar events unless Calendar authorization
   is separately approved. No existing production account is seeded or modified.
2. Build a source-tagged context snapshot, calculate real occupied/free intervals and
   ask the existing Qwen instance for a concise briefing and one schedule improvement.
3. Validate the draft against task IDs, dates, capacity, source claims and allowed tools.
   Display the reason, proposed change, expected revision and source references.
4. Only a deliberate approval saves via Grove's existing API. Verify persistence,
   activity history and Undo. Test cancellation, conflict, duplicate confirmation,
   failed save, stale calendar, model offline, memory correction and restart recovery.
5. Measure latency, companion RSS and actual model/VRAM observations; do not estimate
   benchmarks from the laptop specification. Do not load a second model.

Then add real read-only Calendar, controlled memory imports, and finally quiet
proactive schedules. Calendar writes, wake-word listening and broader autonomous
actions require later explicit scope/consent reviews. None are enabled here.

## This candidate's preservation and verification

The implementation changes ARC's visible identity, metadata, agent/model prompt,
greetings and addressed requests. `dailyPilot`, file names, storage keys, `?pilot=1`,
API routes, database fields, account IDs and model identifiers stay compatible.
Legacy addressed requests remain accepted. “Hey Arc” is processed only after an
explicit text submission or manually started recording, not a wake-word listener.

TypeScript, changed-file lint, production build, voice/planning regressions and
18 Local AI security checks passed. The existing untouched `check-daily-pilot.mjs`
prefer-const lint issue is not a new branding error; its technical test name is
retained. No full-repository lint-clean claim is made. Desktop/mobile branding,
authentication, synthetic task persistence, explicit focus approval and Undo passed
in installed Brave and Opera with disposable LOCAL D1 records, removed afterward.
Actual Canvas paint was checked before screenshots. No microphone was used.

The already-running Qwen instance accepted one ARC-prompted synthetic request and
returned one schema-validated task recommendation in 4,413 ms. The test companion
reported 70 MiB RSS; this is one Node process observation, not an OpenJarvis,
whole-system, model-memory or GPU benchmark. An injected unavailable-model check
returned `server_offline`. No model was loaded, replaced or duplicated.
Evidence and screenshots are in `work/arc-branding-review`.
No Python tests apply because no Python code is added.
OpenJarvis resource usage and its runtime integrations are not benchmarked or claimed.
The broader proof of concept, memory store, Calendar authorization and scheduler
remain unimplemented pending the owner's review.
