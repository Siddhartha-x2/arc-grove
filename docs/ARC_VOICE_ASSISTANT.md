# ARC Windows voice assistant

**Status:** 2026-11-05, branch `arc/claude-handoff`. ARC's own process, separate from Grove. It needs no browser
tab, no Grove and no Node companion.

## Run it

```bash
cd arc-python
python -m arc_agent.assistant
```

This starts the tray icon, the global shortcut, and the ARC service if it isn't already running. You start it
yourself: it never adds itself to Windows startup.

- **Shortcut:** Ctrl+Alt+A (configurable). Press it to start a conversation, press again to end it, and press
  while ARC is speaking to stop it.
- **Tray menu (right-click the ARC icon):**
  - status
  - Start/End conversation
  - Listen for "Hey Arc" (opt-in, off by default)
  - Mute microphone
  - Stop speaking
  - Replay last reply
  - Review pending change… (a visible Yes/No dialog)
  - Restart ARC
  - Open settings
  - Quit ARC
- **Settings:** `%LOCALAPPDATA%\ARC\python\assistant.json`. The fields are `wake_word`, `hotkey`, `inactivity_s`,
  `silence_ms`, `sensitivity`, `voice` (for example "Zira"), `rate`, `speak` and `start_service`. Choose
  Restart ARC after editing.
- **Push-to-talk console** (the earlier P5 client): `python -m arc_agent.voice_client`.

## The ARC window

**Built with React 19, Tailwind 4, Vite and motion** (source in `arc-python/ui-app`, rebuilt with `npm run build`, output committed in `arc_agent/ui`). The orb is drawn on canvas with a 48-strand silk ribbon, and Inter is bundled locally (no font CDN).

**Design (2026-11-05):** black and gold. It has:
- a left nav: Chat, Memory, Actions, Integrations, Skills, Settings, plus an "ARC Online" status card
- a greeting ("Good evening, <your name>", with the name set in Settings)
- a glass orb with a gold rim and a flowing silk ribbon that reacts to your voice
- a Listening · Thinking · Working · Speaking step row
- a pill composer and quick actions: Plan my day, Focus me, Explain a file, Study with me, and more
- a right rail: live clock and local model, Connected Systems, Next in Grove, and Suggestions built from your real tasks

There is no weather card (ARC has no weather source and stays offline), and a system is shown as connected only
when ARC really reaches it. Actions lists waiting and recent changes, with Undo. Skills lists what ARC can do
("Reads" or "Asks first").


**Open ARC window** in the tray (or a left-click on the icon) opens ARC's own window, an app-style window in
Edge, Brave or Chrome served by ARC on 127.0.0.1. It needs no Grove and no internet.

- **Orb:** shows ARC's state live: ready, listening, hearing you, thinking, speaking, muted. It reacts to your
  voice level while you talk, and steps back into a compact header once a conversation starts.
- **Chat:** typed and spoken turns, including turns from the hands-free assistant (marked "spoken"). The
  conversation from this ARC run is restored when the window reloads.
- **Approval cards:** what will change, before → after, with **Approve**, **Reject** and, once applied, **Undo**.
  Approving here counts as the visible confirmation deletions need. A change approved in the window also
  ends the spoken question about it.
- **Talk:** tap the orb, the mic button or **Space** to start and tap again to send, or hold and release.
  **Esc** stops speaking. Replies can be spoken with ARC's Windows voice (toggle in the top bar).
- **Side panel:**
  - Today: Brief me, and changes waiting for you.
  - Connections: the model and each app's status.
  - Memory: browse and forget.
  - Settings: voice, speed, time zone, day hours, focus length, daily briefing.

**Using it (UX, 2026-11-05):**
- **Command palette:** **Ctrl+K** or **/**. Typed text goes to ARC on Enter, unless a command's name starts with
  it; then that command runs. Groups: Actions (new chat, talk, review changes, stop speaking, spoken replies,
  Ambient mode), Ask (the slash commands, "What should I focus on next?") and Go to (every view).
- **Slash commands in the box:** `/today`, `/tasks`, `/schedule`, `/focus`, `/memory`, picked with arrows and Tab.
- **Decision dock:** a change waiting for you sits above the message box. **Y** approves, **N** rejects.
- **Undo bar:** after an approval, 8 seconds with a countdown ring. **U** undoes.
- **Today on your Clock:** a timeline in the right rail with a "now" line. Clicking a block fills "Move my X to …".
- **Time-aware first action:** Plan my day (morning), What's next? (afternoon), Wrap up my day (night).
- **Message actions on hover:** copy; for your turns, edit and resend; for ARC's, say again and remember.
- **New chat** in the header once a conversation starts.

**Ambient mode:** after a few idle minutes (Settings → Ambient mode: never, 1, 2, 5, 10 or 30 min; default 2),
the window becomes a desk display:
- the orb inside a ring of your day (Clock blocks in gold, finished ones grey, a pink "now" dot)
- a big clock and the date
- what's now (with a progress bar and the time left) or next
- ARC's last reply for 90 s
- chips for waiting changes and due tasks

Any key or click wakes it. The key is swallowed, so it can't approve anything; **Space** wakes straight into
talking. It never starts while ARC is listening, thinking, working or speaking, while the palette is open, or
while you have an unsent draft. It drifts slowly against burn-in, dims after 15 minutes and scales to short
windows. Also in the palette as "Ambient mode". The setting is kept in the window's local storage only.

**Security:**
- **Sign-in:** the tray asks ARC for a one-time code (valid 60 s, single use) and opens `…/ui#code=…`. The page
  exchanges the code for a window session kept only in memory, then removes the code from the address bar.
- **Origin rules:** window sessions are accepted only from ARC's own origin, also checked with Fetch Metadata.
  Every other website stays refused, and the control token never works from a browser.
- **Window limits:** a window session can't shut ARC down, mint codes, or change keys, connectors, folders,
  apps or repositories. Those stay in the tray and the command line.
- **Page:** served with a strict Content-Security-Policy (no inline or remote scripts, styles or fonts), no
  framing and `nosniff`. All text from ARC, Grove or memory is inserted as text, never as HTML.
- **Microphone:** in-window push-to-talk uses the browser's microphone permission, and only while you hold to
  talk.

## How it works

1. **Microphone** (`voice/mic.py`): Windows winmm through ctypes. The device is open only while ARC is listening:
   during a conversation, or while "Hey Arc" listening is on and not muted. Audio stays in memory and is never
   written to disk. When the process ends or crashes, Windows releases the device.
2. **Voice activity detection** (`voice/vad.py`): an adaptive energy detector.
   - It calibrates on 300 ms of room noise.
   - An utterance starts after 90 ms above the noise floor and keeps a 300 ms pre-roll.
   - Short pauses are tolerated, and the utterance ends after `silence_ms` (default 800 ms) of quiet.
   - Sounds under 300 ms are dropped, utterances are capped at 15 s, and a constant sound such as a fan
     raises the noise floor.
   - `sensitivity` (0–1) sets how much louder than the room speech must be.
3. **"Hey Arc"**: each utterance heard while listening is transcribed locally by whisper.cpp, prompted with
   "Voice commands for an assistant named Arc.". ARC wakes if the text starts with "Hey Arc" (or "Hey Ark",
   "Hi Arc" and similar).
   - This is **not a trained wake-word model**. It costs one local transcription per utterance heard, and nothing
     while the room is quiet.
   - "Hey Arc, <request>" in one breath works.
   - Other speech is ignored and not kept.
4. **Conversation** (`voice/conversation.py`): half-duplex.
   - While ARC is thinking or speaking, microphone audio is discarded, plus a 450 ms guard afterwards, so ARC
     never hears itself.
   - Follow-ups share one ARC session.
   - A conversation ends after `inactivity_s` (default 20 s) of silence, or on "go to sleep" or "goodbye".
   - "Stop" or "cancel" drops the pending change.
5. **Confirmation**: a spoken "yes" applies only to the single proposal ARC just read out. "No" rejects it, and
   anything else (for example "change it to eight") replaces it.
   - The **ARC service** decides what voice may confirm (`VOICE_CONFIRMABLE`): create, reschedule, priority,
     complete, Clock block, remember, open an allowlisted app.
   - **Deletions and Clock removals** are refused by voice. They need the tray's visible Review dialog.
   - A spoken yes is not authentication. It only works inside a session you started on this PC.
6. **Speech** (`voice/windows_speech.py` + `.ps1`): Windows' built-in English voices (David, Zira on this PC), with
   configurable voice and rate. One reply at a time; a new reply or Stop interrupts. Replay is in the tray. No
   browser is involved.
7. **Grove**: only through the scoped connector API. All 15 earlier connector checks pass, plus the voice flow.
   ARC keeps working when Grove is disconnected or down.

## Who owns the microphone (ARC and Grove)

The ARC assistant opens the microphone only while it listens. Grove's browser voice ("Talk to Grove", served by
the Node companion on 43177) is a separate, push-to-talk feature in the browser, and neither one starts the
other. Windows lets both capture at the same time. ARC only acts on speech addressed to it: it needs "Hey Arc"
or a conversation you started. To avoid ARC hearing what you say to Grove, use **Mute microphone** in ARC's tray
(or leave "Hey Arc" off) while talking to Grove. ARC never speaks through the browser, so there are no duplicate
spoken replies.

## Wake-word research (nothing installed)

- **openWakeWord:** needs onnxruntime and numpy and ships no "Hey Arc" model. A custom model needs a
  training pipeline (synthetic speech generation and training).
- **Silero VAD:** needs onnxruntime or torch plus a model download.
- **whisper.cpp:** has built-in VAD (`--vad`), but it needs a separate Silero ggml model file.

None of these were downloaded. The current design works with what is already on this PC. A trained "Hey Arc"
model and Silero VAD are the upgrade path. Each needs your approval for the download, and real-microphone
testing.

## Measured on this PC (2026-11-05)

These come from `python tools/measure_voice.py --seconds 60 --real-model` on an Intel Core Ultra 9 275HX
(24 threads), with no microphone and no speakers:

| Measure | Result |
|---|---|
| "Hey Arc" listening on room noise (detector only) | 1.2% of one core (0.05% of the machine), about 42 MB process memory, no growth over 62 s |
| Transcription of a 3 s phrase (whisper.cpp base.en, CPU, 4 threads) | 0.76–0.88 s |
| One ARC turn with real Qwen3.5 9B | 3.1 s |
| Windows speech start (silent synthesis) | 0.41 s |
| End of speech → first spoken word | about 4.3 s |
| Live voice flow (16 turns), means | transcription 0.89 s, ARC/Qwen 2.77 s, speech 0.58 s |

The listening figures come from a synthetic source that delivers frames in real time, not a real microphone.
The speech figures come from silent synthesis, not speaker playback.

## Tests

- **Offline suite:** `npm run test:arc:python`. Covers the detector, wake phrase, conversation controller (yes/no
  binding, edits, stop, sleep, timeout, echo guard, mute, microphone errors), tray (real Win32 icon, menu, state
  icons, shortcut press and conflict), assistant flow (on-screen approval for a delete) and service start/stop.
- **Synthetic speech pipeline:** Windows voices synthesize "Hey Arc" and the commands into memory. The audio goes
  through the detector, real whisper.cpp, the ARC service and a fake Grove (in the offline suite when whisper.cpp
  is present).
- **Acceptance flow:** with `npx vinext dev --port 3000` running, use
  `ARC_REAL_MODEL=1 ARC_GROVE_TEST_ORIGIN=http://localhost:3000 python -m unittest tests.test_live_grove`. This is
  synthetic speech at live timing, real whisper.cpp, real Qwen and a real local Grove.
- **Not yet verified:** a human voice through the real microphone, playback through the speakers, the tray
  clicked by a person, and the shortcut pressed from inside VS Code or a browser. These need you at the PC.
