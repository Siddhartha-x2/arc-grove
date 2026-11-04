# ARC agent (standalone)

ARC's own service. It runs without Grove and reaches Grove, Google Calendar and
future apps through connectors. Nothing here imports Grove's `app/` or `lib/`;
this folder is the future `arc-agent` repository.

```bash
npm run arc:start
```

```bash
node arc/cli.mjs "what are my grove tasks?"
```

- The profile lives in `%LOCALAPPDATA%\ARC`: `memory.json`, DPAPI-protected `credentials/`, `audit.jsonl`, and `control.json` (local client token).
- Listens on `127.0.0.1:43190` only. Requests need the control token, and anything with an `Origin` header is refused.
- Connect Grove: in Grove, open **Settings → Connect ARC**, choose permissions and create a key. Then run this and paste the key; it's read from stdin, never the command line:

  ```bash
  node arc/cli.mjs connect-grove https://grove.studyhaven.workers.dev
  ```

  Production Grove has no connector API until it's deployed (approval required).
- Google Calendar is read-only, owned by ARC, and off until the owner approves the trial (`ARC_GOOGLE_OAUTH=1` plus a Desktop client id). Then run `node arc/cli.mjs connect-calendar` and open the printed link; `disconnect-calendar` revokes.
- Move memory in from Grove (or your own list): run `node arc/cli.mjs memory-import <export.json>`, then review each record with `import-accept`, `import-edit` or `import-skip`, and finish with `import-commit`. `import-undo` reverses the import. Nothing is saved before you commit.
- Ask "what's my plan today?" (or `/today`) for a briefing from whatever is connected.
- Settings (`GET`/`POST /v1/settings`): `timeZone`, `dayStart`/`dayEnd` (minutes from midnight), `focusMinutes`.
- The model is the existing Qwen in LM Studio at `127.0.0.1:1235`. Without it, `/status`, `/today`, `/tasks`, `/schedule` and `/memory` still work.

Design and migration plan: `docs/ARC_INDEPENDENT_ARCHITECTURE.md`.
