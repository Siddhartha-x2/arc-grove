# ARC Phase 2 — verification, release checklist and rollback

Prepared 2026-11-04 on `arc/claude-handoff`. **Nothing here is deployed.**
Every step marked *(approval)* needs the owner's explicit go-ahead at the time it runs.

## 1. What changed in the completion session

| Commit | Change |
| --- | --- |
| `c011d88` | Timezone-aware Calendar planning (`lib/arc-contract.ts` IANA helpers; `arcSlots`/`arcConflicts` no longer assume `+05:30`); zone-window Google reads with bounded 429/5xx retry (`scripts/arc-calendar.mjs`); companion-side confirmed + not-private memory guard and provenance-labelled model input (`scripts/arc-agent.mjs`); controlled recovery of corrupt ARC records (`validArcState`/`repairArcState`, used by `normalizeState`, `validState` and `/api/arc/context`). |
| `2d3dc0c` | `runStartup` takes an optional port (default 43177); `test:startup` runs on an OS-assigned port. |
| `c2522bb` | Blocked automatic browser speech offers one-click "Use Windows voice and play". |
| `4141638` | `npm run test:arc:hardening`. |
| `a1f4a2b` | `npm run bench:arc:qwen` (real local model). |

No change to: Grove Clock, themes, Time-first layout, auth, D1 schema, Worker
config, Windows startup registration or shortcut, LM Studio, Google Cloud.

## 2. Evidence by requirement

**Memory.** Lives in the account's existing planner row (`arc.memory`), so it
survives companion restarts and browser reloads by construction. Tests show
save, then restart (a fresh companion instance), then retrieve; edit and delete
are reflected after the restart. Saved records are private by default, and only
`confirmed` + `share: true` + relevant records (≤12 of ≤100) leave Grove. The
companion independently drops `share: false` and non-confirmed records, including
per-briefing selections. Account isolation: a paired session cannot switch account,
and the Phase 2 suite shows a second account receives empty memory. Concurrent
writes: the exact CAS `UPDATE … WHERE user_id=? AND revision=?` rejects the stale
writer. D1 applies each UPDATE atomically. Corruption: malformed or duplicate
records are dropped individually on read, so saves recover. Valid data is never
rewritten. A missing or short `GROVE_AUTH_SECRET` fails closed. Export is
client-side from the signed-in account's own state.

**Actions.** Every change is propose → review → confirm/edit/reject → planner PUT
with an expected revision → receipt → Undo. Tested: create, edit-before-confirm,
reject (no write), reschedule, priority, reservation with a Calendar conflict
recheck, duplicate confirm, 5-minute expiry, stale revision, unknown task, Undo
refusing after a later user edit, a cross-account session, and forged, replayed or
malformed requests.

**Model.** Real Qwen verified (benchmarks in `ARC_STATUS.md`). Output is
JSON-schema constrained to supplied task and slot IDs. Hallucinated IDs, extra keys,
tool calls, prose, truncated output, upstream 500, LM Studio offline and model
unloaded all return a clear error and no action. Calendar text containing
"Ignore previous instructions…" is passed only as labelled untrusted data and
cannot create an action.

**Calendar (synthetic only).** One local planner day in its IANA zone (23/25-hour
DST days), Google `timeZone` parameter, recurring events expanded, cancelled events dropped,
transparent events treated as free, exclusive all-day end dates, midnight-crossing
events, offsets converted (UTC, New York), pagination merge, a 96-event cap,
a page cap, Retry-After and backoff (≤2 retries), persistent 429 handling, offline
handling, revoked refresh tokens, disconnect stopping further reads and refreshes,
and account isolation.

**Voice.** Root cause of unreliable automatic speech: Chromium browsers (Brave,
Opera) refuse `speechSynthesis.speak()` without a prior user gesture. That is
browser policy, not a Grove bug. Existing guards (Web Lock against duplicate tabs,
a per-launch attempt key, a daily completion key set only after an observed end,
a hold key, an 8 s start watchdog) were already correct. The reliable path is the
existing **Windows voice** output (local System.Speech via the paired companion,
which autoplay rules don't affect). The new button offers it in one click when
browser speech is blocked. Mobile never shows laptop voice. Automated: native
synthesis to RAM, lifecycle, consent and lease gates. **Physical speaker playback was not tested.**

## 3. Owner-run checks still required before release

1. **Browser regressions** (`test:arc:phase2:browser`, `test:arc:browser`, `test:ux:browser` where present).
   Blocker found: the local preview needs `GROVE_PUBLIC_URL=https://localhost:3000`
   in the build's local `.dev.vars`, which is generated from your local env file.
   The assistant may not read or edit those. Either add that line to your
   local-only `.env.local`, rebuild, and run:
   ```bash
   npx wrangler dev --config dist/server/wrangler.json --local --ip localhost --port 3000 --local-protocol https --persist-to .wrangler/state
   ```
   ```bash
   GROVE_PLAYWRIGHT_MODULE=<path to playwright-core index.mjs> npm run test:arc:phase2:browser
   ```
   or explicitly allow the assistant to make that local-only edit. Remove the
   line and rebuild before any deploy build.
2. **Manual UI pass in Brave and Opera, desktop and phone width:** Grove Clock
   drag/edit/save and animation, all five themes, Time-first home, tasks and
   priorities, focus timer, ARC memory add/edit/delete/export, a briefing with
   Calendar "none", a priority change and a focus reservation with Undo.
3. **Physical voice:** Listen/Replay through the speakers, automatic startup
   briefing with Windows voice selected after a real sign-in, Mute stays silent.

## 4. Release checklist *(approval required to execute)*

- [ ] Owner checks in section 3 complete; all offline suites PASS on the exact commit.
- [ ] Push `arc/claude-handoff` to the private remote (owner).
- [ ] *(approval)* `npx wrangler login`, then record the current production version as the rollback target:
      `npx wrangler deployments list --name grove`.
- [ ] Clean build: `npm run build`, with no local QA vars in the env file.
- [ ] Confirm production secrets exist without printing them:
      `npx wrangler secret list --name grove` shows `GROVE_AUTH_SECRET`.
- [ ] *(approval)* `npm run deploy`. **No `db:migrate`**: Phase 2 has no schema change.
- [ ] Restart the companion from the same commit so the frontend and companion match
      (Windows startup Stop/Run, or sign out and in). No startup registration change.
- [ ] Production smoke test: sign in; planner loads; `/api/arc/context` returns 401 when
      signed out; pair the companion; Grove-only briefing; one priority change, then Undo;
      one memory add, then delete; Clock and all five themes; phone-width layout shows
      "use your laptop" with no fake AI output.
- [ ] Update `ARC_STATUS.md` and `README.md` with the new version id and date.

## 5. Rollback

- **Worker:** `npx wrangler rollback <previous-version-id> --name grove` *(approval)*.
  This needs the version recorded before deploy. Not tested on this account yet.
- **Data:** no migration to revert. Planner rows keep any `arc` data. The
  production-era validator accepts it and its client preserves it on save
  (VERIFIED offline), so memory and receipts stay dormant, not lost.
- **Companion:** check out the previous commit and restart the companion. The old
  frontend never calls `/arc/*`. `/recommend`, `/voice/*`, `/pair` and `/startup/*`
  are unchanged, so either companion works with either frontend.
- **Browser cache:** the service worker caches only `offline.html`. A reload
  picks up the rolled-back assets. Sessions are D1 rows, so sign-ins survive.
- **Unverified:** an actual production rollback, and session continuity across it.

## 6. Memory privacy and deletion retention

Deleting a record removes it from the planner row on the next successful save,
so it is excluded from all future snapshots and model requests. Copies can remain in:

- D1 Time Travel point-in-time history, for the account plan's retention window (Cloudflare documents 7 days on Free and 30 days on Paid; check this account's plan).
- Any export file the user downloaded.
- Companion RAM, for an in-flight or recent run snapshot (≤10 minutes, or until the companion restarts).
- LM Studio's own local logs, if its developer logging is enabled. ARC sends `store: false`.

The companion audit file `arc-audit.jsonl` holds only run/action IDs, states and timestamps.

## 7. Configuration (names only; never commit values)

| Where | Variable | Purpose |
| --- | --- | --- |
| Worker secret | `GROVE_AUTH_SECRET` | Better Auth and ARC snapshot HMAC (≥32 chars) |
| `wrangler.jsonc` var | `GROVE_PUBLIC_URL` | Public origin (production URL) |
| Companion env | `GROVE_LM_API_KEY` | Optional LM Studio API key |
| Companion env | `GROVE_ARC_GOOGLE_OAUTH` | `1` enables real Google OAuth. **Keep unset** until the trial is approved. |
| Companion env | `GROVE_ARC_GOOGLE_CLIENT_ID` / `GROVE_ARC_GOOGLE_CLIENT_SECRET` | Desktop OAuth client (not created) |
| Tests | `GROVE_PLAYWRIGHT_MODULE`, `ARC_BENCH_RUNS`, `GROVE_ARC_REAL_EMPTY` | Browser driver path, benchmark runs, real empty-task check |
