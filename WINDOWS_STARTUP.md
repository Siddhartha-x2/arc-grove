# Optional Windows sign-in startup for Grove Local Coach

Nothing in this guide is installed automatically. These are manual setup steps for
the user to approve and perform. No startup tasks, registry entries, firewall rules,
LM Studio settings or model-load settings were changed during deployment.

## 1. Start LM Studio at sign-in

Open LM Studio Settings (`Ctrl+,`) and enable **Run the LLM server on login**.
Its last server state is restored on service/app launch. In Developer/server settings,
keep port **1235**, **Serve on Local Network off**, and **CORS off**. Start the server
once with those settings so they are the saved state.

CLI equivalent for starting the server (not itself a startup registration):

```powershell
lms server start --port 1235 --bind 127.0.0.1
```

Do not add `--cors`, `--bind 0.0.0.0`, router port forwarding, a tunnel, or a Windows
inbound firewall exception. The browser talks to the paired Grove companion, not
directly to LM Studio. Grove's companion is independently hardcoded to 127.0.0.1.

## 2. Make sure Qwen is loaded

Starting the API server does not guarantee that the model is loaded. Grove deliberately
checks loaded-instance metadata before inference; JIT loading alone is insufficient.
You can load the model manually in LM Studio, or create this separate optional task:

1. In a normal terminal, run `lms ls` and `Get-Command lms` to identify the local
   Qwen3.5 9B Q4_K_M model key and the CLI's full executable path. If `lms` is not
   available, follow LM Studio's CLI setup instructions first; don't guess its path.
   Verified on this laptop: `C:\Users\siddh\.lmstudio\bin\lms.exe`, model key
   `qwen/qwen3.5-9b` (Q4_K_M).
2. In **Task Scheduler → Create Task**, name it `Grove – load local Qwen`.
   Use your own Windows user, **Run only when user is logged on**, and leave
   **Run with highest privileges unchecked**.
3. Trigger: **At log on**, your user, delayed **60 seconds** to allow LM Studio to start.
4. Action: **Start a program**. Program is the full `lms` executable path, with arguments:

   ```text
   load qwen/qwen3.5-9b --identifier qwen/qwen3.5-9b --context-length 16384
   ```

   Replace only the first model key if `lms ls` reports a different local key for
   your Q4_K_M file. GPU offload is automatically chosen when `--gpu` is omitted.
   Do not force `--gpu max` on an 8 GB GPU. Do not add a short `--ttl` if the model
   should stay ready. If you choose auto-unloading for battery/RAM reasons, reload
   before connecting the Coach.
5. Under Settings, choose **Do not start a new instance**. Test the task manually
   after LM Studio is running, then check `lms ps` and Grove's connection status.

The delay is not a readiness guarantee. If loading fails after a slow boot, open LM
Studio, load Qwen, and retry the task. Avoid creating a second daemon or installing
llmster alongside an already working desktop setup just for Grove.

## 3. Start the Node companion at sign-in

Requires Node **24**. Find its full executable path with `Get-Command node` and verify
`node --version`. The verified installed executable is
`C:\Program Files\nodejs\node.exe` (v24.20.0). The actual companion entry point is:

```text
C:\Users\siddh\Documents\Codex\2026-09-06\can\work\grove-cloudflare\scripts\local-ai-companion.mjs
```

Create another Task Scheduler task, `Grove – local companion`:

- General: your own user, **Run only when user is logged on**, highest privileges off.
- Trigger: **At log on**, your user. A 15-second delay is sufficient; it can start
  before LM Studio and report that the model is not ready yet.
- Action → Program/script: full path to your Node 24 `node.exe`.
- Add arguments: the quoted absolute script path shown above, for example:

  ```text
  "C:\Users\siddh\Documents\Codex\2026-09-06\can\work\grove-cloudflare\scripts\local-ai-companion.mjs"
  ```

- Start in: `C:\Users\siddh\Documents\Codex\2026-09-06\can\work\grove-cloudflare`.
- Settings: **Do not start a new instance**. Disable **Stop the task if it runs longer
  than …** because the companion intentionally runs for the sign-in session.
- To run on laptop battery, clear the AC-only/start-on-battery restrictions if desired.

Keep the companion console accessible: it displays the eight-digit, one-time pairing
code. Do not configure a hidden/service-account task and then lose access to that code.
Do not use `--development` for everyday use. Default upstream is 127.0.0.1:1235 and
the companion listener is 127.0.0.1:43177. No external address can be configured.

If LM Studio authentication is enabled, **do not put its API token in Task Scheduler
arguments, source, a plaintext startup script, browser storage, or D1**. Until a secure
per-user credential-store launcher is configured, start the companion manually using
the secure prompt documented in LOCAL_AI.md. This deployment does not add a credential
manager or save a token for you.

## 4. Connect from Grove

Open https://grove.studyhaven.workers.dev, sign in, choose **Local Coach**, enter the
console's code, and select **Connect Local AI**. Approve Chrome's loopback permission
for Grove when prompted. Ask only when you want to send the displayed context.

Startup is not automatic AI consent. Pairings are memory-only, so a browser reload or
new browser session requires pairing again. A code expires after five minutes; trying
an expired code prints a new one in the companion console. LM Studio/companion can run
at sign-in without Grove sending any study data automatically. Phones use ordinary
DailyPilot; they do not connect to your laptop over the LAN.

Optional: configure the installed Grove PWA to open at sign-in separately. This is
not required for the two local services and was not installed by this deployment.

## Verify or undo

```powershell
Get-NetTCPConnection -State Listen -LocalPort 1235,43177 |
  Select-Object LocalAddress, LocalPort
```

Both listeners should show **127.0.0.1**. If LM Studio shows `0.0.0.0`, `::`, or a LAN
address, stop its server and correct the bind before using it. The companion refuses
unapproved origins and requests without a valid pairing session.

To undo: disable/delete the two Task Scheduler tasks and uncheck LM Studio's login
setting. Use **End** on the companion task or Ctrl+C in its console to stop it now.
No Grove data or installed model needs to be deleted.

Sources: [LM Studio login/server restoration](https://lmstudio.ai/docs/developer/core/headless),
[loopback binding](https://lmstudio.ai/docs/cli/serve/server-start),
[model loading](https://lmstudio.ai/docs/cli/local-models/load),
[Windows logon-trigger tasks](https://learn.microsoft.com/en-us/windows/win32/taskschd/starting-an-executable-when-a-user-logs-on).
