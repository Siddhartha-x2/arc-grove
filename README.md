# Grove

A personal study workspace with the original 24-hour Grove clock, private
email/password accounts, unified tasks, an adaptive planner, focus sessions,
and academic progress records.

Grove × DailyPilot Local Coach was approved, deployed and verified on November 2, 2026.
Live address: https://grove.studyhaven.workers.dev
Production Worker version: `3500f8bd-c305-49ed-ab02-583e3299164f` (100% traffic).
Application source commit: `2073489bb3af48e4dbcd6d6b75608c4ad50c3fd5`.
Rollback: previous verified UX version `50b76a89-29d5-42f1-8e30-8e109029d808`.
See [LOCAL_AI.md](LOCAL_AI.md) for release verification and privacy limits,
[WINDOWS_STARTUP.md](WINDOWS_STARTUP.md) for optional sign-in startup (not installed),
and [UX_REVIEW.md](UX_REVIEW.md) for the preserved UX redesign.

## Finding your way around

- **Home:** the original clock, DailyPilot priorities and briefing, quick task
  entry, check-in, notes, study suggestions, and upcoming academic events. The
  first task includes its recommendation reason, an existing-task chooser, and
  one-click Start Focus, Complete and Postpone actions.
- **Tasks:** the existing task list, search and due-date filters, editing,
  completion, postponement, Undo, and one-click focus.
- **Planner:** reviewed weekly recommendations, calendar, subjects, and goals.
- **Focus:** the existing persistent timer, breaks, and distraction-free view.
- **Progress:** reports, weekly task review, study history, attendance, exams,
  marks, and wellbeing.
- **Settings:** account/appearance, focus preferences, reminders, planning setup,
  profile, and optional installation/startup help.

Sign-in, the installed app, and the Windows launcher retain their existing
`/?pilot=1` link, which now opens the unified Home briefing. The desktop sidebar
and mobile bottom navigation expose the same six destinations. On smaller
screens, a next-action strip puts Focus and Plan my day before the clock.

## Appearance and clock

Grove remains the original palette. Midnight, Forest, Lavender, and Minimal are
saved through the existing account planner. `app/themes.css` and `lib/theme.ts`
are unchanged. The canvas in `app/clock.tsx` is unchanged: its colours, shine,
animations, hit testing, details, and time behavior remain intact. The day
schedule provides a keyboard alternative for editing blocks. Frontend example
blocks are saved only when a new user explicitly chooses Use this plan.

## Stack

React, TypeScript, Vinext/Vite, Tailwind CSS/custom styles, shadcn/Base UI,
Lucide, HTML Canvas, Better Auth, Drizzle, Cloudflare Workers and D1.
This redesign adds no dependencies or external AI integration.

## Local development

1. Run `npm ci`.
2. Copy `.env.example` to `.env.local` and set a random `GROVE_AUTH_SECRET` of
   at least 32 characters. Never commit actual secrets.
3. Initialize local tables with `npx wrangler d1 migrations apply DB --local`.
4. Run `npm run dev`.

Local tables and accounts are separate from production. A local initialization
is not a reason to run remote migrations for this update.

## Verification

- `npx tsc --noEmit`
- `npm run lint` (20 existing diagnostics remain in untouched shared components,
  a hook, and the older DailyPilot test; changed files pass targeted lint)
- `node scripts/check-weekly-planner.mjs` (includes earlier workflow/DailyPilot
  checks)
- `npm run build`
- `node scripts/check-ux-browser.mjs`

The browser suite requires Playwright and installed Chrome. Set
`GROVE_PLAYWRIGHT_MODULE` to an existing Playwright module if it is not installed
in the project. It creates and removes synthetic local accounts. The old
`check-v11-browser.mjs` entry point invokes this expanded suite.
`GROVE_TEST_ORIGIN` defaults to `http://localhost:3000`; non-local hosts are
rejected. HTTPS production-bundle QA was also completed; see the review notes.

## Existing production deployment

Use only Worker **grove**, binding **DB**, database **grove-db**, and the existing
address `https://grove.studyhaven.workers.dev`. Keep the hosted signing secret.
No Worker, database, schema migration, secret rotation, or account/data transfer
is needed for this redesign. Future publications require the user’s explicit approval.

After approval, recheck the candidate and live deployment metadata, then build
and deploy using the existing configuration. Windows in this workspace requires
the existing `../esbuild-local-fs.cjs` helper for Wrangler:

```powershell
npm run build
node --require ../esbuild-local-fs.cjs node_modules/wrangler/bin/wrangler.js deploy --config dist/server/wrangler.json
```

The reviewed candidate already passed a deployment dry run against this exact
Worker/D1 configuration. Historical v1.1 release evidence is in `V1_1_REVIEW.md`.

## Planning, voice, and synchronization

Plan my day and Plan next 7 days propose sessions around actual tasks, clock
blocks, academic events, exams, energy, and learning goals. Confirm availability
and preferences in Planning setup. Select recommendations before saving;
overdue deadlines move only with the separate explicit option. Focus sessions
never automatically complete tasks.

DailyPilot voice remains a user-triggered Windows desktop feature and is hidden
on mobile. Browser/OS voices determine audio availability. Optional installation
and Windows startup instructions live in Settings; nothing installs itself.

Changes persist through the existing revision-protected planner API and load
on other devices when opened or refreshed. This is not live push synchronization.
The PWA needs an internet connection; offline mode is not introduced here.
