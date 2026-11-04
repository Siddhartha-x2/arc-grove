# ARC × Grove — verified status

**Audit date:** 2026-11-04 (IST), by Claude Code, after the Codex → Claude handoff.
**Method:** read-only inspection of this checkout, its git history, the public
site and the local LM Studio/companion ports, plus offline test runs. Nothing in
production, Google Cloud, D1, Windows startup or real account data was changed.

Update this file whenever deployment, OAuth or test state changes. Mark every
claim VERIFIED (checked directly, with the date) or REPORTED (from a prior
session's notes, not rechecked).

## Repository

| Item | State |
| --- | --- |
| Checkout | `C:\Users\siddh\Documents\Codex\2026-09-06\can\work\grove-cloudflare` |
| History | All landmark commits are ancestors of `master`; `arc/claude-handoff` descends from it with handoff/backup-only changes (VERIFIED) |
| Head of `master` | `8ac3536` Record Google account security prerequisite for Calendar trial |
| Working branch | `arc/claude-handoff`; preserve `master` independently, do not merge |
| Handoff commits | `7c9ca1f` committed Claude's docs and the previously pending trial update; `bfba752` separately records the owner's OAuth pause. Later backup-only commits descend from these. |
| Working-tree baseline | Clean before backup preparation. Use `git status --short` for the current state. |
| Private repository | `https://github.com/Siddhartha-x2/arc-grove`; created PRIVATE on 2026-11-04, with Pages off. Verify branch tips with `git ls-remote origin` rather than treating this document's own commit as its latest tip. |
| File owner | Repo files are owned by the Codex sandbox Windows account. A git `safe.directory` entry for this path was added to the user's global git config on 2026-11-04 so git works as `siddh`. |

Commit landmarks, oldest → newest (all on `master`):

| Commit | Content | Deployed? |
| --- | --- | --- |
| `55e1fe4` | Voice Assistant v1 | REPORTED live as Worker `88d5b79d-…` (README) |
| `05b787e` | Voice release docs | docs only |
| `c02e332` | Windows startup settings repair | local launcher, not a Worker change |
| `86efddc` | Startup speech guards, opt-in Windows briefing voice | not deployed (no record) |
| `af62d0b` | ARC branding + OpenJarvis assessment | not deployed (no record) |
| `f5021cc` | ARC Phase 1: bounded agent, reviewed actions | **not deployed** (VERIFIED: live `/api/arc/context` → 404) |
| `a4f5b08` | ARC Phase 2: persistent memory, Calendar-aware actions | **not deployed** (VERIFIED, same probe) |
| `4637ce0` | Truthful briefing when no unfinished tasks | not deployed |
| `8ac3536` | Calendar-trial doc update | docs only |

## Deployment

| Check | Result |
| --- | --- |
| `https://grove.studyhaven.workers.dev/` | Responds (307 → sign-in). VERIFIED |
| `/api/planner` unauthenticated | 401. VERIFIED |
| `/api/arc/context` | 404, so ARC Phase 1/2 server code is not live. VERIFIED |
| Live Worker version id | UNKNOWN. Wrangler is not logged in for user `siddh`; checking needs `wrangler login` (owner approval). README reports `88d5b79d-41c1-4deb-8583-2d9f47c5f88b`. |
| Worker / DB config | `wrangler.jsonc`: Worker `grove`, D1 `grove-db` binding `DB`, `drizzle/` migrations 0000–0001. Phase 2 needs **no migration** (memory lives in planner JSON). |

## Local services (2026-11-04)

| Service | Result |
| --- | --- |
| LM Studio `127.0.0.1:1235` | `/api/v1/models` → 200. VERIFIED reachable (model identity not rechecked) |
| Companion `127.0.0.1:43177` | Up; rejects requests without an allowed Origin (403). VERIFIED |

## Tests run 2026-11-04 (offline, fixtures only)

| Command | Result |
| --- | --- |
| `tsc --noEmit` | PASS |
| `oxlint` (full repo) | 20 errors, all pre-existing: 18 in vendored `components/ui/*`, 1 in `hooks/use-mobile.ts`, 1 in `scripts/check-daily-pilot.mjs`. None in ARC code. |
| `npm run test:arc:phase2` | PASS |
| `npm run test:arc:calendar` | PASS (all Google endpoints are fixtures; DPAPI round trip synthetic) |
| `npm run test:arc` | PASS |
| `npm run test:local-ai` | PASS |
| `npm run test:voice` | PASS |
| `npm run test:startup` | **Fails with EADDRINUSE**. Not a regression: the test binds the fixed production port 43177, which the real startup companion owns. Run it only with the real companion stopped. The port is hard-coded in `scripts/grove-startup.mjs` (startup controller, deliberately unchanged). |
| Browser suites (`*:browser`) | Not run: they need a local HTTPS preview plus Brave/Opera. |

## Feature status

| Area | Status |
| --- | --- |
| Grove Clock, Time-first UI, five themes, auth, planner, tasks, focus | DONE / deployed (REPORTED); sources untouched by ARC phases |
| Local Coach + Qwen briefing via companion | DONE / deployed (REPORTED) |
| Voice v1 (manual record → local transcription → reviewed actions) | DONE / deployed (REPORTED). Real microphone + Indian-English accuracy not confirmed. |
| Windows startup (supervisor + companion + LM Studio readiness) | DONE (REPORTED; owner confirmed after a real reboot) |
| Automatic spoken briefing at launch | PARTIAL: inconsistent (autoplay / once-per-day guard). Not fixed. |
| ARC branding | DONE locally, not deployed |
| Phase 1 agent: grounded briefing, typed create/reschedule proposals, Confirm/Edit/Reject, receipts, Undo | DONE locally (VERIFIED by tests), not deployed |
| Phase 2 memory: account-scoped `arc.memory` in planner JSON, CRUD/export, private by default, confirmed+shared+relevant retrieval (≤12 of ≤100) | DONE locally (VERIFIED by tests + code read), not deployed |
| Phase 2 actions: priority change, focus reservation, revision-checked, Undo | DONE locally (VERIFIED by tests), not deployed |
| Calendar connector (read-only, PKCE, loopback, DPAPI refresh token, revoke) | DONE against fixtures; **real OAuth disabled** (`GROVE_ARC_GOOGLE_OAUTH` unset) |
| Real Google Calendar | BLOCKED on owner approval (see below) |
| ChatGPT context import | NOT DONE (manual memory entry only; by design) |
| Proactive scheduler / deadline monitoring | NOT DONE |
| Wake word / always-listening | NOT DONE, intentionally out of scope |
| Mobile local AI when laptop is off | NOT DONE (mobile falls back to cloud Grove features) |

## Google Calendar OAuth: paused

From the committed `ARC_CALENDAR_TRIAL.md` and the owner's handoff.
REPORTED; Google Cloud was **not** opened in this audit.

- Existing Cloud project selected; app configuration and External/Testing
  audience completed by the owner.
- Desktop client form "ARC Grove Windows Read-only Calendar Trial" was prepared
  but **not submitted**. "Use this client for an AI-powered agent" is unchecked.
- No client JSON, no DPAPI credential, no consent screen, no token, no event read.
- Only scope ever to be requested: `https://www.googleapis.com/auth/calendar.events.readonly`.
- **Owner instruction: leave it. Do not click Create, change OAuth config or
  start consent without explicit approval.**

## Security review notes (2026-11-04)

Checked in code, no blocking issues found:

- Snapshot HMAC (`lib/arc-proof.ts`) refuses secrets shorter than 32 characters,
  so a missing `GROVE_AUTH_SECRET` fails closed. Proofs expire after 90 s.
- `/api/arc/context` GET requires a Grove session and returns no CORS headers.
  Memory is included only when `memory=1`, and only confirmed + shared + relevant records.
- `/api/planner` PUT: session + same-origin (when Origin is sent) + revision compare-and-swap.
- Companion binds `127.0.0.1` only, requires exact Host and an allowlisted Origin
  (production origin; localhost:3000 only in development), plus pairing and Bearer sessions.
- Calendar: single exact scope enforced on grant and refresh. The `fields=` mask
  excludes descriptions and attendees. Pagination is bounded and fails closed.
  Real OAuth is off unless env-enabled.
- Service worker caches only `offline.html`, so no stale app shell can survive a deploy.
  Older clients spread unknown planner keys, so `arc.memory` is not dropped by a pre-ARC tab.

Risks to track:

1. **Backup verification.** The owner authorized the private repository backup; check remote branch hashes and the redacted backup audit before claiming completion. See `ARC_BACKUP.md`.
2. Calendar day window hard-codes IST (`+05:30`) in `scripts/arc-calendar.mjs`. Fine for the owner today, wrong if travelling.
3. Calendar event **summaries** still reach Qwen. They are untrusted text and a prompt-injection surface. Mitigated because Qwen only selects validated IDs and every write needs review, but keep this in mind before adding any tool.
4. `test:startup` targets the live companion port, so it can't run in normal use (see above).
5. Memory is cloud account data in D1 and is not end-to-end encrypted (documented in `ARC_PHASE2.md`).
