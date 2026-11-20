# Startup assistant release verification

Approved, published and verified on November 2, 2026. Worker `aca0269d-9320-47c6-932e-f874f46b6cc9`
receives 100% of traffic; application source `cf5a4650340b408dddcb9ff67c8d6875a5a7bf6c`.
**The owner separately approved and enabled the single per-user startup shortcut
with AutoConnect and StartModel. The real Windows sign-in/speaker trial is pending.**

The pre-deployment baseline was Worker `grove`, version `4ed7f508-73e7-44fe-a2c1-d5cd5e2acb1c`
at 100%, application source `910e849d93ee8ffadb0ea4ae9931396a4434d6fe`.
The original live clock, five themes, navigation, tasks/planner/focus and real Qwen
Coach were verified before editing. Baseline test accounts were removed.

## What changed

- User-only Windows controller: Prepare, Enable, Run, Open, Diagnose, Stop,
  Disable, Uninstall; private settings and single-instance supervision.
- Existing companion remains loopback-only, with a launcher-only control capability.
  Optional five-minute startup handoff survives sign-in, scrubs its URL fragment,
  and polls model readiness without sending context or running inference.
- Home keeps Time-first, the original Canvas clock (now titled **Clock**), existing
  priorities/actions, and adds compact deadline, energy and goal context.
- Optional Windows voice: daily startup attempt, Listen/Replay, Stop, Mute,
  truthful errors and device/account-scoped deduplication.
- Deadline urgency applies across learning categories. Goal alignment and recent
  study inform ranking. November defaults require a recorded upcoming exam;
  explicit Home overrides work immediately. No stored task changes are automatic.
- Public-only reconnect cache; open-page offline saves roll back honestly. A
  Cloudflare `.html` redirect issue discovered during final QA was fixed.

## Verification

| Check | Result |
| --- | --- |
| TypeScript, changed-file lint, production build | Pass |
| Full-repository lint | Same 20 pre-existing errors in untouched files |
| Planner/workflow regressions and 18 Local AI security contracts | Pass |
| Windows PowerShell 5.1 lifecycle | Pass in isolated workspace folders |
| Duplicate supervisor/companion prevention, test-child crash recovery | Pass |
| Stop without restart, Disable/Uninstall with Node absent from PATH | Pass |
| Built app over HTTPS: desktop/mobile navigation, task actions, Undo, Focus, calendar, persistence, clock editing and five themes | Pass |
| Startup handoff across sign-in, delayed model readiness, companion failure/reconnection, zero automatic inference/writes | Pass |
| Voice simulations: startup once, refresh, blocked speech, Replay/Stop/Mute, manual re-enable deduplication | Pass |
| Native Chrome speech | Start and completion events observed; no playback error; physical audibility not recorded |
| Real Qwen3.5 9B at 127.0.0.1:1235; consent-only actions and unavailable-model fallback | Pass |
| Public production assets: cold offline navigation, reconnect, fragment scrubbing, public-only cache, API still unauthorized | Pass |

Chrome refuses service-worker registration under the local self-signed HTTPS
certificate. Authenticated tests remained HTTPS; the unchanged HTTPS auth policy
was preserved. The public cache was tested on trusted localhost HTTP with the
actual built assets. No security-disabling browser flags were used.

Original `app/clock.tsx`, `app/themes.css`, `lib/theme.ts`, planner API and Cloudflare
configuration pass their preservation hashes. No migrations, dependencies, new
Worker/database, authentication secret changes, or existing-production-planner
writes were introduced. Six existing accounts/planner identities remain. During candidate preparation, a live planner revision advanced 495 → 497; those
concurrent records were left intact. This deployment used a fresh snapshot: all
six existing account/planner metadata records matched afterward; no schema or
secret-binding changes and no remaining test accounts.

## Production verification

Live auth/secure cookies, desktop/mobile navigation, dynamic clock/editing, all
five themes, task actions/Undo, planner/calendar, focus and cross-session data
passed. Real Qwen advice, explicit saves, unavailable-model fallback, startup
handoff/readiness/crash reconnect, personalized briefing and voice-control fixtures
passed. The live public-only offline cache, fragment scrubbing and online recovery
also passed under the production HTTPS certificate. No uncaught browser errors
were found in the tested flows. Five disposable production accounts were removed.
Rollback to the verified Time-first version remains available; no rollback was needed.
Ignored `work/startup-publish-*` artifacts record this release and its audit.

## Review artifacts

Actual candidate screenshots use disposable local QA data:

- [Desktop Home](work/startup-review/desktop-home-viewport.png)
- [Mobile Home](work/startup-review/mobile-home-viewport.png)
- [Full mobile page](work/startup-review/mobile-home.png)
- [Offline reconnect](work/startup-review/offline.png)

Ignored `work/startup-*` artifacts hold test logs, native voice evidence and the
metadata-only production audit. All QA accounts were cleaned up.

## Setup and limits

See [WINDOWS_STARTUP.md](WINDOWS_STARTUP.md) for reviewed commands and removal.
The trigger is Windows sign-in, not every lid-open/resume/unlock. A real logon or
reboot trial remains to be performed by the owner. Cold-starting the owner's LM runtime/model
was tested with controlled fixtures, not by closing the already-running model.
Browser permission/audio policy may require Connect or Replay once. Pairings
remain memory-only; Open creates a fresh handoff after refresh/crash. Startup
retries do not repeat model-load commands or open more browser windows.

Cloud login/saves need internet; only the public reconnect page is cached. Mobile
testing used Chrome device emulation. No Windows credential store or offline
private planner replica was added.

Recommended next step: perform the controlled real Windows sign-in trial in the
owner's default Brave browser/profile and laptop speakers. Real-configuration
companion start, duplicate prevention, controlled crash recovery and Stop have
passed; the companion was stopped afterward, with the startup shortcut enabled.
