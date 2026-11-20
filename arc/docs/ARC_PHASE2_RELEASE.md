# ARC Phase 2 — verification, release checklist and rollback

Prepared 2026-11-04 on `arc/claude-handoff`. **Nothing here is deployed.**
Every step marked *(approval)* needs the owner's explicit go-ahead at the time it runs.

## 1. What changed in the completion session

| Commit | Change |
| --- | --- |
| `c011d88` | Timezone-aware Calendar planning (`lib/arc-contract.ts` IANA helpers; `arcSlots`/`arcConflicts` no longer assume `+05:30`); zone-window Google reads with bounded 429/5xx retry (`scripts/arc-calendar.mjs`); companion-side confirmed + not-private memory guard and provenance-labelled model input (`scripts/arc-agent.mjs`); controlled recovery of corrupt ARC records (`validArcState`/`repairArcState`, used by `normalizeState`, `validState` and `/api/arc/context`). |
| `2d3dc0c` | `runStartup` takes an optional port (default 43177); `test:startup` runs on an OS-assigned port. |
| `c2522bb` | Blocked automatic browser speech offers one-click "Use Windows voice and play". |
| `4141638` | `npm --prefix arc/node run test:hardening`. |
| `a1f4a2b` | `npm run bench:arc:qwen` (real local model). |
| `ca442ef` | **Bug fix:** a startup launch no longer auto-opens the ARC modal over Home's spoken-briefing controls (regression from Phase 1 `f5021cc`, never deployed). |
| `5c10818` | Browser suites isolated from the live companion (`scripts/test-loopback.mjs`), updated for the ARC tab layout; new browser check for the Windows voice fallback. |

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

## 3. Browser verification (2026-11-04, local only)

Run against a local build with disposable `@grove.test` accounts in LOCAL D1
(0 left afterwards). Real Qwen at 127.0.0.1:1235; test companions on their own
ports (the live companion kept PID 37284 and was never contacted).
Production, Google and `.env.local` were not changed (`.env.local` was restored
byte for byte after a brief, unused QA edit).

| Suite | Browsers | Result |
| --- | --- | --- |
| `check-ux-browser` | Chrome (installed) | PASS: original Clock pointer and keyboard block editing, focus flow, all five themes persist, mobile Home, Undo, 320–1440 px layouts, 44 px tap targets, no browser errors |
| `check-arc-browser` | Brave, Opera | PASS: signed Grove read, real-Qwen briefing, Edit/Reject/Confirm, CAS replay 409, safe Undo, model offline, failed save, reviewed draft, 390 px Clock/agent, Android fallback |
| `check-arc-phase2-browser` | Brave | PASS: real-Qwen memory, full companion restart, local API actions/Undo, memory CRUD/export, session persistence, mobile layout |
| `check-briefing-browser` | Brave, Opera | PASS after fix `ca442ef`: blocked autoplay never marks completion or loops, Replay, Stop, Mute, tab exclusion, visibility wait, Windows voice route, **new Windows fallback button**. Both browsers' native probe returned `not-allowed` without a user gesture. |
| `check-voice-browser` | Brave, Opera | PASS: synthetic AudioWorklet capture, local CPU ASR, editable transcript, no automatic writes, denied-permission fallback, no real microphone grant |
| `check-local-coach-ui` | Chrome | PASS (8 checks) |
| `check-startup-browser` | Chrome, HTTP dev server | PASS with `GROVE_SKIP_SW_CACHE=1`. The service-worker cold-cache step needs the production server over plain-HTTP localhost; `sw.js`/`offline.html` are unchanged since the deployed `55e1fe4`. |
| `check-local-ai-browser` | n/a | NOT RUN: by design it opens the production site and the live companion |
| `check-v11-browser` | n/a | Wrapper around `check-ux-browser` (passed) |

**Bug found and fixed:** `ca442ef`, see section 1. The other two failures were
stale test expectations (the dialog now opens on the Briefing tab), corrected in
`5c10818` without weakening any assertion.

**Recipe.** `npm run build`, then overwrite the build's local `dist/server/.dev.vars`
with a random `GROVE_AUTH_SECRET` and `GROVE_PUBLIC_URL=https://localhost:3000`
(gitignored, regenerated by the next build). Then run:

```bash
npx wrangler dev --config dist/server/wrangler.json --local --ip 127.0.0.1 --port 3000 --local-protocol https --upstream-protocol https --persist-to .wrangler/state
```

`--upstream-protocol https` is required: without it the local proxy hands the
Worker `http://` URLs and Better Auth rejects the origin. Set
`GROVE_PLAYWRIGHT_MODULE` to a `playwright-core` `index.mjs` and
`GROVE_TEST_ORIGIN=https://localhost:3000`. `check-startup-browser` uses
`npx vinext dev --port 3000` with `GROVE_TEST_ORIGIN=http://localhost:3000`.
Rebuild before any deploy so `.dev.vars` returns to the local env file's values.

**Leak check after the clean rebuild:** `.env.local` unchanged (83 bytes, no QA
line); `dist/server/.dev.vars` has no QA value; the deploy config's
`GROVE_PUBLIC_URL` is the production URL; the client bundle has no `localhost:3000`.
The one server-bundle match is vinext's internal URL normaliser. `.dev.vars` is
never uploaded by `wrangler deploy`.

## 4. Remaining manual checks (owner, physical hardware)

Automated tests used synthetic audio and RAM-only Windows synthesis. Not yet verified:

1. **Speakers, browser voice:** open Grove, select Listen; hear the briefing; Stop
   interrupts; Replay plays again; Mute stays silent. Check in Brave and Opera.
2. **Windows voice fallback:** with the companion paired and browser output
   selected, launch Grove from the Windows startup shortcut. Expect "Your browser
   blocked automatic speech" plus **Use Windows voice and play**. Click it: the
   briefing plays through the speakers, and the output setting now shows Windows.
3. **Automatic startup briefing (Windows output):** sign out and back in to Windows.
   The briefing should speak once without any click, and not again after a refresh
   or a second launch that day. Disabled voice or automatic briefing stays silent.
4. **Microphone:** Talk to ARC, record a short Indian-English request such as
   "move my coding task to 6 PM". Check the editable transcript and that nothing
   saves until you confirm. Deny the mic permission once: a typed fallback appears.
5. **Phone:** Grove opens, there is no laptop voice or fake AI output, and tasks
   and plans are usable.

## 5. Deployment readiness

**Code: ready for an approved deploy.** All offline suites, the build, real Qwen
and every browser suite that can run locally pass, and the one real bug found is
fixed. **Physical audio and microphone are unverified** (section 4). They don't
block a frontend deploy because voice is opt-in and fails visibly, but run them
before relying on startup speech. **Real Google Calendar is not verified** and
stays disabled.

## 6. Release checklist *(approval required to execute)*

- [ ] Offline suites and section 3 browser suites PASS on the exact commit (done 2026-11-04 for `5c10818`); section 4 hardware checks done or accepted as pending.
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

## 7. Rollback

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

## 8. Memory privacy and deletion retention

Deleting a record removes it from the planner row on the next successful save,
so it is excluded from all future snapshots and model requests. Copies can remain in:

- D1 Time Travel point-in-time history, for the account plan's retention window (Cloudflare documents 7 days on Free and 30 days on Paid; check this account's plan).
- Any export file the user downloaded.
- Companion RAM, for an in-flight or recent run snapshot (≤10 minutes, or until the companion restarts).
- LM Studio's own local logs, if its developer logging is enabled. ARC sends `store: false`.

The companion audit file `arc-audit.jsonl` holds only run/action IDs, states and timestamps.

## 9. Configuration (names only; never commit values)

| Where | Variable | Purpose |
| --- | --- | --- |
| Worker secret | `GROVE_AUTH_SECRET` | Better Auth and ARC snapshot HMAC (≥32 chars) |
| `wrangler.jsonc` var | `GROVE_PUBLIC_URL` | Public origin (production URL) |
| Companion env | `GROVE_LM_API_KEY` | Optional LM Studio API key |
| Companion env | `GROVE_ARC_GOOGLE_OAUTH` | `1` enables real Google OAuth. **Keep unset** until the trial is approved. |
| Companion env | `GROVE_ARC_GOOGLE_CLIENT_ID` / `GROVE_ARC_GOOGLE_CLIENT_SECRET` | Desktop OAuth client (not created) |
| Tests | `GROVE_PLAYWRIGHT_MODULE`, `ARC_BENCH_RUNS`, `GROVE_ARC_REAL_EMPTY` | Browser driver path, benchmark runs, real empty-task check |
