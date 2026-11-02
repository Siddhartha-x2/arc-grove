# Startup failure diagnosed — correction awaiting approval

Windows launched the shortcut at 23:01:55 on November 2, but exited with
**Run Prepare or Enable first.** Read-only handle inspection confirmed that the
settings were created under Codex's redirected AppData cache, invisible to normal
startup PowerShell. The shortcut and script paths are valid and not disabled.
A second issue affects cold model loading: this LM Studio backend rejects the
helper's `--no-engine-config-file` flag. Manual loading without it succeeded.

No startup settings, registration or helper code have been changed in this diagnosis.
The proposed correction is to copy the existing settings unchanged into real Windows
AppData from an unpackaged process, keep private ACLs, and remove only the unsupported
model-load flag after approval. Retain the same single shortcut; do not re-enable or
reinstall it blindly. Until corrected, use `npm run ai:companion` manually for voice.
The real sign-in trial must follow the approved repair; it has not succeeded yet.

Website: Worker `88d5b79d-41c1-4deb-8583-2d9f47c5f88b`, application source `55e1fe4`.
The following sections retain the original activation/trial record.

---

# Grove startup assistant — controlled trial enabled

The website remains published at Worker `aca0269d-9320-47c6-932e-f874f46b6cc9`,
application source `cf5a4650340b408dddcb9ff67c8d6875a5a7bf6c`.
The owner separately approved and enabled **one per-user Startup shortcut with
AutoConnect and StartModel** on November 2, 2026. Private settings, shortcut target,
loopback listener, duplicate prevention, a controlled companion crash/recovery and
intentional Stop were verified using the real user configuration. The preflight
opened no browser, accessed no tasks, and left the companion stopped. Qwen remained
one loaded instance on 127.0.0.1:1235. No Windows service or admin task was installed.
**The actual sign-out/sign-in and laptop-speaker trial are still pending.**

## Run the real trial now

1. Your default HTTPS browser is **Brave**. In that same Brave profile, open
   https://grove.studyhaven.workers.dev and sign in to your existing Grove account.
   For voice, open Settings → Keep Grove on your laptop → Voice on this device;
   enable voice and the once-per-day startup attempt. Select laptop speakers and
   unmute them. Manual Listen/Replay also counts as that day's automatic attempt.
2. Save work and close old Grove tabs. Sign out of Windows, then sign in again
   when ready. This setup does not sign out or restart Windows for you.
3. Expect one automatically opened Grove Home and one companion on 127.0.0.1:43177.
   Allow Grove's loopback/local-network request in Brave if prompted. Confirm your
   actual account's tasks/priorities; no new account or repeated goal setup is needed.
4. Allow up to three minutes for the readiness check. Confirm Local Coach is ready
   and LM Studio shows one Qwen instance at port 1235. If needed, use Check connection.
   Expired/lost handoffs can be refreshed with Action Open. Cold LM runtime startup
   is not proven yet; report Diagnose output if it cannot start.
5. Listen for the briefing, or press Listen/Replay. Browser audio policy and the
   once-per-day guard can prevent another automatic playback; that is not a silent
   success. Check the laptop speakers yourself; no physical audio recording was made.
6. Use Diagnose for listener/state checks. To test a deliberate restart, close the
   old Grove tab, use Stop then Run. Calling Run while already running must not
   add another companion. Open gives a new pairing handoff after a service restart.
   Do not indiscriminately terminate other Node/model processes.

From this project folder, the commands below use only your managed companion:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Diagnose
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Stop
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Run
```

**If a critical check fails:** Disable removes the sign-in shortcut; Stop ends the
current managed companion. Neither affects Grove data or stops LM Studio.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Disable
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Stop
```

Without any script, Win+R → `shell:startup` → delete **Grove Intelligent Startup**
also disables future launches. Action Uninstall removes this launcher's settings
as well, without deleting cloud data, repository files, or model installations.

## Before setup

- Keep this Grove project at its current location, with Node 24 or newer installed.
- LM Studio uses **127.0.0.1:1235**. Keep network serving and CORS off.
- Qwen3.5 9B is already installed as `qwen/qwen3.5-9b` on this laptop.
- Open Grove online once and sign in. Home uses your existing saved tasks/goals.
- Disable other Grove/PWA startup shortcuts or older scheduled tasks before using
  this launcher, so Windows does not open Grove twice. The launcher does not delete
  entries belonging to other startup methods.

## Approved sign-in configuration

The approved configuration was enabled with this command; do not repeat it just to test sign-in:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Enable -AutoConnect -StartModel
```

At the next sign-in, one user Startup shortcut runs the hidden PowerShell
supervisor and one Node companion on **127.0.0.1:43177**, then opens Grove Home
in your default browser. It checks LM Studio on **127.0.0.1:1235**. With StartModel
approved, it attempts the existing CLI's server start and Qwen load only when
needed; it does not install another daemon, change LAN/CORS settings, or load a
second LLM alongside one already loaded. Grove uses the saved account session or
asks you to sign in. Browser loopback permission may need one explicit grant.
No AI inference or saved-task changes happen merely from starting the laptop.
Voice remains governed by your separate device preference and browser policy.

The owner initiates sign-out/sign-in when ready. The separate approved activation
installed the shortcut; neither deployment nor activation signed out or restarted Windows.
Check that one Grove window appears, one companion listens on loopback, the Qwen
instance count stays one, Home loads the saved briefing, and a deliberately chosen
Focus/task change persists. Then verify Stop and Disable; Uninstall is available
without deleting Grove data or LM Studio. Cold LM runtime startup still needs this
real trial; normal Grove works if the CLI/runtime is unavailable.

## Manual trial, without automatic startup

After approval, open a normal PowerShell terminal in this project and run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Prepare -AutoConnect
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Run
```

`Prepare` writes private per-user settings only. `Run` opens the existing Grove Home
and supervises the localhost companion for the current session. Leave that terminal
open during a manual trial; use Stop from another terminal to end it.
ExecutionPolicy Bypass applies only to these reviewed local script processes; no
machine or user execution policy is changed. No administrator privileges are needed.

## Enable sign-in startup

After explicit approval:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Enable -AutoConnect
```

The command asks for confirmation and adds only **Grove Intelligent Startup.lnk**
to your user's Startup folder. It does not launch anything immediately. Windows
Apps → Startup can still disable that shortcut; Diagnose reports its presence,
not a guarantee that Windows will run it.
This triggers at Windows sign-in, not every lid-open, resume or unlock. A real
sign-in/reboot trial is pending approval; no wake/unlock trigger was installed.

Optional `-StartModel` additionally attempts to start the existing LM Studio server
on port 1235 and load Qwen only if no LLM is loaded. It never downloads a model,
unloads another one, changes CORS, or forces GPU placement. It makes at most one
server-start and one model-load attempt. If another LLM is already loaded or LM
Studio requires a token, Grove falls back instead of altering that setup.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Enable -AutoConnect -StartModel
```

Default CLI path: `%USERPROFILE%\.lmstudio\bin\lms.exe`. Supply `-LmsPath` if yours
is different. LM Studio's existing runtime must be usable by its CLI. If it is
closed/unavailable, use LM Studio's own supported login setting once, or open it
and retry; this installer does not install a second daemon. This cold-boot path
has not been tested by closing the owner's already-running model.

You can omit `-AutoConnect` or explicitly use `-AutoConnect:$false` when invoking
the script directly. Changed settings take effect on the next Run/sign-in.

## What startup actually does

- One supervisor and one fixed loopback listener prevent duplicate background
  instances. Duplicate launches do not open more browser windows.
- The browser opens Home immediately while model readiness is checked separately.
  Rule-based tasks, planner and Focus remain usable without AI.
- With AutoConnect enabled, a one-use five-minute pairing code travels only in a
  URL fragment. Grove scrubs the fragment in its HTML head before sign-in. It
  temporarily retains the handoff in tab session storage and removes the code
  after pairing. Bearer sessions remain memory-only.
- Chrome/Edge may require you to approve Grove's loopback access once. If automatic
  pairing is blocked, open Local Coach and use Connect. No security-disabling
  browser flags, unrestricted CORS, LAN listener, tunnel, or firewall rule is used.
- Pairing checks readiness for up to three minutes, with cancellation. It sends
  **no task context and makes no model inference at startup**. Ask the Coach
  explicitly for AI advice; proposed task edits still need review and Save.
- Unexpected companion exit gets three bounded retries. Intentional Stop does
  not restart it. Crash retries do not reopen the browser or repeat a model-load
  command; this avoids duplicate windows or concurrent loads. A restarted companion or page reload loses memory-only pairing;
  use Open for a fresh handoff, rather than storing a permanent browser token.
- When offline, a previously opened Grove can display its public reconnect page.
  The open planner is reviewable, but cloud edits require internet and failed
  writes roll back. There is no private offline replica or queued sync.

## Voice

In **Settings → Keep Grove on your laptop → Voice on this device**, enable voice
and optionally the once-per-day startup attempt. These are account-scoped device
preferences, not cloud task changes. Automatic voice is off by default.

Home provides Listen/Replay, Stop and Mute. Manual playback also suppresses another
automatic attempt that day. Blocked or unavailable audio is reported honestly; a
failed attempt is not retried on every refresh. Speech runs only on Windows with
a laptop/desktop pointer. Phones never speak or contact the laptop companion.
Actual audibility depends on your OS voice, output device and browser audio policy.

## Diagnose, reopen, stop, disable, uninstall

Use the same prefix, changing only Action:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Diagnose
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Open
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Stop
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Disable
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows-startup.ps1 -Action Uninstall
```

- **Open:** fresh Home/connection handoff. Use after an expired code, refresh, or crash.
- **Stop:** ends the managed companion and supervisor now; keeps the sign-in shortcut.
- **Disable:** removes only this launcher's shortcut; preserves preferences/current process.
- **Uninstall:** stops the managed companion and removes its shortcut and known settings.
  It leaves Grove accounts, data, repository, LM Studio and loaded models alone.
  Stop/Disable/Uninstall do not require a working Node installation.
- If the companion was started manually, stop it in that console first. The launcher
  refuses to kill an unknown process using port 43177.

Settings/control capability live under `%LOCALAPPDATA%\Grove\StartupAssistant`,
restricted to the current Windows user and SYSTEM. The capability is never given
to the browser. Status/control requests are proxy-free, never follow redirects,
and use only 127.0.0.1. The small rotating startup log contains coarse lifecycle
states, never task context, model responses, pairing codes or API tokens.

No LM Studio API token is saved. If authentication is required, use normal Grove
without AI or the existing secure manual companion workflow in LOCAL_AI.md until
a separately reviewed Windows credential-store integration exists.

## Verification

`npm run test:startup`, `npm run test:startup:windows`, and
`npm run test:startup:browser` cover local fixtures. Windows tests create shortcuts
only under project/work, never in the real Startup folder. They exercise WhatIf,
private ACLs, duplicate prevention, a real test-child crash/restart, intentional
Stop, Disable, Uninstall, and cleanup when Node is absent from PATH.
Browser tests cover signed-out handoff, delayed readiness, companion failure,
voice controls/blocked playback/deduplication, offline rollback/reconnect and mobile.
A real sign-out/sign-in or reboot trial is still pending owner approval.
Native voice probing can speak the disposable QA briefing. For production-bundle
tests with a self-signed local TLS certificate, use `GROVE_SKIP_SW_CACHE=1` for
the authenticated suite and run `node scripts/check-startup-offline.mjs` separately
against the built public assets on localhost HTTP. Keep the Worker auth URL HTTPS;
do not weaken production authentication to make the test pass. Chrome rejects
service workers under that untrusted test certificate. No security bypass is needed.

Sources: [Microsoft user Startup folder](https://support.microsoft.com/en-us/windows/experience/startup-boot/configure-startup-applications-in-windows),
[LM Studio loopback server](https://lmstudio.ai/docs/cli/serve/server-start),
[LM Studio model loading](https://lmstudio.ai/docs/cli/local-models/load).
