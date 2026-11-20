# ARC × Grove decoupling (2026-11-08)

**Goal:** ARC is the independent personal assistant, Grove is the independent productivity workspace, and the
connector API is the only bridge between them. Grove should not open by itself at sign-in.

Branch `arc/claude-handoff`. Everything below is **local**: nothing is deployed and production is untouched. The
live Windows startup is unchanged too (section 5 needs your approval).

## 1. Dependency map (verified on this laptop and in code)

**At Windows sign-in** (Startup folder):

| Entry | What it runs | What it does |
| --- | --- | --- |
| `ARC Assistant.lnk` | `pythonw -m arc_agent.assistant` in `arc/python/` | Python ARC: the tray, a hotkey, voice and the service on 43191. You installed it on 2026-11-05. |
| `Grove Intelligent Startup.lnk` | `scripts/windows-startup.ps1 -Action Run` → `node scripts/grove-startup.mjs` | 1. Starts the old **companion** on 127.0.0.1:43177. 2. **Opens Grove in the browser**, with a pairing hand-off. 3. **Starts LM Studio's server and loads Qwen** (`startModel: true`). |

**Other entries:** a "StudyTracker" scheduled task belongs to a different project (`C:\DATA\Sekhar\study-tracker`)
and was left alone. The rest are third-party (OneDrive, Opera, Riot, Lenovo and so on).

**Hidden dependency:** Python ARC never loaded the model itself. It relied on Grove's startup to get Qwen ready,
so removing Grove's startup alone would have left ARC reporting "model offline" after every sign-in. Fixed: ARC now
has its own opt-in warm-up (section 4).

```text
Windows sign-in
 ├─ ARC Assistant.lnk ─► Python ARC (tray, voice, 43191) ──connector API, scoped key──► Grove /api/connector/v1
 └─ Grove Intelligent Startup.lnk ─► companion 43177 ─► serves the DEPLOYED Grove's Local Coach and voice
                                   ├► opens Grove in the browser           (to be retired)
                                   └► lms server start + load Qwen          (ARC now does this itself)
Deployed Grove (production, older build) ─► talks to the companion on 43177 (Local Coach, voice, briefing voice)
Local Grove (this branch)                 ─► no companion, voice or Local Coach; only Settings → Connect ARC
```

## 2. Obsolete Grove AI components found

| Component | Status before | Now |
| --- | --- | --- |
| Local Coach dialog (`app/local-coach.tsx`, `.css`) in the top bar | Talked to the companion; Advice, Talk and pairing | **Removed** |
| Grove voice assistant (`app/voice-assistant.tsx`, `.css`, `public/voice-capture.js`, `lib/voice-audio.ts`, `lib/voice-commands.ts`) | Push-to-talk through the companion; voice changes to the planner | **Removed** |
| Briefing read-aloud (`app/briefing-voice.tsx`: the **Listen** button and voice preferences) | Spoke the Home briefing through the companion | **Removed** |
| "Talk to Grove" on Home, and the "Local Coach" introduction card | Opened the coach | **Removed** |
| Startup pairing hand-off (`startupScript` in `app/layout.tsx`) | Took the companion's `#grove-startup` link into the page | **Removed from the page** |
| Browser-to-companion token (`lib/local-connection.ts`) | Pairing token for the page | **Removed** |
| Install Grove → Windows startup instructions (`-AutoConnect -StartModel`) | Told you to enable the auto-open launcher | **Replaced** with "Grove opens when you open it… ARC reaches Grove through Settings → Connect ARC" |
| DailyPilot | Not AI: the Home briefing card, task history, check-ins and exam mode | **Kept** (it's Grove's own productivity data) |

## 3. Removed, and deliberately kept

**Removed (files):**
- `app/local-coach.tsx`, `app/local-coach.css`
- `app/voice-assistant.tsx`, `app/voice-assistant.css`
- `app/briefing-voice.tsx`
- `lib/voice-audio.ts`, `lib/local-connection.ts`, `lib/voice-commands.ts`
- `public/voice-capture.js`
- Browser suites for the removed UI: `scripts/check-local-coach-ui.mjs`, `check-voice-browser.mjs`,
  `check-briefing-browser.mjs` and `check-startup-browser.mjs`, plus their npm scripts.

**Edited:**
- `app/planner.tsx`: no coach state, voice handler, coach dialog, "Talk to Grove" or coach card.
- `app/daily-pilot.tsx`: no Listen button.
- `app/install-grove.tsx`: no startup instructions.
- `app/layout.tsx`: no hand-off script or removed stylesheets.
- `app/time-first.css` and `app/grove-ux.css`: orphaned styles removed.
- `scripts/check-voice.mjs`: kept the companion speech tests and dropped the voice-command tests.
- `scripts/check-workflows.mjs`: no longer compiles the removed libraries.
- `scripts/check-ux-browser.mjs`: checks the Home briefing renders and that no coach or voice controls remain.

**Kept on purpose:**
- **Ordinary Grove:**
  - the original Grove Clock and Time-first UX
  - tasks, planner, schedule, focus and progress
  - the five themes
  - authentication, the Worker and D1
  - the offline page, the Home briefing (`lib/briefing.ts`, deterministic) and DailyPilot data
  - the internal names `dailyPilot`, `state.arc` and the planner fields, which are unchanged
- **The connector API:**
  - `/api/connector/v1` and its scoped keys
  - typed actions, revision checks, receipts, Undo and revocation
  - **Settings → Connect ARC**
  - legacy `state.arc` validation (`lib/arc-contract.ts`, `lib/arc-state.ts`)
- **Until the companion retires** (it runs from this folder and serves the deployed site):
  - `scripts/local-ai-companion.mjs`, `grove-startup.mjs`, `windows-startup.ps1`, `local-speech.mjs` and
    `windows-speech.mjs`
  - the libraries they or their tests use: `lib/local-ai-contract.ts`, `lib/local-ai.ts` and `lib/startup.ts`
  - their tests: `test:local-ai`, `test:voice`, `test:briefing` and `test:startup`
  - the `#grove-startup` scrub in `public/offline.html`
- **ARC:** Python voice, the Node rollback (`arc/`) and Qwen through LM Studio.

**Note for the next Grove deploy:** deploying this branch removes Local Coach, the voice assistant and the Listen
button from production. That's intended, but it's a user-visible change. Deploying always needs your approval.

## 4. ARC's own model warm-up (new, off)

`arc_agent/model_warmup.py`, used by the tray assistant when `start_model` is on in `%USERPROFILE%\ARC\assistant.json`:
1. Waits 15 seconds after sign-in.
2. If LM Studio's server is off, it starts it with `lms server start --port 1235 --bind 127.0.0.1`.
3. If no model is loaded, it runs `lms load qwen/qwen3.5-9b --context-length 16384`.

It makes one attempt per sign-in, runs no shell, and never downloads or unloads a model. Turn it on or off with:
```bash
python -m arc_agent.cli model-autostart on
```
```bash
python -m arc_agent.cli model-autostart off
```

## 5. Windows startup change: APPLIED 2026-11-08 (owner approved)

Done: `model-autostart on` (lms.exe found), and `windows-startup.ps1 -Action Disable` removed only
`Grove Intelligent Startup.lnk`. The Startup folder now holds `ARC Assistant.lnk` (plus OneNote's own entry). Grove's
startup settings are kept, so `-Action Enable` restores it. The companion, ARC and LM Studio running now were left
alone, and the companion simply won't start at the next sign-in.

What was proposed:

1. Turn on ARC's model warm-up: `python -m arc_agent.cli model-autostart on`, from `arc/python/`.
2. Remove only Grove's startup shortcut: `.\scripts\windows-startup.ps1 -Action Disable`. This keeps its settings, so it
   can be restored.
3. Keep `ARC Assistant.lnk` (already installed).

**After the next sign-in:**
- Grove no longer opens by itself, and it still works when you open it.
- ARC starts from its own shortcut and loads Qwen.
- The companion no longer runs, so the **deployed** Grove's Local Coach and voice say the laptop companion is
  unavailable. Everything else in production Grove keeps working.
- Rehearsed in a sandbox: Disable removes only the shortcut, and Enable restores it. Your real shortcut was not touched.

**Optional later step:** `.\scripts\windows-startup.ps1 -Action Stop` ends the companion that's running now. Not
needed, since it stops at the next sign-in anyway.

## 6. Rollback

- **Startup:** `.\scripts\windows-startup.ps1 -Action Enable` (from the project folder) restores Grove's startup, with
  its old settings kept, and `python -m arc_agent.cli model-autostart off` turns off ARC's warm-up. Removing
  `ARC Assistant.lnk` is `python -m arc_agent.cutover startup remove --yes`.
- **Code:** `git revert` the decoupling commit. The removed files come back exactly, and nothing in data or the
  database changed.
- **Grove data:** untouched. No migrations, no renamed fields, and legacy `state.arc` stays valid.

## 7. Test results (local, 2026-11-08)

| Check | Result |
| --- | --- |
| `npx tsc --noEmit`, `npm run build` | PASS |
| Offline suites: `test:grove:connector-ops`, `test:arc:hardening`, `test:local-ai`, `test:voice`, `test:briefing`, `test:startup`, `test:arc:standalone`, `test:arc:connectors` | PASS (also all PASS before the change) |
| `check-ux-browser` against the local production build (`wrangler dev --local`) | PASS: Clock pointer and keyboard editing, tasks with Undo, revision conflict 409 with rollback, focus, five themes, mobile, no browser errors; Home briefing renders; no Local Coach, voice or companion controls |
| `test:arc:grove-connector` (Node ARC ↔ local Grove) | PASS: scoped keys, delete permission, Undo, 429 limit, revocation, Connect ARC settings, Grove saves with ARC stopped |
| Python live connector (`tests.test_live_grove`) | PASS (2 tests; the real-Qwen variant skipped) |
| Python ARC suite | PASS, 244 tests (20 skipped need a real device or model); 5 new warm-up tests |
| Live ARC with Grove stopped | Model ready; exact answers work; Grove reported as "unavailable"; no crash |
| Startup rehearsal (sandbox) | PASS; the real startup shortcut was unchanged |

**Not run:**
- `test:startup:windows`: its sandbox would contact your live companion on 43177.
- `check-local-ai-browser`: by design it uses the production site and the live companion.

During testing, a too-broad stop matched only my own test shells. Your companion, ARC and LM Studio kept the same
process IDs throughout.

## 8. Needs your approval

1. ~~The Windows startup change~~: approved and applied 2026-11-08.
2. Deploying Grove (removes Local Coach and voice from production, and adds the connector API); see
   `GROVE_DEPLOY_PLAN.md`.
3. After that, retiring the companion code (`scripts/local-ai-companion.mjs`, `grove-startup.mjs`,
   `windows-startup.ps1`) and the libraries and tests kept only for it.
4. Pushing the branch: `git push origin arc/claude-handoff`.
