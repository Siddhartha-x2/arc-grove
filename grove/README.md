# ARC × Grove

ARC is the primary personal AI agent; Grove is its visual productivity and planning
workspace. Qwen3.5 9B remains the local model in LM Studio. OpenJarvis is an
architectural reference, not an installed runtime or the agent’s identity.

The agent was previously called DailyPilot. Internal `dailyPilot` state, existing
API paths, storage keys and file names remain unchanged for compatibility.
“Hey Arc” works in explicitly submitted text or a manually recorded request;
this update adds no wake-word listener or continuous microphone recording.

ARC branding is a local candidate, not yet deployed. The broader agent proof of
concept waits for review. See [the architecture assessment](ARC_ARCHITECTURE.md).

A personal study workspace with the original Grove clock, private
email/password accounts, unified tasks, an adaptive planner, focus sessions,
and academic progress records.

The prior Grove Voice Assistant release was approved, deployed and verified on
November 3, 2026. That production release predates this ARC branding candidate.
Live address: https://grove.studyhaven.workers.dev
Production Worker version: `88d5b79d-41c1-4deb-8583-2d9f47c5f88b` (100% traffic).
Application source commit: `55e1fe48ca6b64b8c975455655e917913e076bfa`.
Rollback: previous verified startup-assistant version `aca0269d-9320-47c6-932e-f874f46b6cc9`.
See [LOCAL_AI.md](LOCAL_AI.md) for release verification and privacy limits,
[WINDOWS_STARTUP.md](WINDOWS_STARTUP.md) for the enabled controlled sign-in trial,
and [UX_REVIEW.md](UX_REVIEW.md) for the earlier UX redesign history.

The Voice Assistant v1.0 is **published**; physical microphone/speaker acceptance is pending. See
[VOICE_ASSISTANT.md](VOICE_ASSISTANT.md) for use, CPU speech setup, privacy,
verification scope, browser results and remaining hardware checks.
See [VOICE_RELEASE.md](VOICE_RELEASE.md) for production verification and the diagnosed startup issue.

## Startup assistant — controlled Windows trial enabled

The approved phase is deployed and verified. This laptop now has one explicitly
approved per-user startup shortcut with AutoConnect and StartModel. The owner
confirmed real shutdown/sign-in startup, Qwen connection and manual Listen/Replay.
An automatic-briefing correction is verified locally but not deployed; see
[VOICE_RELEASE.md](VOICE_RELEASE.md). No Windows service or admin task was installed.
It preserves Time-first and the original clock/themes. The release adds a
user-only startup controller, single-instance companion supervision, optional
short-lived automatic pairing, compact saved-data briefing, optional daily voice,
and a public-only offline reconnect screen. No schema or cloud resource changes.
Recommendations use urgency across all learning categories; the default November
exam setting now requires an actual upcoming recorded exam. Explicit Home exam
overrides take effect immediately. Existing stored preferences/data remain compatible.

See [WINDOWS_STARTUP.md](WINDOWS_STARTUP.md) for reviewed Prepare/Enable/Diagnose/
Open/Stop/Disable/Uninstall commands, consent boundaries, and limitations. Startup
requires separate explicit approval from publishing the website. Run
`npm run test:startup`, `npm run test:startup:windows`, and
`npm run test:startup:browser` with the documented local prerequisites.

## Finding your way around

- **Home:** the original clock, ARC priorities and briefing, quick task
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
and mobile bottom navigation expose the same six destinations. The Time-first
Home presents the framed clock beside a compact actionable priority column on
desktop. On mobile the clock comes first, with task actions below it and Plan
my day near the greeting.

## Appearance and clock

Grove remains the original palette. Midnight, Forest, Lavender, and Minimal are
saved through the existing account planner. `app/themes.css` and `lib/theme.ts`
are unchanged. The canvas in `app/clock.tsx` is unchanged: its colours, shine,
animations, hit testing, details, and time behavior remain intact. The day
schedule provides a keyboard alternative for editing blocks. Frontend example
blocks are saved only when a new user explicitly chooses Use this plan.
The supplied Time-first HTML guided typography, spacing, framing and navigation;
its demo data, timer and local storage logic are not used. All styling uses the
existing theme variables, with reduced-motion support and mobile tap targets.
The existing optional ARC opens from the toolbar or its Home card.

## Stack

React, TypeScript, Vinext/Vite, Tailwind CSS/custom styles, shadcn/Base UI,
Lucide, HTML Canvas, Better Auth, Drizzle, Cloudflare Workers and D1.
This redesign adds no dependencies and preserves the optional local AI integration.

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
  a hook, and the older ARC test; changed files pass targeted lint)
- `node scripts/check-weekly-planner.mjs` (includes earlier workflow/ARC
  checks)
- `npm run build`
- `node scripts/check-ux-browser.mjs`
- `npm run test:local-ai` (18 contract/security checks plus planner regression checks)
- `npm run test:local-ai:ui` (requires the local Qwen model on port 1235)

The browser suite requires Playwright and installed Chrome. Set
`GROVE_PLAYWRIGHT_MODULE` to an existing Playwright module if it is not installed
in the project. It creates and removes synthetic local accounts. The old
`check-v11-browser.mjs` entry point invokes this expanded suite.
`GROVE_TEST_ORIGIN` defaults to `http://localhost:3000`; non-local hosts are
rejected. HTTPS production-bundle QA was also completed; see the review notes.

The Time-first release passed these checks and separate live desktop/mobile
workflows, including real Qwen advice, unavailable-model fallback, consent-only
saves and cross-session persistence. There were no uncaught browser errors.
All six existing accounts and planners retained their original timestamp,
revision and size metadata; schema and secret bindings remained unchanged.
All four disposable production test accounts were removed. No private planner
contents were copied. Mobile testing used Chrome device emulation, not physical
phones. Ignored `work/time-first-*` artifacts contain screenshots and verification
results; browser test scripts remain restricted to local origins.

## Existing production deployment

Use only Worker **grove**, binding **DB**, database **grove-db**, and the existing
address `https://grove.studyhaven.workers.dev`. Keep the hosted signing secret.
No Worker, database, schema migration, secret rotation, or account/data transfer
is needed for this redesign. Future publications require the user’s explicit approval.

After approval, recheck the candidate and live deployment metadata, then build
and deploy using the existing configuration. Windows in this workspace requires
the existing `../../esbuild-local-fs.cjs` helper for Wrangler:

```powershell
npm run build
node --require ../../esbuild-local-fs.cjs node_modules/wrangler/bin/wrangler.js deploy --config dist/server/wrangler.json
```

The reviewed candidate already passed a deployment dry run against this exact
Worker/D1 configuration. Historical v1.1 release evidence is in `V1_1_REVIEW.md`.

## Planning, voice, and synchronization

Plan my day and Plan next 7 days propose sessions around actual tasks, clock
blocks, academic events, exams, energy, and learning goals. Confirm availability
and preferences in Planning setup. Select recommendations before saving;
overdue deadlines move only with the separate explicit option. Focus sessions
never automatically complete tasks.

ARC voice remains a user-triggered Windows desktop feature and is hidden
on mobile. Browser/OS voices determine audio availability. Optional installation
and Windows startup instructions live in Settings; nothing installs itself.

Changes persist through the existing revision-protected planner API and load
on other devices when opened or refreshed. This is not live push synchronization.
The planner needs internet for account loading and saves. The startup candidate
adds a public reconnect page, not offline editing or a private offline replica.
