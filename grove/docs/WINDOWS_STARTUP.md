# Windows startup — real power-on trial confirmed

> **Being retired (2026-11-08).** Grove no longer needs to start with Windows, and this branch removes the browser
> voice, Local Coach and Listen features this guide describes. ARC loads Qwen itself and starts from its own shortcut.
> The plan to switch, the rollback and what needs approval are in [arc/docs/ARC_GROVE_DECOUPLING.md](arc/docs/ARC_GROVE_DECOUPLING.md).


On November 3, 2026, the owner confirmed the real shutdown/sign-in trial passed:
Grove opens, Qwen connects and manual Listen/Replay is audible. Automatic browser
briefing still fails. The local, unpublished correction and optional Windows voice
mode are documented in [VOICE_RELEASE.md](VOICE_RELEASE.md). No further startup
registration or preference changes were made for that candidate.

The repair record below preserves the earlier pending-trial notes as history.

The owner approved this repair on November 3, 2026. Windows had launched the
original shortcut, but its settings existed only in Codex's redirected AppData.
Normal startup PowerShell could not find them and exited with **Run Prepare or
Enable first.** A second issue prevented cold GGUF loading: the installed LM Studio
CLI rejects `--no-engine-config-file` for this backend.

## Exact changes

- Backed up the existing settings, shortcut, helper/controller and directory ACL
  before changing anything in private, user/SYSTEM-only storage:
  `work/startup-repair-backup-20261103-024817`.
- Copied only the existing `settings.json`, byte-for-byte, from Codex's redirected
  cache into `C:\Users\siddh\AppData\Local\Grove\StartupAssistant`.
  A normal desktop-shell process and final-handle path inspection verified the
  destination was real Windows AppData. The destination was previously absent.
  The new directory grants access only to the current user and SYSTEM.
- Kept AutoConnect, StartModel and the existing LM Studio path unchanged.
  Did not copy running/control tokens, logs, model files or unrelated settings.
- Removed only the unsupported `--no-engine-config-file` argument from the model
  loader. Added a regression assertion for the complete supported load command.
  The model remains `qwen/qwen3.5-9b` with context length 16384; the installed CLI
  supports `--identifier`, `--context-length` and `--yes`.
- Kept the existing **Grove Intelligent Startup** shortcut byte-for-byte unchanged.
  No Enable/reinstall action, second entry, Windows service, scheduled task,
  registry change, production deployment, database access or task edit was made.

The supported commands are `lms server start --port 1235 --bind 127.0.0.1` and
`lms load qwen/qwen3.5-9b --identifier qwen/qwen3.5-9b --context-length 16384 --yes`.
See [LM Studio load documentation](https://lmstudio.ai/docs/cli/local-models/load)
and [server documentation](https://lmstudio.ai/docs/cli/serve/server-start).
No LAN serving, CORS, firewall exceptions or public tunnels were enabled.

## Verification after repair

- Startup/workflow/companion security regressions: pass.
- Changed-JavaScript lint: pass.
- Windows PowerShell 5.1 sandbox lifecycle/registration/ACL/uninstall tests: pass.
- Real desktop configuration: correct project and AppData, approved options,
  one shortcut and unchanged config/shortcut hashes: pass.
- Actual managed launch, duplicate Run rejection, owned-child crash recovery,
  recovery without another browser/model load, intentional Stop without restart,
  running-record/listener cleanup and fresh launch: pass.
- Authenticated controller status and normal browser Open request: pass.
  Qwen reports ready; exactly one companion listener on 127.0.0.1:43177 and
  LM Studio on 127.0.0.1:1235. Coarse logs report no model/browser-launch failure.
- Left one supervised companion running after the check. LM Studio was not
  stopped, unloaded or unnecessarily reloaded. No task context or inference was
  needed. The prior successful supported model load is not a cold Windows boot.

Sanitized evidence: `work/startup-repair-apply-result.json` and
`work/startup-repair-lifecycle-result.json`. Private backups remain ignored by Git.
No production build/deploy was needed for this Windows-only helper repair.
The website remains at application source `55e1fe4`, Worker
`88d5b79d-41c1-4deb-8583-2d9f47c5f88b`; this repair did not contact Cloudflare.

## Real shutdown → power-on → sign-in trial

1. Save your work. In your normal Brave profile, sign into Grove once. If you want
   speech, enable Voice on this device/once-per-day startup briefing in Grove,
   select laptop speakers and unmute them. Microphone activation stays manual.
2. Close old Grove tabs. Use Windows Start → Power → Shut down. Once powered off,
   power on and sign in to the same Windows account. Do not add another startup
   entry or rerun Enable.
3. Expect one Grove Home window/tab. Allow the browser's localhost permission if
   prompted. Allow up to three minutes for LM Studio/Qwen readiness; confirm your
   existing tasks/priorities and ARC ready. Nothing edits tasks automatically.
4. Use Listen/Replay if browser autoplay policy or the daily guard blocks an
   automatic briefing. Confirm actual speaker playback yourself; no real microphone
   or speaker success is claimed by these automated checks.
5. Report whether Grove opened once, Coach became ready and speech was audible.
   The original startup failure is **not fully confirmed resolved** until this test.

If a critical failure occurs, open File Explorer's Startup folder at
`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup` and remove only
**Grove Intelligent Startup.lnk** to disable future launches. From a normal Windows
PowerShell in this project, `powershell.exe -NoProfile -ExecutionPolicy Bypass -File
.\scripts\windows-startup.ps1 -Action Stop` stops only the managed companion.
Neither action changes Grove cloud data or LM Studio. Do not delete the private
backup or terminate unrelated Node/model processes.

---

The sections below record the original activation and earlier trials. Their
initial AppData checks occurred inside Codex redirection; the real-desktop repair
and verification above supersede that evidence. Historical Worker versions remain
listed as release history.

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
4. Allow up to three minutes for the readiness check. Confirm ARC is ready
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
  pairing is blocked, open ARC and use Connect. No security-disabling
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
