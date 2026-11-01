# Grove

An independent study planner with a 24-hour clock, task lists, focus sessions,
calendar, study hub, and private email/password accounts.

Appearance is available from the account avatar. Grove remains the default;
Midnight, Forest, Lavender, and Minimal are saved with the account's planner.
`app/themes.css` owns theme and clock colors. Existing style declarations keep
their original Grove colors as fallbacks, while alternate themes use shared
semantic tokens. The canvas resolves those same tokens when the theme changes.
The 24-hour clock labels AM/PM, shows block details on hover/tap, and marks the
current IST time. One-time example blocks stay frontend-only until adopted.

## Stack

React, TypeScript, Vinext/Vite, Tailwind CSS and custom styles, shadcn/Base UI,
Lucide icons, HTML Canvas, Better Auth, Drizzle, and Cloudflare D1.

## Local development

1. Run `npm ci`.
2. Copy `.env.example` to `.env.local` and give `GROVE_AUTH_SECRET` a random value
   of at least 32 characters. Never commit actual secrets.
3. Run `npx wrangler d1 migrations apply DB --local`.
4. Run `npm run dev`.

## Cloudflare deployment

This checkout is configured for `https://grove.studyhaven.workers.dev`
and its `grove-db` database. The setup below is for a different Cloudflare account;
normal updates to this deployment only need a build and deployment. No paid plan
was enabled. Usage remains subject to Cloudflare's free-plan limits.

1. Sign in with `npx wrangler login`.
2. Create a D1 database with `npx wrangler d1 create grove-db`. Put the returned
   database ID in `wrangler.jsonc` under the `DB` binding.
3. Set `GROVE_PUBLIC_URL` in `wrangler.jsonc` to your exact HTTPS Worker address,
   such as `https://grove.YOUR-SUBDOMAIN.workers.dev`.
4. Apply migrations with `npm run db:migrate`.
5. Set a fresh production secret with `npx wrangler secret put GROVE_AUTH_SECRET`.
6. Run `npm run build`, then `npm run deploy`.

The app uses its own Grove sessions. It does not trust forwarded identity headers
or expose the old account-linking endpoint. Existing planner links can be retained
when account records and complete planner data are migrated together.

## Data transfer

Do not publish a migration over an incomplete export. Preserve existing user IDs,
password hashes, planner links, planner contents, and revisions when importing
existing accounts. Session cookies do not transfer between hostnames; sign in
again on the new address. The existing hosted database has not been modified.

## Checks

`npm run build`, `npx tsc --noEmit`, and `node scripts/check-workflows.mjs`.

## DailyPilot

Open DailyPilot in the sidebar, or use `/?pilot=1` while signed in. The dashboard
uses existing Grove tasks, academic events, syllabus topics, goals and sessions.
Add coding practice and AI/ML roadmap milestones as tasks or Study hub goals;
external accounts are not connected yet. Recommendations explain their rules
and do not silently change the clock or create tasks. Review a suggestion before
saving it through the existing task editor.

Exam mode boosts relevant work for exams within 14 days. A low-energy check-in
limits the shortlist to two priorities. Completion, reopening and postponement
are recorded across Grove task controls; missed work is shown as overdue until
completed or rescheduled. A rolling seven-day review uses actual completion
dates and focus-session logs. Historical action logs begin with this upgrade.

DailyPilot adds an optional `dailyPilot` field to the existing planner JSON in
D1. No database migration, new binding, Worker, or account system is required.
Existing revision conflict checks still protect concurrent saves. Saved changes
load on other devices when Grove is opened or refreshed; this is not live push
synchronization. Unsaved check-in drafts remain in the current tab only.

On Windows desktops with speech synthesis support, Listen to briefing reads the
current summary on demand. It never starts automatically and is hidden on mobile.
Speech availability and audio output depend on the installed browser/OS voices.

Optional Windows startup: `scripts/open-dailypilot.cmd` opens the existing Grove
address. To launch it at sign-in, place a shortcut to that file in the Windows
Startup folder (`Win+R`, `shell:startup`). Nothing installs itself; you can remove
the shortcut at any time. If your Grove session has expired, sign in first and
choose DailyPilot from the sidebar. The launcher does not store credentials or
read briefings aloud automatically.

Google Calendar, LeetCode, and external AI models are future integrations.
Run `node scripts/check-daily-pilot.mjs` for compatibility and recommendation tests
along with the existing workflow regression suite.

## v1.1 — briefing and adaptive weekly planning

This upgrade was approved, deployed and verified on November 1, 2026.
Application source: `37e8b9c`. Worker version:
`1db71df1-473b-4c82-b399-920251b1596f`. See `V1_1_REVIEW.md` for release evidence.
The existing `grove` Worker and `DB` binding remain the deployment targets.
No schema migrations are needed for v1.1; do not run migrations for this upgrade.

After signing in, Grove opens DailyPilot directly. The installed app and Windows
launcher also open `/?pilot=1`. A morning/afternoon/evening briefing shows your
deadlines, available focus capacity, priorities and first recommended action.
Voice remains a Windows desktop button; it never plays automatically.

Use **Planning setup** to confirm a study window for each weekday, session/break
lengths and daily capacity. Optional starting goals cover Java, COA, DSGT, DBMS,
DSA/competitive programming, Python/AI–ML, projects and internships. Edit, remove
or add goals before saving. College subjects are created in Study hub only when
you save setup; existing subjects and their progress remain intact. Edit academic
events and deadlines through the existing Calendar.

**Plan my day** and **Plan next 7 days** generate temporary recommendations. Review
each day's expandable list, select the sessions you want, then save. Accepted
sessions become ordinary clock blocks; learning-goal sessions also create ordinary
Grove tasks. Nothing is marked complete. Existing deadlines stay unchanged unless
you explicitly select the option to move overdue due dates. Preview generation
does not write to D1. Changed plans or expired start times require a fresh preview.

November prioritizes exam preparation by default. Choose balanced/always-exam
priority or a post-exam start date in setup. Priority is evaluated for each date,
including weeks crossing into November or beyond the post-exam date. Low-energy
check-ins shorten that day's sessions to 15 minutes and cap it at 45 minutes or
your lower chosen limit. Other days retain their own/default energy settings.

Grove offers an install manifest, icons and browser install instructions, following
[Microsoft Edge's PWA guidance](https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps-chromium/get-started).
Use Chrome/Edge's install menu if offered. Startup is manually opt-in; see
“Keep Grove on your laptop” in DailyPilot. No service worker caches authenticated
pages or planner responses, and this version requires an internet connection.

Planning uses IST and one focus session per existing open task per preview horizon.
Learning-goal frequency considers recent recorded sessions and planned sessions.
It is a greedy planner, not an estimate that a whole task can be finished in one
session. Existing clock blocks and timed events are busy; untimed classes/exams/
events conservatively occupy the day. Task deadlines are dates, not timed deadline
constraints. Accepted plans adapt only when you generate and approve another
preview. Account changes load on refresh/open, not through real-time push.

Checks: `node scripts/check-weekly-planner.mjs`, `npx tsc --noEmit`, changed-file
Oxlint, and `npm run build`. Full-repository Oxlint has 20 pre-existing findings in
unchanged UI/hooks and the original DailyPilot test; see `V1_1_REVIEW.md`.

For reproducible browser checks, start `npm run dev` at localhost:3000. Provide an
existing Playwright installation (`playwright` module or a file URL via
`GROVE_PLAYWRIGHT_MODULE`) and installed Chrome, then run
`node scripts/check-v11-browser.mjs`. This local-only script creates disposable
accounts, checks desktop/mobile and sign-in/planner behavior, and removes its own
fixtures with local Wrangler. Screenshots/results are in ignored `work/`. It does
not target or alter production.
