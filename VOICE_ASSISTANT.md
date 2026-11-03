# Grove Voice Assistant v1.0

This extends the existing Time-first workspace and Local Coach. It does not
create a task store, Worker, database, migration, Windows service or startup entry.
**Published:** Worker `88d5b79d-41c1-4deb-8583-2d9f47c5f88b`, source `55e1fe4`.
Production verification used one isolated QA account, removed afterward. All six original account/planner hashes were unchanged.
The enabled startup configuration is unchanged.

## Automatic briefing candidate (not deployed)

See [VOICE_RELEASE.md](VOICE_RELEASE.md) for the reproduced Brave/Opera autoplay
restriction and locally verified fix. Settings → Keep Grove on your laptop →
Voice on this device contains two independent profile switches and an optional
Windows output choice. This mode is off unless explicitly selected. It uses the
existing paired localhost companion and Windows default playback device, with
no microphone recording or continuous listening. The Home **Voice status**
disclosure shows readiness, blocked playback and actual start/completion.
Only successful completed speech satisfies the daily guard. Stop and Mute cancel
playback; Replay remains available. Do not enable browser autoplay bypass flags.

## Use

Home → **Talk to Grove**, or Local Coach → **Talk to Grove**. Text works even
without the companion, including on mobile. Connect using **Advice & connection**
for microphone transcription and Qwen advice.

1. Choose **Record** explicitly, then **Stop recording** (30-second maximum).
2. Review/edit the transcript before **Send**. Transcription alone does nothing.
3. Review the precise change before **Confirm change**. An explicitly submitted
   “yes, do it” confirms only the visible, unexpired proposal in this conversation.
4. Use **Undo last change** immediately if necessary. Conflicting/changed planner
   revisions invalidate both pending changes and Undo; nothing is silently merged.

Examples: “What should I work on today?”, “No, choose something else”,
“Start focus on Java revision for 45 minutes”, “Make it 30 minutes instead”,
“Move that task to tomorrow”, “Add task Review DBMS tomorrow”, “Pause my session”,
“Resume my session”, “How much time is left?”, “End my session”, “Open calendar”,
“Plan the next two hours”, “Plan my week”, “Break Java revision into smaller steps”.
Use an exact task name if several tasks match. Dates support today, tomorrow and
YYYY-MM-DD using Grove's existing IST calendar. References expire after two minutes.

Simple requests use deterministic rules and recorded DailyPilot priorities.
Complex planning/learning/breakdown requests use the existing structured Qwen
advice contract. Plan actions open the existing reviewed daily/weekly planner;
they do not silently save blocks. Model-suggested steps remain advice. Creating
tasks still needs an explicit add request/editor and confirmation. There is no
bulk-delete or autonomous tool execution. Ending a timer does not fabricate a
completed task or study log. Timer Undo excludes time spent paused or ended.

**Speak replies** is off initially. Replay, Stop, Mute replies and volume are
available. The existing briefing also uses the shared playback coordinator and
has a device volume preference. Only a local English Windows voice is selected;
an unavailable/blocked voice produces text and an honest error. Playback state
uses native events, not a timer pretending audio succeeded. User settings/browser
audio rules can still prevent playback.

## Local setup (Windows, Node 24)

From this project:

```powershell
npm run speech:setup
```

The setup script downloads the official [whisper.cpp v1.9.2 CPU x64 release](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.2)
and [base.en Q5_1 model](https://huggingface.co/ggerganov/whisper.cpp) into the ignored `.local-speech` directory. It verifies
the release checksum when supplied and the model's published SHA256, records the
exact model revision and runtime identity in `.local-speech/runtime.json`, and
does not change Windows permissions, firewall, LM Studio CORS or startup settings.
No Python, ffmpeg, CUDA speech libraries or npm dependencies are needed.

Keep LM Studio on `127.0.0.1:1235`, LAN serving off. The existing companion remains
on `127.0.0.1:43177`. Restart it to discover a newly installed speech runtime.
If using the already-enabled launcher, **Stop** followed by **Run** restarts it
without modifying its shortcut or settings:

```powershell
.\scripts\windows-startup.ps1 -Action Stop
.\scripts\windows-startup.ps1 -Action Run
```

Otherwise run `npm run ai:companion`. Do not start a second companion if one is
already running. Qwen remains optional: simple text commands keep working without
it; advanced advice gives a clear fallback. No microphone starts at Windows login.

Startup retains your default browser. Optional explicit selection is supported
with `-Action Prepare -Browser brave` or `-Browser opera` using only verified
standard installation paths. This changes the existing configuration when you
run it; it does not create another shortcut. No browser preference was changed
during this implementation. Existing Disable/Stop/Uninstall controls still work;
see [Windows startup](WINDOWS_STARTUP.md).

## Security / lifecycle

- AudioWorklet captures mono audio only after the user's click and permission.
  Cancel/close or hiding the recording tab releases tracks, closes the AudioContext
  and aborts transcription. Audio ports are disconnected and closed after Stop.
- The existing authenticated companion enforces exact approved origins, Host
  checks, temporary in-memory tokens and restricted CORS. Production permits only
  `https://grove.studyhaven.workers.dev`; localhost:3000 is development opt-in.
- Strict 16 kHz, mono, PCM16 WAV validation; maximum 30 seconds/960044 bytes.
  Audio is piped to stdin and text returned through stdout. No raw audio or
  transcript file is written, no transcript logging, cloud ASR or extra listener.
- The CPU worker uses four threads, no GPU, and exits after each request. A single
  job lock prevents concurrent workers within the shared companion. Cancel kills
  the owned worker and waits for exit before allowing another; retry starts fresh.
  A short-lived Node IPC guard stops the native worker if the companion crashes.
  It has no listener or service. Windows cancellation also closes the audio pipe;
  completion waits for process exit and drains successful output instead of
  depending solely on a fork `close` event that can be omitted after disconnect.
- Shared authenticated recording/speech leases coordinate tabs and browsers.
  Normal close releases them; a crashed client's lease expires within 20 seconds.
  Active voice sessions cannot be evicted by another tab pairing. Closing one
  browser does not shut down the companion or Qwen for another browser.
  Each browser needs its own pairing. Cross-browser playback coordination requires
  both to be paired; same-browser playback also uses BroadcastChannel.
- No model-generated shell, JavaScript, SQL, URL or arbitrary tool call executes.
  Qwen has no mutation endpoint. Only the allowlisted frontend action types run,
  with current-task revalidation, expiry and the existing revision-protected API.
- Ordinary task/plan/focus persistence stays in the existing account/D1 flow.
  Tokens, conversation references, transcripts and proposals remain page memory.

## Removal and troubleshooting

To remove local speech, stop the companion and remove **only this project's**
`.local-speech` directory, then restart. Text, Qwen advice and Grove data remain.
Do not remove LM Studio models or the Grove D1 database.

If recording fails: verify the companion connection, speech setup and Windows
microphone device; press Record again only when you want to record. A denied
permission never falls back to cloud recognition. Another speaking/recording tab
must stop first; after a crash allow up to 20 seconds. For silence/noisy results,
retry a short sentence or edit/type the request. If the model is unavailable,
simple task and timer commands still work. If audio does not start, use Replay,
check the Windows local English voice and output device, or keep text selected.

## Verification scope

`npm run test:voice` covers conversation references, confirmation/expiry, negative
commands, unknown/bulk commands, exact task identity, duplicate/stale revisions,
IST dates, focus lifecycle and time-safe Undo, authentication/origins, leases and
malformed audio. Existing scheduling/Local Coach/startup suites are also retained.
It also checks an interrupted HTTP transcription, duplicate-job rejection and retry.
`npm run test:voice:lifecycle` force-terminates only a newly created synthetic test
companion and verifies both its guard and native worker exit. It does not touch
the enabled startup owner or configuration.

`scripts/check-voice-browser.mjs` launches the actual installed Brave and Opera
executables with isolated profiles and local-only disposable accounts. Its
getUserMedia replacement supplies generated Windows David WAV audio through the
real AudioWorklet → authenticated companion → CPU whisper.cpp pipeline. It also
uses real Qwen at port 1235 and separately injects an unavailable-model failure.
It never grants microphone permission. Local test accounts are removed in finally.
The retained passing Windows browser review used `GROVE_VISIBLE_TESTS=1`, isolated
visible profiles, and the `--mute-audio` launch flag. Opera headless click timing
was unreliable after synthetic capture; visible foreground workflows passed.

The six generated fixture phrases transcribed correctly in 1.04–2.26 seconds in
the final IPC-guarded sequential run. A native-worker resource probe sampled
approximately 212 MiB RAM with unchanged GPU allocation; the guard adds a small
Node process during transcription. These
numbers are measurements of synthetic English clips, not an accent accuracy or
worst-case latency guarantee. The CPU model remains English-only.

Per the user's choice, physical microphone, Indian-accent accuracy, audibility
through laptop speakers and a real spoken human conversation are **not verified**.
Native browser playback events and generated recordings are reported separately.
Live production and real phone hardware tests require a later approved trial.
The approved release is live at 100% traffic. Authentication/D1 bindings and original data were preserved. Physical audio acceptance remains pending; see VOICE_RELEASE.md.
