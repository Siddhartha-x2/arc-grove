# Grove UX redesign — approval review

Historical UX release: explicitly approved, deployed and verified at Worker version
`50b76a89-29d5-42f1-8e30-8e109029d808`. This document records that historical release.
The current Time-first release preserves its functionality and original clock/themes;
see README.md for the active version, application source and rollback target.
Application source: `1163e200643d957bab4336dd28ea7d6bbf5094df`.
Date: November 1, 2026.

## Baseline and preservation

Inspected the latest `work/grove-cloudflare` checkout before editing. Its clean
starting commit was `b90240d`, a documentation follow-up to production application
source `37e8b9c`. The existing Worker was verified at
`1db71df1-473b-4c82-b399-920251b1596f` before implementation and again after QA.

The target remains Worker `grove`, D1 binding `DB`, database `grove-db`.
No new hosting resources, schema changes, migrations, secret rotation,
dependencies, or external AI integrations were introduced. The redesign remains
unpublished. Separately, the owner explicitly requested an account cleanup:
79 tasks, 54 custom day plans, and 29 routine blocks were removed from the
verified signed-in account, using a revision-checked update. Subjects, academic
events, notes, study history, preferences, and authentication were preserved.
No private planner backup was retained. The empty live clock/task list was
verified after reload; this data cleanup did not publish the redesign.

Before/after SHA-256 checks confirm byte-identical preservation of:

- `app/clock.tsx` — original dial, shine, animations, labels, details, hit testing.
- `app/themes.css` and `lib/theme.ts` — original five palettes and theme behavior.
- `app/api/planner/route.ts` — authentication, origin validation, state validation,
  account separation, persistence, and optimistic revision protection.
- `wrangler.jsonc` — existing production Worker, database and public URL.

## Initial architecture audit

The clock is a Canvas component in `app/clock.tsx`; `app/planner.tsx` owns its
wrapper, date selection, block editor, example-day state, and routine controls.
Task and block mutations update the existing `PlannerState` document, then use
its revision-protected `/api/planner` PUT. Tasks are not copied into a new store.

Authentication is implemented through Better Auth and the existing welcome/auth
routes. The planner GET identifies a genuinely new user's example-day state.
The UI continues using that server signal; example blocks remain frontend-only
until adopted. Accounts and stored planner documents retain their current shape.

The main UX problem was duplication between Today and a separate DailyPilot
dashboard, with related academic features hidden in Study hub. The redesign
reuses those components through a unified shell instead of rebuilding their logic.

## What changed

| Destination | Purpose and improvements |
| --- | --- |
| Home | Original clock beside a compact personalized DailyPilot briefing. Prominent highest-ranked existing task with a brief reason, a chooser for any other open task, one-click Start Focus/Complete/Postpone, available capacity, due/overdue counts, quick task entry, check-in, notes, suggestions and upcoming events. A mobile first-action strip starts focus immediately. |
| Tasks | One task list. Global Add task, quick creation, existing detailed editor, search/date/subject filters, completion and postponement with persisted Undo, and direct focus actions. Summary counts open the corresponding due-date filter. |
| Planner | Weekly recommendations, academic calendar, subjects and goals share one destination. Plan my day opens the actual preview directly. Settings can open planning setup directly. Recommendations remain unsaved until explicitly accepted. |
| Focus | Existing timer and break controls in a dedicated workspace. A visible active-session shortcut follows navigation. Task actions continue an existing timer instead of leaving a disabled dead end. Distraction-free mode remains available. |
| Progress | Existing reports, history, attendance, exam/mark records and wellbeing, with a concise weekly task review and recent task activity. |
| Settings | Account/appearance, existing focus settings, device reminders, availability/preferences shortcut, profile and optional laptop/PWA/startup guidance. |

Desktop uses labeled navigation; mobile uses a persistent six-item bottom bar.
Secondary navigation has a single active location and routes study shortcuts to
the appropriate main destination. Less frequent controls are progressively
revealed, including notes, check-in, day schedule and installation help.

The task chooser changes only a temporary frontend selection; it never rewrites
task priorities or saves a new plan. The chosen task is shared between desktop
and the mobile action strip, which includes the reason and all three actions.
On mobile, the repeated lead row is hidden below the clock. Completing or
postponing still uses the existing task save and Undo paths.

The clock itself and theme tokens are unchanged. Date-specific routine restoration
remains available in Day schedule. Both pointer selection and the keyboard-friendly
schedule still open the existing block editor. The task Subject field and check-in
energy selector now have explicit accessible labels.

## Implementation files

- `app/planner.tsx`: navigation, unified page layout, existing feature routing,
  quick task save, task Undo, and focus transitions. Its existing save lock,
  rollback, revision checks, and timer completion path remain in use.
- `app/daily-pilot.tsx`: compact Home briefing, mobile first action, supporting
  suggestions/events, and weekly task review; all derive from existing data.
- `app/grove-ux.css`: responsive structure and component hierarchy using current
  semantic palette tokens; no replacement palette.
- `app/weekly-planner.tsx`: optional initial preview/setup for direct entry.
- `app/study-hub.tsx`: embedded sections and navigation delegate; existing
  calendar, forms, reports, imports and records reused.
- Account menu/install copy and layout stylesheet import updated in place.
- `scripts/check-ux-browser.mjs`: expanded local-only browser regression suite.
  The v1.1 browser-test command delegates to it.

Undo restores only the last affected task after verifying it still matches the
recorded result, and removes only that action's history entry. It still saves
through the same revision check; it cannot silently overwrite another device.

## Verification results

- TypeScript: `npx tsc --noEmit` — **pass**.
- Targeted lint on every changed TS/TSX/MJS file — **pass**.
- Full `npm run lint` — **20 pre-existing errors**, all in unchanged files under
  `components/ui/*`, `hooks/use-mobile.ts`, and `scripts/check-daily-pilot.mjs`.
  This is not reported as a full lint pass.
- Workflow, DailyPilot and weekly scheduling suites — **pass**: overdue tasks,
  empty/full schedules, conflicts, timezone boundaries, low energy, duplicate
  recommendations, exam priorities, post-exam behavior and compatibility.
- Production build — **pass**.
- Production deployment dry run — **pass**, using the original Worker/D1 binding.
  The command exited with `--dry-run`; no publication occurred.
- Expanded browser suite against the **compiled production Worker over local
  HTTPS** — **pass**, including secure-cookie account sign-in, desktop/mobile
  workflows and no uncaught browser errors.

Browser checks additionally verify switching to a task outside the recommended
shortlist without any revision change, both desktop/mobile Complete and Postpone
actions for that selected task, and Undo restoring its original data.

Browser checks cover quick creation and detailed editing; task completion,
postponement and Undo; search/empty states; an actual concurrent-device 409 and
safe reload; read-only previews and checked-only saves; deadline preservation;
week/month calendar navigation and event creation; clock pointer and schedule
editing; energy-adaptive shortlist; focus start/pause/resume/navigation/zen and
exactly-once session logging; all progress sections; direct planning setup; eight
learning presets; original subject preservation; all five saved themes; PWA
manifest/icons; separate-device persistence; mobile first-action focus; new-user
example adoption and no repeat demonstration after reload.

Layouts were checked at 320, 390, 768, 1024 and 1440 pixels with no horizontal
page overflow. A separate screenshot check verified the original Minimal light
palette. Test accounts were synthetic and removed from local D1. Temporary local
signing files were removed after HTTPS QA; the hosted secret was never changed.

## Screenshots and limitations

The review package contains full desktop/mobile screenshots for Home, Tasks,
Planner, Calendar, Focus, Progress and Settings, plus Home viewport captures and
the original light theme. All screenshots use synthetic Alex Morgan data.

Browser verification used installed Chrome and Android-style mobile emulation;
physical mobile devices, Safari and a native Windows PWA installation were not
tested. Voice text and mobile exclusion were verified with a speech-synthesis
stub; actual OS audio depends on available voices and was not listened to.

Synchronization retains existing open/refresh behavior rather than live push.
The PWA remains online-only. Recommendations use the existing scheduling rules;
no external AI or external-calendar integration was added.

## Production deployment

The user explicitly approved publication after final review. The existing
`grove` Worker was deployed at version `50b76a89-29d5-42f1-8e30-8e109029d808` using application
source `1163e200643d957bab4336dd28ea7d6bbf5094df`. Cloudflare deployment metadata confirms 100%
traffic and a source-commit annotation. No migrations, new resources or secret
rotation were performed. Previous version `1db71df1-473b-4c82-b399-920251b1596f` is available
for rollback; no rollback was necessary.

Live desktop/mobile browser verification passed for login, all six destinations,
Home task selection/actions and Undo, planning recommendations, calendar,
focus sessions, exactly-once logging, five themes, clock repainting and persisted
state across separate sessions. Live API checks passed for secure cookies,
signup/signin/signout, persistence, revision conflicts and origin protection.
All three synthetic production accounts were removed. Pre/post metadata checks
confirm all six pre-existing accounts and planners retained their identifiers,
revisions and sizes; schema and original D1/secret bindings are unchanged.
No private planner contents were read or copied for this preservation check.

Verification logs are retained locally in `work/publish-live-browser-results.log`,
`work/publish-live-api-results.log`, and `work/publish-verification.json`.

## Final release review

The final pre-publication desktop/mobile review completed without production data writes.
Improved mobile touch targets and form text, removed empty single-task and disabled
completed-task controls, added calendar swipe guidance, and confirmed before
resetting elapsed focus time. TypeScript, changed-file lint, production build,
compiled-Worker browser tests and deployment dry run pass. The original clock
repaints correctly as IST advances; clock/theme/API/config hashes are unchanged.
All six navigation destinations, task actions/Undo, focus logging, calendar
scrolling, and cross-session revision protection pass. Full lint retains 20
pre-existing diagnostics. Live Worker/DB/public URL and the existing signing-secret
binding were rechecked. No new resources or migrations. The later approved
production deployment is recorded above.
