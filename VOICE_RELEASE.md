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

## Startup diagnosis — no repair applied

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
