# Automatic startup briefing fix — verified locally, not deployed

The owner confirmed real shutdown/sign-in startup and manual speech work.
Both installed Brave and Opera returned `not-allowed` for native speech synthesis
in fresh isolated profiles with user activation false and local voices ready.
The probe used CDP `userGesture:false`, muted output and no autoplay bypass flags.
This reproduces the browser restriction; it does not measure physical audibility.
See [Chromium autoplay guidance](https://chromium.googlesource.com/website/+/HEAD/site/audio-video/autoplay/index.md).

Grove also stored its daily attempt before any start/end event, including blocked
playback. That made an unsuccessful attempt suppress later startup speech.
The two voice switches are per Grove account/browser profile in localStorage;
Brave and Opera do not share them. Startup registration is independent of both.

## Candidate behavior

- Separate launch-attempt deduplication, intentional Stop suppression and actual
  daily completion. Only observed start plus successful end marks spoken today.
  Legacy attempt-only flags are not treated as evidence of successful playback.
- Diagnostics show disabled/waiting/attempted/started/completed/blocked/failed,
  volume, visibility, activation, paired state and output. They contain no task text.
- Wait for preferences, visible page, briefing, startup pairing and installed
  voices. Bounded no-start/end watchdogs report truthful errors. No refresh loops.
- Replay is explicit. Stop pauses automatic speech for the day; Mute stops and
  persists opt-out. Web Locks and companion leases exclude simultaneous playback.
- Optional **Briefing output → Windows voice through my local companion** is a
  separate explicit profile opt-in. Browser output remains the default. No real
  preferences or Windows startup settings were changed during implementation.
- The new authenticated `/voice/speak` route requires the exact approved origin,
  a memory-only bearer, matching speech lease, explicit consent and bounded plain
  text/volume. No proxy, public listener, SSML evaluation or microphone activation.
- One hidden, bounded Windows PowerShell child uses installed System.Speech and
  the default Windows playback device. Text travels through stdin, never argv,
  model APIs, cloud storage or logs. Stop/Mute/tab close/disconnect cancel it;
  a dead Node parent is detected and the worker exits. No services or startup entries.

## Verification and rollout

TypeScript, changed-file lint, production build, planner/voice regressions and
18 Local AI security checks pass. Brave and Opera pass blocked/start-only/end-only/
silent failures, delayed voices, both switches, zero volume, hidden visibility,
refresh/new-launch/daily guards, concurrent tabs, Replay/Stop/Mute and fresh
signed-out startup through sign-in. Explicit Windows output was tested with real
installed synthesis to RAM, not speakers. Native abort/recovery, owner crash,
HTTP disconnect cleanup and auth/origin/consent/lease gates pass. No microphone
permission was granted. Desktop/390px screenshots and results are in ignored
`work/automatic-voice-review`; QA accounts were removed from LOCAL D1 only.

Recommended for reliable unattended speech: opt into Windows output in the
browser profile used by the existing launcher, keep both voice switches on and
use your Windows default laptop playback device. After candidate approval and
publication, restart the existing managed companion once to load the new route;
do not rerun Enable or create another startup entry. Test speakers yourself with
Listen/Replay, then repeat shutdown/sign-in. Browser voice remains available for
manual speech and reports autoplay blocking without pretending it succeeded.

Remaining: real native speaker output and unattended physical sign-in with this
new output mode need owner acceptance. Daily completion preferences are scoped
per browser/account and are not cloud synchronized; companion leases prevent
simultaneous cross-browser audio, not all deliberate sequential Replay actions.

No deployment, migration, new resource, auth secret change, production D1 access
or task edit occurred. The clock, five theme definitions, planner API, Windows
controller and Cloudflare configuration are unchanged. Production release below
remains the baseline; it is not the new candidate.

---

# Voice Assistant production release

- URL: https://grove.studyhaven.workers.dev/
- Worker: grove
- Version: 88d5b79d-41c1-4deb-8583-2d9f47c5f88b — 100% traffic
- Application source: 55e1fe48ca6b64b8c975455655e917913e076bfa
- Rollback retained: aca0269d-9320-47c6-932e-f874f46b6cc9
- Existing D1: grove-db, binding DB, b09f1a7e-1f14-4b5a-b8cd-29627fdda35a

Build and deployment dry run passed before publishing. No new Worker/database,
migrations, secret upload or destructive production operation was performed.

## Live verification

The pre-release authenticated QA session survived deployment. All six main routes,
all five saved themes, task completion/postponement/Undo, 45-minute focus start,
pause/resume/end, state reload, desktop/mobile layouts, email/password login,
sign-out and unauthorized API rejection passed with no uncaught browser errors.
The live voice UI processed generated audio through the real local CPU engine,
returned an editable transcript and required confirmation before saving. Actual
Qwen advice and injected model-unavailable fallback passed without automatic edits.

The isolated QA account was removed. Six original account records and six planner
records match their pre-release content hashes. Schema, D1 and secret bindings
match; authentication cookie continuity also passed. No critical failure required
rollback. The disposable local companion and speech workers exited.

## Physical audio — not yet confirmed

No real microphone permission was granted. Synthetic audio tests and native
browser TTS callback tests are distinct from physical microphone, accent accuracy
and laptop-speaker audibility. The user must confirm the latter in Opera and Brave.

Load the installed Qwen3.5 9B in LM Studio, server 127.0.0.1:1235, LAN/CORS off.
From the project in normal PowerShell, run `npm run ai:companion` once. Connect
from Advice & connection in each browser with its current one-use console code.
Press Record, allow microphone access yourself, speak, Stop, edit/review, Send,
and verify the precise action before Confirm (or Cancel). Enable Speak replies
and Replay to check speakers. Temporarily stop/restart the LM Studio server to
verify optional-AI fallback; basic typed priorities/tasks must remain available.
Do not report physical success until the user confirms it.

## Historical startup diagnosis — before the approved repair

PowerShell event 4100 proves the shortcut did execute but could not find settings.
GetFinalPathNameByHandle shows they were redirected into Codex's MSIX LocalCache,
so ordinary Windows startup could not read them. Target/script/Node paths and
registration are valid; no disabled startup entry or browser-launch failure was found.
The current LM Studio CLI also rejects the launcher's vLLM-only configuration flag;
manual loading without that flag worked and left one existing Qwen model loaded.

Proposed, awaiting approval: copy unchanged settings to real Windows AppData with
current-user/SYSTEM-only access, and remove only that incompatible local helper
argument. Keep the one existing shortcut and existing model/options. No automatic
startup changes were made. Follow with a controlled manual Run/Stop and real sign-in.
