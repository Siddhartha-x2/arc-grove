# Grove deploy plan: connector API and Connect ARC

Prepared 2026-11-04 on `arc/claude-handoff` (naming restored in the commit after `1713a6a`; use the branch head). **Nothing here has
run.** Each step marked *(approval)* needs the owner's explicit go-ahead at the time.

## 1. What this deploy is

It updates the existing Cloudflare Worker `grove` so that Grove exposes its
connector API and Settings → Connect ARC. That lets the standalone ARC on your
laptop read and, with your confirmation, change your real Grove.

ARC itself is not deployed anywhere: it stays a local program (`arc/`) on your laptop.

**Live today (VERIFIED read-only, 2026-11-04):**
- The live web manifest matches the pre-branding builds (`55e1fe4`/`86efddc`). The README records Worker version `88d5b79d-…` (`55e1fe4`).
- `/api/connector/*` and `/api/arc/context` both return 404.
- The exact live version id is UNKNOWN until `wrangler` is logged in.

**What changes (Worker code only; 31 files since `55e1fe4`):**

| Area | Change users notice |
| --- | --- |
| Connector API | New `/api/connector/token` and `/api/connector/v1/{tasks,schedule,focus,actions,undo}`. Dormant until you create a key. |
| Settings | New **Connect ARC** section: choose permissions, create, copy or revoke a key; export legacy ARC memory. |
| Planner API | Never sends connector keys to the browser; re-attaches them on save (one extra database read per save). |
| Voice / startup | Startup lands on Home; one-click "Use Windows voice and play" when the browser blocks speech; better speech guards (`86efddc`). |
| Local AI dialog | Opens on Advice; the retired ARC briefing tab and memory editor are gone. |
| Naming | Unchanged from production: "Grove — Your study space", Local Coach, "Talk to Grove" (D1 done). The only ARC wording is Settings → Connect ARC. |
| Data handling | Corrupt ARC records are repaired on read, not left to block saves; ARC timezone helpers. |

**What does not change (VERIFIED by diff):**
- the D1 schema and migrations (no `db:migrate`)
- `wrangler.jsonc`
- dependencies (`package.json` gained test scripts only)
- secrets
- the Grove Clock, Time-first layout and the five themes

The Windows startup companion already runs this code from the project folder, and
it serves the deployed site's Local Coach and voice routes unchanged.

## 2. Decisions needed before deploying

**D1. Naming: done.** The owner chose Grove-only naming. The ARC branding of
`af62d0b` is reverted, and the manifest, title, briefing and voice wording are
identical to production `55e1fe4`. Grove mentions ARC only in Settings → Connect ARC.

**D2. Branch to deploy.** Deploy from the exact commit on `arc/claude-handoff`
after it's pushed to GitHub, so the deployed code exists off this laptop.

## 3. Pre-flight (local, no approval needed)

1. `git status` is clean and the deployed commit is pushed: `git push origin arc/claude-handoff` (owner).
2. Offline checks pass on that commit:
   ```bash
   npx tsc --noEmit
   ```
   ```bash
   npm run test:grove:connector-ops
   ```
   Also run `test:arc:hardening`, `test:local-ai`, `test:voice`, `test:briefing`,
   `test:startup` and the ARC suites listed in `CLAUDE.md`.
3. Browser suites pass on that commit:
   - **With a local dev server:** `check-ux-browser`, `check-local-coach-ui`, `check-startup-browser`, and `test:arc:grove-connector` with Playwright (it also checks Settings → Connect ARC).
   - **With the HTTPS preview, in Brave and Opera:** `check-briefing-browser` and `check-voice-browser`.
   - Recipe: `arc/docs/ARC_PHASE2_RELEASE.md` section 3.
4. **Clean build:** run `npm run build` and confirm `dist/server/.dev.vars` contains no QA values (`grep -c localhost:3000 dist/server/.dev.vars` prints 0). `.dev.vars` is never uploaded, but build clean anyway.
5. **Size:** the server bundle was ~645 KB gzipped on 2026-11-04, well within Worker limits.

Status 2026-11-04 after the naming revert: steps 2–5 PASS on the branch head. All 13
offline suites and the build pass. Browser suites pass: UX, Local Coach, startup and
live connector + Settings in Chrome; briefing and voice in Brave and Opera. Step 1
still needs the push.
The data-compatibility checks in section 6 also passed.

## 4. Deploy steps

1. *(approval)* `npx wrangler login` (opens Cloudflare sign-in in your browser; you sign in).
2. Record the rollback target. This step is read-only:
   ```bash
   npx wrangler deployments list --name grove
   ```
   Write the current version id into `arc/docs/ARC_STATUS.md`.
3. Confirm the production secret exists without printing it:
   ```bash
   npx wrangler secret list --name grove
   ```
   It should list `GROVE_AUTH_SECRET`. No new secret is needed.
4. *(approval)* `npm run deploy`. Do not run `db:migrate`.
5. Record the new version id and time in `arc/docs/ARC_STATUS.md` and the README.

## 5. Smoke test (about 10 minutes, on production)

Signed out, read-only:
- [ ] Site loads.
- [ ] `/api/connector/v1/tasks` returns 401.
- [ ] `/api/connector/token` returns 401.
- [ ] `/api/arc/context` returns 404 (retired).

Signed in to your account:
- [ ] The Grove Clock renders and a block edit saves and survives a reload. All five themes switch and persist.
- [ ] Add a quick task, then Undo it.
- [ ] Local Coach Advice connects to the laptop companion. Talk opens.
- [ ] Settings → Connect ARC appears, with delete unticked by default.

ARC end to end *(approval: this creates a real key on your account)*:
1. In Settings → Connect ARC, create a key with read permissions only.
2. Start ARC and connect it to Grove:
   ```bash
   npm run arc:start
   ```
   ```bash
   node arc/node/cli.mjs connect-grove https://grove.studyhaven.workers.dev
   ```
   Paste the key when asked.
3. Ask `node arc/node/cli.mjs "what are my grove tasks?"`. Your real tasks should be listed.
4. Optional: replace the key with write permissions, ask ARC to move a test task, confirm, check it in Grove, then Undo.
5. Disconnect in Settings, or keep the key if you want ARC connected.

If any check fails, stop and roll back (section 6).

## 6. Rollback

- **Worker:** `npx wrangler rollback <version id from step 2> --name grove` *(approval)*.
  It takes effect within seconds. A real rollback hasn't been tested on this account.
- **Data (VERIFIED offline):** the production-era (`55e1fe4`) validator accepts planner
  rows that contain legacy `arc` data and the new `connectors` key with receipts. The
  old client sends unknown keys back unchanged, so nothing is lost or blocked.
  Caveat: the old server doesn't hide `connectors`, so after a rollback the key's hash
  (never the key) would be visible to your own browser. To remove it, delete the key
  in Settings before rolling back.
- **ARC:** with the connector API gone, ARC reports "Grove is unavailable" and keeps
  working otherwise.
- **Companion:** unaffected; it serves the same Local Coach and voice routes to either version.
- **Browser cache:** the service worker caches only the offline page, so a reload
  picks up the rolled-back site. Sign-ins survive because sessions live in D1.

## 7. Known limits that ship with this deploy

- **Rate limit:** the connector limit is best-effort per Worker isolate (120 reads and 30 writes per minute). A strict limit needs the Workers Rate Limiting binding, which is a config change requiring approval.
- **One ARC key per account:** no expiry. Replacing the key revokes the old one.
- **Timezone:** Grove's planner stays in India time (Asia/Kolkata), as today.

## 8. Still not covered by this deploy

Google Calendar sign-in, Windows startup for ARC, a tray icon, "Hey Arc", splitting
`arc/` into its own repository, and physical microphone and speaker checks. Each is a
separate approval.
