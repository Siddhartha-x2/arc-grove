# ARC × Grove — Phase 2 verification

Based on verified candidate `f5021cc`. Locally implemented and tested on
November 4, 2026. **Not deployed; no personal Google authorization.**

## Implemented

- **Persistent account memory:** optional, validated `arc.memory` in the existing
  account-owned planner JSON. Uses Grove authentication, synchronization and
  optimistic revisions; no new database, table, migration or task system.
  Stores short goals, preferences, projects, milestones, learning objectives,
  decisions, commitments, selected conversation summaries and self-reported
  progress. Actual verified progress remains in Grove's existing task/session
  records, which ARC reads directly. Approved action receipts persist separately.
- **Review and privacy:** add/edit/delete/export in the existing ARC panel;
  confirmation status, provenance and timestamps remain visible. Original source
  and recording timestamp survive editing. New records are private by default.
  A record must be shared, confirmed and relevant, and the user must explicitly
  include saved memory in the briefing. Inferences and external claims are not
  retrieved as facts. At most 100 records of 240 characters are stored; at most
  12 relevant records enter an individual request. No automatic ChatGPT import,
  transcript capture, microphone activation or hidden background inference.
- **Authenticated retrieval:** the existing 90-second signed Grove snapshot
  carries only the selected memory projection. Companion access still requires
  exact authorized Origin/Host, loopback binding and a paired Bearer session.
  The canonical account is checked on every signed read. Eight bounded, one-use
  nonces allow concurrent status/read requests without invalidating each other.
  No global companion memory database or plaintext personal-memory file exists.
  Memory is cloud account data, not end-to-end encrypted; export is an explicit
  download. Previously sent model context is not a remotely erasable memory store.
- **Calendar intelligence:** reuses the prepared dedicated read-only connector,
  identifies supplied commitments and overlaps, and excludes busy periods from
  focus suggestions. Calendar connection status is bound to a fresh Grove proof,
  so saved credentials can be recognized/revoked after restart without new
  consent. Refresh/disconnect and callback/token-write races cannot restore a
  disconnected account. Uncertain remote revocation is reported honestly.
- **Grounded briefing:** combines the authorized Grove projection, explicitly
  included relevant memory, selected Calendar source and actual recorded weekly
  progress. Shows a priority/reason, unfinished work, deadline, suitable working
  interval, commitments and any overlaps. Existing optional Listen/Replay remains.
  Qwen chooses validated IDs under Grove's urgency policy; factual text is rendered
  from those records. This remains bounded orchestration rather than unrestricted
  autonomous reasoning or writes.
- **Reviewed actions:** existing create/reschedule plus explicit priority changes
  and focus reservations in the existing Grove Clock. Reservations recheck the
  exact interval against fresh Grove/Calendar data before saving. They reserve
  future time, never record completed study. All changes use the existing planner
  API, revision protection, unique action IDs, receipts and safe Undo. Reservation
  Undo also restores inherited routine behavior. Task actions preserve memory.

## Actual verification

| Check                                           | Result                                                                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TypeScript, changed-file lint, production build | Passed                                                                                                                                                                               |
| Full repository lint                            | 20 existing errors in unchanged files; no new changed-file errors                                                                                                                    |
| Persistent memory and relevance                 | CRUD/source preservation, bounds, private/inferred/unrelated exclusion passed                                                                                                        |
| Full companion restart                          | A confirmed synthetic exam goal was saved through the real local Grove API; test Node process was terminated and a new PID paired; after browser reload ARC retrieved the same goal  |
| Real Qwen                                       | Briefing request included the saved goal plus labeled synthetic Calendar events; private/inferred/unrelated test markers never entered the model request                             |
| Isolation/synchronization                       | Anonymous read denied; second authenticated account received empty memory; separate sign-in saw edits/deletion and action receipts                                                   |
| Reviewed actions                                | Priority change and focus reservation persisted through actual local APIs; safe Undo passed; no completed session invented                                                           |
| Calendar connector                              | Fixture-authorized reads, conflict/free-time checks, changed-conflict preflight rejection, scope/PKCE/callback/refresh/revocation/account separation and restart revalidation passed |
| Credential protection                           | Synthetic Windows CurrentUser DPAPI/private-ACL round trip passed; no personal tokens used                                                                                           |
| Existing behavior                               | ARC core, voice and local-AI regressions passed; Brave/Opera desktop/narrow/Android task, CAS, rejection, Undo, Focus and unavailable-model flows passed                             |
| Design/startup                                  | Original Clock, Time-first/theme/auth/infrastructure/startup-controller sources unchanged; all five themes rendered and persisted; actual startup shortcut hash unchanged            |

All test accounts and task/memory records were disposable **local** data and were
cleaned up. No production Worker, database, secrets, user records or Windows
startup registration were modified. Test companions used separate ports and were
stopped; the real LM Studio service and startup companion were left running.
Physical audio and a new Windows sign-in were not tested in this phase.

## Exact Google permission and approval boundary

Only `https://www.googleapis.com/auth/calendar.events.readonly` is requested.
Google describes this as viewing events on calendars the account can access;
ARC currently queries only the **primary calendar**. No Gmail, Drive, Contacts,
Calendar writes, calendar-list scope or separate free/busy scope is requested.
Free intervals are computed locally from the event times and Grove availability.
Event descriptions and attendees are excluded from the retrieved fields.

The desktop flow uses PKCE/state and a loopback callback on the existing
companion port. Access tokens remain in RAM; account-partitioned refresh tokens
use CurrentUser DPAPI in the existing protected user/SYSTEM directory. Credentials
are never sent to Qwen or Cloudflare. See Google's
[Calendar scope reference](https://developers.google.com/workspace/calendar/api/auth)
and [desktop OAuth flow](https://developers.google.com/identity/protocols/oauth2/native-app).

**STOP:** real OAuth remains disabled. A personal account consent page must not be
opened until the owner explicitly approves the real read-only Calendar trial.
It also needs a separately configured Desktop OAuth client and Calendar API
access. No Cloudflare resource or database is required for that authorization.

## Remaining limits and operation

- Real Google account/token behavior remains unverified until the approved consent
  trial. This phase uses synthetic events and simulated authorized Google responses.
- Memory retrieval is bounded keyword relevance, not embeddings. Conversation
  summaries are explicitly entered/reviewed; full transcripts are not retained.
  User-confirmed progress claims are labeled self-reported, while verified progress
  comes from actual Grove records. No completion is inferred from conversation.
- Calendar planning is a bounded daily primary-calendar view using Grove's existing
  IST policy. Oversized/truncated commitment projections fail closed for free-time
  recommendations. A reservation is a reviewed Grove block, not a Google event or
  an atomic lock against subsequent external Calendar changes.
- Local reasoning requires the Windows companion and model. Mobile retains account
  memory controls and cloud Grove functionality, with local-model fallback.
  With no unfinished task, ARC summarizes commitments and free time, then asks the
  user to choose/draft a task. Task-specific actions remain disabled.
- Existing action-history bounds remain: 100 durable receipts, 10 in a signed
  read. A fresh review is required after intervening planner changes or expiration.
- Release requires both the updated frontend and companion; restart the existing
  companion when a deployment is separately approved. No new startup entry/service
  is needed. Deployment has not been approved or performed for this candidate.

Run `npm --prefix arc/node run test:phase2`, `npm --prefix arc/node run test:calendar` and, against an existing
local HTTPS production preview, `npm --prefix arc/node run test:phase2:browser`.
The browser test uses installed Brave and the existing localhost Qwen model;
`test:arc:browser` covers the preserved Brave/Opera/mobile workflows.
