# ARC agent (standalone)

ARC's own service. It runs without Grove and reaches Grove, Google Calendar and
future apps through connectors. Nothing here imports Grove's `app/` or `lib/`;
this folder is the future `arc-agent` repository.

```bash
npm run arc:start
```

```bash
node arc/node/cli.mjs "what are my grove tasks?"
```

- The profile lives in `%LOCALAPPDATA%\ARC`: `memory.json`, DPAPI-protected `credentials/`, `audit.jsonl`, and `control.json` (local client token).
- Listens on `127.0.0.1:43190` only. Requests need the control token, and anything with an `Origin` header is refused.
- Connect Grove: in Grove, open **Settings → Connect ARC**, choose permissions and create a key. Then run this and paste the key; it's read from stdin, never the command line:

  ```bash
  node arc/node/cli.mjs connect-grove https://grove.studyhaven.workers.dev
  ```

  Production Grove has no connector API until it's deployed (approval required).
- Google Calendar is read-only, owned by ARC, and off until the owner approves the trial (`ARC_GOOGLE_OAUTH=1` plus a Desktop client id). Then run `node arc/node/cli.mjs connect-calendar` and open the printed link; `disconnect-calendar` revokes.
- Move memory in from Grove (or your own list): run `node arc/node/cli.mjs memory-import <export.json>`, then review each record with `import-accept`, `import-edit` or `import-skip`, and finish with `import-commit`. `import-undo` reverses the import. Nothing is saved before you commit.
- Ask "what's my plan today?" (or `/today`) for a briefing from whatever is connected.
- **Apps:** "open VS Code" opens apps from ARC's list after you confirm. `apps` shows the list; `app-add "<name>" "<full path to .exe>"` and `app-remove "<name>"` manage it.
- **Files:** "find my reading list file" and "summarise my project plan" read only folders you share with `files-allow "<folder>"` (undo with `files-deny`). Never secrets, never writes.
- **GitHub:** "what did I commit on GitHub this week?" reads repos you add with `github-add owner/name`. For private repos, pipe a read-only fine-grained token to `github-token`.
- **Daily briefing:** `POST /v1/settings {"briefingTime": 450}` (07:30) turns it on and `null` turns it off. It runs while ARC is running, shows in the voice window and in `notifications`, and proposes nothing.
- Voice: with ARC running, start `npm run arc:voice`.
  - **Talk:** press Enter, Space or the global shortcut, then press again to stop. The shortcut is Ctrl+Alt+Space, or the first free of Ctrl+Alt+A, Ctrl+Shift+Space and Ctrl+Alt+J; choose one with `--shortcut`. Pressing again while ARC is speaking stops it.
  - **Proposals:** `y` / `n` confirms or rejects them. Voice never confirms.
  - **Other keys:** `m` turns the microphone off or on, and `q` quits.
  - **Privacy:** the microphone is open only while you talk, transcription stays on this PC, and no audio is saved. There's no startup entry, tray or always-on listening.
- Settings (`GET`/`POST /v1/settings`): `timeZone`, `dayStart`/`dayEnd` (minutes from midnight), `focusMinutes`.
- The model is the existing Qwen in LM Studio at `127.0.0.1:1235`. Without it, `/status`, `/today`, `/tasks`, `/schedule` and `/memory` still work.

Design and migration plan: `arc/docs/ARC_INDEPENDENT_ARCHITECTURE.md`.
