# ARC × Grove — Phase 1 implementation

Status: locally verified candidate, November 4, 2026. Based on `af62d0b`.
Not deployed. No real Google authorization, production writes, Windows startup
registration changes, new services, dependencies or database migrations.

## Working flow

```mermaid
flowchart TD
  User[Signed-in Grove user] --> UI[Existing ARC dialog: Briefing / Advice / Talk]
  UI --> Read[Authenticated read-only Grove context route]
  Read --> Proof[90-second signed snapshot + paired-session nonce]
  Proof --> Agent[Existing authenticated localhost Node companion]
  Agent --> Registry[Allowlisted typed tool registry and bounded coordinator]
  Registry --> Sources[Verified Grove records + selected confirmed memory]
  Registry --> Calendar[None / labeled synthetic events / separately approved read-only Calendar]
  Sources --> Slots[Deadline policy + conflict-free availability]
  Calendar --> Slots
  Slots --> Qwen[Existing Qwen3.5 9B at 127.0.0.1:1235]
  Qwen --> Validate[Validate known decision IDs; render grounded briefing]
  Validate --> Review[Original / proposal / reason: Confirm, Edit, Reject]
  Review -->|Explicit Confirm| Save[Existing authenticated planner API + revision check]
  Save --> D1[Existing planner JSON: task + atomic ARC receipt]
  D1 --> Verify[Fresh signed receipt verification and safe Undo]
  Review -->|Reject| NoWrite[Metadata audit only; no Grove mutation]
```

ARC is the entry point inside the existing Grove workspace. The real Canvas
Clock, Time-first layout and theme definitions are unchanged. The existing
Advice and Talk modes remain available. A validated startup handoff opens the
ARC panel; model inference still requires **Prepare my briefing**. This phase
does not replace the existing automatic voice-briefing controller.

The tool sequence is `grove.read_snapshot`, `calendar.read_events`,
`memory.read_confirmed`, `time.find_slots`, `qwen.select_next`, and
`grove.propose_reschedule`. Explicit task drafts use `grove.propose_create`.
Every tool validates arguments and results and records timing/state. The model
cannot select arbitrary tools, execute code, run a shell, access arbitrary URLs,
or write tasks. Existing Grove ranking protects urgent priorities. Qwen selects
from valid supplied decision IDs; factual briefing text is rendered from those
records. This is bounded orchestration, not an unrestricted autonomous agent.

## Verified demonstration

The tests use **three synthetic tasks**, **two clearly labeled synthetic
calendar events**, a Java submission deadline, an unfinished portfolio goal
with **0/3 recorded steps**, and three explicitly approved example memory facts.
They call the real running Qwen model. No demo records are inserted into the
application or a real account by default.

The synthetic 09:00 IST run returned Java as the due-today priority and a
45-minute conflict-free slot, plus an optional lower-priority portfolio deadline
change. It reported the recorded 0/3 goal progress and explicitly said that no
change was saved. The actual result, source trace and proposed before/after
values are in the review package's `core.json`. Browser demonstrations use real
current time and an explicitly synthetic all-day availability fixture, so their
slot times differ from the morning unit scenario.

Brave and Opera exercised the actual local authenticated API: read without
mutation → Reject without mutation → Edit without mutation → Confirm and reload
persistence → duplicate request rejected with 409 → signed receipt verification
(including repeated verification) → Undo. Reviewed task creation uses the same
task store and also passes Undo. Injected unavailable-model and failed-save
conditions leave stored task data unchanged. Low-energy Focus starts the actual
recommended duration, with no completed session fabricated.

Measured on this laptop with Qwen already loaded: the full core run took
**2.51 seconds**, including **2.48 seconds** for inference. Browser model calls
took **2.15 and 1.95 seconds**. Test-process RSS was approximately **150 MiB**;
this excludes LM Studio/model memory and is not a hardware-independent benchmark.

## Security, storage and recovery

- Existing exact Grove origin allowlist, loopback Host/peer checks, one-time
  pairing and Bearer authentication protect companion routes. Development
  origins are available only in explicit development mode.
- Grove issues a short-lived HMAC-signed projection using the existing server
  secret. The companion verifies it through the fixed Grove endpoint and binds
  the canonical account and nonce to the paired session. It receives no Grove
  login cookie or write credential. Notes, profile/contact fields and private
  sentinels are excluded from model context.
- All writes remain in the browser's existing authenticated planner API and use
  optimistic revisions. ARC adds optional, validated `arc.version=1` receipts
  inside existing planner JSON; no SQL/schema migration or second task store.
  Commit receipts and Undo status persist atomically with task state (last 100).
  They are operational records within the user's planner, not a separate
  tamper-proof audit system.
- The coordinator bounds runs, context, model output, conversation turns and
  timeouts. Duplicate deliveries cannot repeat inference or revive a resolved
  proposal. Cancel/disconnect/HTTP interruption aborts ongoing reads/inference.
  Saving is separately labeled and cannot falsely be cancelled as "nothing saved."
- Confirm, Edit and Reject are mutually locked while processing. Edits require
  fresh signed context. Save acknowledgment requires a real committed receipt;
  repeated verification rechecks it without repeating a write. Undone receipts
  cannot be claimed as committed. Safe Undo refuses intervening planner changes.
- The existing private startup directory can retain bounded metadata-only
  `arc-audit.jsonl` entries (IDs, state and timestamp). No task text, model output,
  profile facts, OAuth tokens or pairing secrets are logged. A failed log write
  cannot turn a successful Grove save into a false failure.
- Runs and short conversation state are in memory. Restarting never replays a
  task write; the user reads Grove again and prepares a new review. Durable
  receipts remain available in Grove. An uncertain save is verified before retry.

## Calendar permissions and memory

Real Calendar OAuth remains **disabled**. No personal account was connected.
The prepared desktop authorization flow requests only
`https://www.googleapis.com/auth/calendar.events.readonly`, with PKCE S256,
random one-use state, loopback callback and independent account separation.
It never requests Gmail, Drive, Contacts or Calendar writes. Connection status,
refresh, expired/revoked credentials, disconnect and remote revocation failures
are handled explicitly. Events are bounded, primary-calendar-only and omit
descriptions/attendees; unsupported dates fail rather than imply free time.

After separate approval, setup requires a Google Desktop OAuth client, trusted
companion configuration (`GROVE_ARC_GOOGLE_OAUTH=1`, client ID, optional client
secret) and the existing private data directory. Tokens use Windows CurrentUser
DPAPI with validated user/SYSTEM directory ACLs. Refresh tokens are partitioned
by canonical Grove account; access tokens remain in RAM. No real credential is
included in the fixtures or review package. Google client setup and real consent
remain an unverified release step for enabling this integration.

Design references: [desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app),
[Calendar scopes](https://developers.google.com/workspace/calendar/api/auth),
[token revocation](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke).

Versioned memory records contain kind, text, confirmation status, source
reference/import timestamp and update timestamp. Only explicitly shared,
confirmed facts enter inference. This phase keeps selected facts in the active
UI/run, not a durable cross-device memory database. Future ChatGPT summaries or
exports must pass explicit import preview, source labeling and confirmation;
there is no direct access to ChatGPT history or memory.

## Verification and limits

Passed TypeScript, changed-file lint, production build, ARC core/security tests
with real Qwen, Calendar/OAuth fixtures and a synthetic Windows DPAPI round trip,
existing voice/local-AI regressions, and Brave/Opera desktop/narrow/Android
browser flows. Five-theme visual checks confirmed rendered Canvas, ARC styling
and saved preferences for Grove, Midnight, Forest, Lavender and Minimal.
The abrupt test-parent termination check removed its guardian and native speech
worker. The test now normalizes Windows executable paths while retaining strict
ownership checks. Existing Clock/theme/auth/Cloudflare/startup-controller sources
are unchanged, and the actual startup shortcut retains its previous SHA-256.
The launcher only gains the existing private directory argument for ARC auditing.

Full-repository lint still reports **20 errors in unchanged pre-existing files**;
changed-file lint is clean. No Python source is added or changed; no new Python
runtime is required. Disposable local QA accounts were removed after verification.

Limitations: no real Google consent test, physical microphone/speaker test or new
Windows sign-in test in this phase. Browser voice output is simulated and no
microphone recording occurs. Local reasoning requires the Windows laptop and
running companion/model; mobile retains cloud Grove access without localhost
requests. Availability uses Grove's existing IST policy and bounded daily context.
The optional reschedule is a reviewable one-day deadline heuristic, not an
automatically saved multi-day calendar allocation. Long-term memory, background
agency and external writes are intentionally outside this phase.

Recommended next phase: review this candidate, then separately approve a small
real Calendar read-only trial and a source-reviewed durable-memory import flow.
Neither requires installing OpenJarvis or a second model stack. Deployment and
physical audio trials need their own review; neither has been performed here.

Reproduce with `npm run test:arc` (fixtures),
`GROVE_ARC_REAL_MODEL=1 npm run test:arc` (real localhost Qwen),
`npm --prefix arc/node run test:calendar`, and `npm --prefix arc/node run test:browser` against a local HTTPS
production preview. Browser tests require installed Brave/Opera and Playwright;
they use disposable local D1 data only.
