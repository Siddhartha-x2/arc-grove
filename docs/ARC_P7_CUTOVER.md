# ARC P7: cutover to Python ARC — readiness, runbook, rollback

**Status (2026-11-05):** P7 *preparation* is done and tested locally. The *cutover* itself is not done: each
step marked **(approval)** below needs the owner's explicit go-ahead. Node ARC (`arc/`) is kept, unchanged, as
the rollback runtime. ARC has no window: the owner removed the window design, and nothing here needs one.

## 1. What P7 preparation added

| Area | Before | Now |
|---|---|---|
| Duplicate agents | Python's `HTTPServer` sets `SO_REUSEADDR`. On Windows that let a **second ARC bind 43191 while the first was running** (reproduced), and two ARCs could share one data folder. | `instance.py`: `ExclusiveServer` binds with `SO_EXCLUSIVEADDRUSE`, and `InstanceLock` takes an OS lock on `arc.lock` in the data folder. A second ARC exits with code 3 and a clear message. The OS releases the lock if ARC crashes, so a crash never blocks the next start. |
| Grove reads during a network blip | one failure = an error reply | Reads (GET) are retried once after a network error or a 502/503/504. **Writes are never retried**: a write that timed out may already have been applied, and Grove's revision check plus single-use proposals keep every change exactly-once. |
| Readiness | none | `python -m arc_agent.cli doctor [--json]`: a read-only check that works with ARC stopped. It covers the real data location, the instance owner, ports, Node ARC, the model, connectors, memory integrity (counts only), the whisper runtime, "Hey Arc", the window (optional) and startup. It never prints keys or tokens. |
| Stopping cleanly | tray Quit, or Ctrl+C | also `python -m arc_agent.cli shutdown` |
| Tray → Open settings | opened the configured path | opens the real file. Under Microsoft Store Python, the file ARC reads lives in the app package (see §2). |

Tests: `tests/test_p7.py`, 17 cases. They cover the instance lock, the exclusive port, crash recovery with a
real process kill, retries, `doctor`, and the owner's acceptance list A–L.

## 2. Data folder moved out of the Store Python package (done 2026-11-05, owner-approved)

ARC runs on the Microsoft Store Python (`…\WindowsApps\PythonSoftwareFoundation.Python.3.13_…`). Windows
silently redirects that app's writes under `%LOCALAPPDATA%` into its package folder:

```
documented:  %LOCALAPPDATA%\ARC\python
real:        %LOCALAPPDATA%\Packages\PythonSoftwareFoundation.Python.3.13_qbz5n2kfra8p0\LocalCache\Local\ARC\python
```

The real path was confirmed with `os.path.realpath`. `doctor` reports it as a warning. The consequences:
- **Resetting or uninstalling** the Store Python deletes ARC's memory, keys, audit log and settings.
- Backups and tools that read the documented path, including Explorer and Node, don't see the real files.

**Done (owner-approved, 2026-11-05).** Python ARC's default data folder is now `%USERPROFILE%\ARC`
(`C:\Users\siddh\ARC`), which Windows does not redirect. `--data-dir` and `ARC_DATA_DIR` still override it.
The move went like this:
- **Stop:** ARC was stopped, so the port was free and no file was open.
- **Copy:** PowerShell, which is outside the package, copied the 8 files: profile, memory database with its
  WAL/SHM files, audit log, settings, schedule and log. `control.json` and `arc.lock` were skipped, since they
  are per-run.
- **Verify the copy:** SHA-256 matched for every file.
- **Verify ARC:** ARC was restarted.
  - It reports the same profile id (the same ARC identity) and 0 memory records, as before.
  - `os.path.realpath` confirms nothing is redirected.
  - `doctor` reports Ready with 0 problems and 0 warnings.
- **The old copy stays in the package folder as a backup.** `doctor` lists it as "old data folder". It is
  never used, and deleting it later is the owner's call.

**Guard:** if the default folder has no ARC identity yet but the old folder does, `python -m arc_agent` refuses
to start (exit code 4). This stops it from quietly creating a second, empty ARC. `doctor` reports it as a
problem.

## 3. Cutover runbook

Run `python -m arc_agent.cli doctor` before and after each step. It must end with "Ready: 0 problem(s)".

1. **Data location.** Done (§2).
2. **Memory (P6, approval).** There is no Node ARC memory on this PC. The only possible source is legacy memory in
   production Grove: the owner exports it from Grove → Settings → Connect ARC → Export. Then run a dry run with
   `migration.plan_migration`, have the owner review it, apply it, and verify. Rollback removes the batch.
3. **Grove key (owner action).** Issue a key in Grove → Settings → Connect ARC, then run
   `python -m arc_agent.cli connect-grove <grove-url>` and paste the key on stdin. Only one agent should hold a
   Grove key at a time: if Node ARC has one, revoke it in the same Settings page.
4. **One agent at a time.** Stop Node ARC if it's running (`doctor` warns if both run). Leave the companion
   (43177) and LM Studio alone.
5. **Startup (approval: edits Windows startup).** If approved, the startup entry would run
   `pythonw -m arc_agent.assistant` from `arc-python\`, plus `--data-dir` if option 1 is chosen. That starts the
   tray, which starts the service. "Hey Arc" stays off unless the owner turns it on in the tray. Nothing has been
   added to startup.
6. **Burn-in.** A week of daily use with no fallback to Node. Then **(approval)**: freeze `arc/`, move
   `arc-python/` into the `arc-agent` repository (creating it needs approval), and only later delete `arc/`.

## 4. Rollback to Node ARC

The two runtimes never share data or ports. Python uses 43191 and its own folder. Node uses 43190 and
`%LOCALAPPDATA%\ARC`, which doesn't exist on this PC yet.

1. Stop Python ARC: tray → Quit ARC, or `python -m arc_agent.cli shutdown`. (To undo only the data move instead,
   start Python ARC with `--data-dir` pointing at the old copy shown by `doctor`.)
2. Start Node ARC: `npm run arc:start` (the service on 43190). For voice, run `npm run arc:voice`.
3. Connect Grove to Node with its own key: `node arc/cli.mjs connect-grove <grove-url>`. Revoke Python's key in
   Grove → Settings → Connect ARC.
4. Python ARC's data is left untouched, so returning later is just steps 1–3 the other way round.

Memory added in Python after cutover doesn't flow back to Node automatically. If it's needed, it can be read with
`python -m arc_agent.cli memory` and re-added by hand.

## 5. Recovery

| Symptom | What to do |
|---|---|
| ARC crashed or the PC lost power | Start it again (`python -m arc_agent.assistant`). The OS has released the lock, and the stale `control.json` is replaced. Pending proposals are dropped, never applied, so ask again. Grove receipts still allow Undo while Grove is unchanged. |
| "Another ARC is already using …" (exit code 3) | Run `doctor` to see the pid holding the folder. Quit that ARC (tray) or end that process, then start again. |
| "Port 43191 is already in use" | Something else holds the port. `doctor` shows it. Never stop 43177 (companion) or LM Studio. |
| Memory file damaged | ARC sets it aside as `memory.sqlite3.damaged-<time>` and opens a clean store. Records can be recovered from the set-aside copy by hand. |
| LM Studio off | Status, memory, tasks and echo still work. Chat and routing say the model is unavailable. |
| Grove offline or key revoked | `doctor` and status show it, and everything else keeps working. Reconnect with a new key. |

## 6. Owner's real-device voice acceptance checklist

Automated tests used synthetic audio, a fake microphone source and silent speech. **These need the real laptop,
microphone and speakers, and are not yet verified.** Start with `python -m arc_agent.assistant` in `arc-python\`.

- [ ] **Tray:** the ARC icon appears. Right-click shows status, conversation, "Hey Arc" (unchecked), Mute, Stop
      speaking, Replay, Review pending, Restart, Open settings, Quit. There's no "Open ARC window".
- [ ] **Hotkey:** Ctrl+Alt+A starts a conversation (the icon shows listening). Pressing it again ends it.
- [ ] **Microphone is off when idle:** with "Hey Arc" off and no conversation, Windows' microphone indicator is
      **not** shown in the taskbar.
- [ ] **Push-to-talk turn:** "What's the capital of France?" gets a spoken answer from Qwen in a few seconds.
- [ ] **Follow-up:** without the hotkey, "and of Germany?" is answered in the same conversation.
- [ ] **Grove read** (if a key is connected): "What are my Grove tasks?" lists real tasks.
- [ ] **Voice-confirmable change:** "Put <task> on my Clock at 7 pm" → ARC reads the change → say "yes" → it
      appears once on the Grove Clock. Undo isn't offered by voice yet, so move it back by asking ARC or in Grove.
- [ ] **Deletion needs the screen:** "Delete <task>" → saying "yes" is refused. A visible Yes/No dialog appears,
      and only clicking Yes deletes it.
- [ ] **Reject:** asking for a change and saying "no" leaves Grove unchanged.
- [ ] **Stop / cancel:** say "stop" while ARC speaks, or press the hotkey, and speech stops at once.
- [ ] **Mute:** tray → Mute microphone. The microphone indicator disappears and the hotkey says the mic is muted.
- [ ] **Inactivity:** after about 20 s of silence the conversation ends and the microphone indicator goes away.
- [ ] **Optional "Hey Arc"** (only if wanted): tick it in the tray. "Hey Arc, what time is it?" works. Untick it
      and the microphone indicator disappears.
- [ ] **Quit:** tray → Quit ARC. If the tray started the service, `python -m arc_agent.cli doctor` then shows
      "ARC service: not running". Otherwise also run `python -m arc_agent.cli shutdown`.

## 7. Items that need the owner's approval

- The P6 memory import from a Grove legacy export (the export itself is the owner's download).
- Issuing, connecting or revoking Grove keys for Python ARC (owner action in Grove Settings).
- Adding Python ARC to Windows startup.
- Turning "Hey Arc" on by default.
- Freezing or deleting Node `arc/`, and creating the `arc-agent` repository.
- Anything that deploys Grove, runs D1 migrations or touches Google OAuth (none needed for P7).
