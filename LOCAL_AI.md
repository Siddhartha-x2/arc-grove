# Grove v1.2 — optional DailyPilot Local Coach

Historical v1.2 release, verified live on November 2, 2026.
The current Grove release preserves this integration and reverified real
Qwen, approval-only saves and unavailable-model/mobile fallbacks. See [README.md](README.md)
for the active Worker version, application source and rollback target.
Worker `grove`: `3500f8bd-c305-49ed-ab02-583e3299164f` at 100% traffic.
Application source: `2073489bb3af48e4dbcd6d6b75608c4ad50c3fd5`.
The single per-user Windows startup shortcut is enabled for the approved controlled
trial; real sign-in/speaker checks are pending. See [WINDOWS_STARTUP.md](WINDOWS_STARTUP.md).
Baseline: production Worker `grove`, version `50b76a89-29d5-42f1-8e30-8e109029d808`
at 100% traffic, application source `1163e200643d957bab4336dd28ea7d6bbf5094df`.
The existing Worker, D1 `grove-db`, authentication and optimistic revision API are unchanged.
The published startup assistant adds an explicit opt-in launcher handoff; Windows activation is now enabled only on this laptop for the separately approved trial.
Only that short-lived handoff can pair/check model readiness automatically; ordinary
visits still make no loopback requests. No model inference or task edits happen at
startup. See WINDOWS_STARTUP.md for the separate activation approval and security boundaries.
No dependencies, migrations, new cloud resources, existing-user data writes or secret changes.
Intentional disposable production test records were created and removed.

## Verified connection

The user's actual LM Studio server is `http://127.0.0.1:1235`, not 1234.
Windows listener inspection confirmed **127.0.0.1 only**. `/api/v1/models` verified:
Qwen3.5 9B, GGUF Q4_K_M, loaded instance `qwen/qwen3.5-9b`, 16,384-token context.
There is no execution-environment localhost isolation in this session.

A dependency-free Node 24 companion listens only at `http://127.0.0.1:43177`.
An isolated Chrome 156 test visited the real Grove HTTPS origin: access failed without
loopback permission and succeeded after the normal permission grant. Exact-origin
CORS, pairing, authorization and token revocation passed. No security-disabling
browser flags, public tunnels, LAN exposure or LM Studio CORS changes were used.

Inference uses LM Studio's `/v1/chat/completions` with enforced JSON schema,
`reasoning_effort: "none"`, `store: false`, streaming, no tools, a 1,000-token limit
and a 90-second timeout. Next-task and review requests are constrained to one action;
task IDs are limited to the supplied records, and generation-time duration bounds
ensure the total fits the chosen budget. Planning uses conservative session-sized
allocations. These constraints supplement the independent final validation.
This exact model/server combination returned valid constrained
JSON with **zero reasoning tokens** in the separate real-model proof. The native chat
API was tested but rejected for this integration because it occasionally omitted JSON
delimiters. No syntax-repair heuristic remains in the implementation.

## Product behavior

A small **Local Coach** toolbar action opens one optional panel from any existing
section, including Home. It uses Grove's existing dialog, typography, theme variables
and buttons; there is no separate dashboard or conversation history.

- Explicit Connect requires the companion's one-time code and any browser permission.
  Loading Grove or opening the panel makes **zero loopback requests**.
- Connection status identifies the actually loaded model/quantization and last check
  time. It is a last-verified status, not a continuous heartbeat. Model loss is handled
  on the next request; Check connection and Disconnect are available when appropriate.
- Four short intents: choose next work, plan a time budget, break down a goal, review
  the week. Optional question, editable time budget, collapsible context preview.
- Context is projected only on Ask: up to 12 ranked open tasks, 6 active academic goals,
  6 upcoming events, 6 recent recorded study sessions, 8 recent task actions, seven-day
  progress totals, saved planning preferences/learning goals, availability and today's
  schedule (up to 10 blocks). Dates follow Grove's existing IST behavior. Private notes,
  check-in notes, account/profile records and sign-in secrets are excluded.
- Available time is an estimate from the existing planner. Default availability is
  identified when the user has not saved their own settings. The editable budget is
  the user's chosen planning horizon; suggestions are not calendar bookings.
- Use on Home selects an existing task without a save. Start Focus uses the existing
  persisted timer and configured session duration. Modify opens the existing task
  editor. Draft suggestions require Review draft task and an explicit Save.
- Reject is frontend-only; Different approach makes a fresh explicitly requested call.
  Model output is validated on both sides: known task references, canonical titles,
  no duplicates, bounded fields and total duration within the budget. Tasks are re-read
  at action time; completed/deleted task references are rejected.
- Progress streams while the final JSON is buffered and checked. No reasoning or
  partially validated action becomes clickable. Cancellation, invalid/slow responses,
  unavailable model and permission failures preserve normal rule-based DailyPilot.
- Phones display a clear laptop-only explanation and a link to normal planning,
  without attempting loopback connections. Regular Grove data still synchronizes.

## Security and privacy

Default allowed Origin is exactly `https://grove.studyhaven.workers.dev`; Host must
match the fixed local listener. `--development` additionally allows exactly HTTP/HTTPS
`localhost:3000` for QA, and should not be used for everyday operation.

The eight-digit pairing code is single-use, expires after five minutes and has a
five-attempt/five-minute limit. A random 256-bit origin-bound session expires after
30 idle minutes. Browser credentials and advice live only in component memory:
never localStorage, sessionStorage, D1 or source. Logout's existing full navigation
clears them. Disconnect revokes the session and aborts inference. No auto-start task
or persistent background service is installed.

The only companion routes are pair, status, recommend and disconnect. It cannot call
Grove save APIs, access files, run tools/MCP or proxy arbitrary destinations. Requests
are size-bounded, redirects refused, errors sanitized and prompts/tokens never logged
by the companion. Model traffic stays on laptop loopback. LM Studio's own logging
settings still apply. Pairing does not protect against malware already on the laptop,
untrusted extensions or compromised Grove JavaScript; this remains trusted local AI.
Advice can be factually wrong despite valid structure and needs human review.

## Run on Windows

1. Load Qwen3.5 9B Q4_K_M in LM Studio; start its server on **1235**. Leave
   **Serve on Local Network** and LM Studio CORS off.
2. In this project with Node 24, run `npm run ai:companion`.
3. Open the candidate Grove UI, choose Local Coach, enter the terminal's code and
   Connect. Allow the browser's loopback permission when requested. Click Ask only
   when you want to send the shown context. Ctrl+C stops the companion.

A different local port can be supplied through `GROVE_LM_PORT`; the address remains
hardcoded to 127.0.0.1. If LM Studio requires a token, supply it to the companion
process without typing a literal credential into shell history:

```powershell
$groveLmKey = Read-Host 'LM Studio API key' -AsSecureString
$env:GROVE_LM_API_KEY = [System.Net.NetworkCredential]::new('', $groveLmKey).Password
try { npm run ai:companion } finally { Remove-Item Env:GROVE_LM_API_KEY }
```

Never put that key in source, frontend settings, `.env` or D1. It is never passed to
Grove's browser. If no LM Studio authentication is configured, no upstream key is needed.

## Verification

- TypeScript, changed-file lint and production build passed. Full lint still has 20
  pre-existing errors in untouched shared UI, hooks/use-mobile.ts and check-daily-pilot.mjs.
- `npm run test:local-ai`: 18 context/security checks plus existing workflow,
  DailyPilot and weekly-planner unit regressions passed. This suite uses a fixture
  upstream; it is explicitly not proof of a real Qwen response.
- `npm run test:local-ai:browser`: real public HTTPS-origin permission denial/grant,
  actual loaded model status, CORS/authentication and revocation passed in Chrome 156.
- `npm run test:local-ai:ui`: compiled local HTTPS Grove + actual Qwen + synthetic
  account passed 8 workflow groups: no background connection, real advice/minimal
  context/no writes, accept/modify/reject, injected malformed/unavailable/cancel paths,
  persisted focus, injected draft + explicit Save, reconnect/reload, mobile fallback
  and cross-device account persistence. Fault/draft fixtures are identified separately
  from actual inference. Local synthetic accounts were removed in finally blocks.
- `scripts/check-ux-browser.mjs`: full desktop/mobile production-mode regression
  suite passed: six destinations, task creation/edit/complete/postpone/Undo, planning
  and calendar, focus lifecycle, revision conflict rollback, account/device isolation,
  new-user demo handling, five themes and widths 320–1440. Fixed its clock comparison
  to await fonts and the original one-second redraw; no clock implementation changed.
- SHA-256 checks preserve app/clock.tsx, app/themes.css, lib/theme.ts,
  app/api/planner/route.ts and wrangler.jsonc exactly.

Actual screenshots and test reports are in ignored `work/local-ai-review/`;
`desktop-coach.png`, `desktop-home.png`, `mobile-fallback.png`, `mobile-home.png`.
Real synthetic-response proofs are `work/v12-real-qwen-proof.json` and
`work/v12-structured-proof.json`. No production account data was used in model tests.

## Limits and readiness

The laptop, loaded model and companion must be running. Chrome 156 is verified;
other browsers or managed policies may block loopback, in which case normal Grove
remains available. Cloud login and saving still need internet; this update adds no
full offline synchronization queue. On phones, AI inference is intentionally unavailable.
AI advice and temporary pairings do not synchronize; accepted normal task/timer saves do.
Start Focus keeps the user's current timer duration, as disclosed in the panel.

The user approved publication. The initial attempt (`4176e7d6-8e37-4070-a8fc-45474dc6a47c`)
was rolled back after Qwen repeatedly produced duplicate/over-budget actions. No
unapproved save occurred. The generation-bound fix was reverified locally and then
deployed as the active version above. Default live Qwen requests, explicit saves,
refused-loopback-endpoint fallback, mobile fallback, API/authentication/persistence,
and the complete desktop/mobile Grove regression suite passed. One concurrent browser
run had a diagnostic screenshot timeout; its sequential rerun passed.

All six original account/planner records retained their revision/size metadata; schema,
D1 binding and secret bindings are unchanged. All 11 allocated fixture email addresses
were checked absent after cleanup. Private planner contents were not read/copied.
The original clock, themes, planner API and Wrangler config still match SHA-256 baselines.
Rollback version `50b76a89-29d5-42f1-8e30-8e109029d808` remains available.
Evidence: `work/v12-verification.json`, `work/v12-live-ai-review/results.json`,
`work/v12-live-browser-verified.log`, `work/v12-live-api-final.log`.

No Windows startup task, registry setting, firewall rule or LM Studio startup setting
was installed/changed. See the optional manual setup guide. Future publications still
require user approval. Do not publish temporary QA `.dev.vars`.

Primary references: [LM Studio server options](https://lmstudio.ai/docs/cli/serve/server-start),
[loaded model metadata](https://lmstudio.ai/docs/developer/rest/list),
[structured output](https://lmstudio.ai/docs/developer/openai-compat/structured-output),
[Chrome Local Network Access](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access).
