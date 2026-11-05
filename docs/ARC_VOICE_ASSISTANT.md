# ARC Windows voice assistant

**Status:** 2026-11-05, branch `arc/claude-handoff`. ARC's own process, separate from Grove. It needs no browser
tab, no Grove and no Node companion.

## Run it

```bash
cd arc-python
python -m arc_agent.assistant
```

This starts the tray icon, the global shortcut, and the ARC service if it isn't already running. On Windows 11 a new tray icon starts hidden behind the **^** next to the clock: to keep it
visible, turn on **ARC** (python) under Settings → Personalization → Taskbar → Other system tray icons. At sign-in,
if the taskbar isn't ready yet, ARC keeps trying to add its icon every 2 s for up to 2 minutes. You start it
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
- **Settings:** `%USERPROFILE%\ARC\assistant.json` (tray → Open settings opens it). The fields are `wake_word`, `hotkey`, `inactivity_s`,
  `silence_ms`, `sensitivity`, `voice` (for example "Zira"), `rate`, `speak` and `start_service`. Choose
  Restart ARC after editing.
- **Push-to-talk console** (the earlier P5 client): `python -m arc_agent.voice_client`.

**Real-device acceptance:** the owner's hands-on checklist (tray, hotkey, microphone indicator, follow-ups, voice
confirm, on-screen delete, stop, mute, inactivity, optional Hey Arc) is in
[ARC_P7_CUTOVER.md](ARC_P7_CUTOVER.md#6-owners-real-device-voice-acceptance-checklist). Automated tests use
synthetic speech only.

## The ARC window: "Intelligence Layer" (Noir, 2026-11-05)

Built from the owner's design concept: **Noir · Instrument Serif + Manrope**. The source is in
`arc-python/ui-app` (React 19, Tailwind 4, Vite, motion), and the build is in `arc_agent/ui`, which is committed so
running ARC never needs npm. Open it from the tray (**Open ARC window**, or a left-click on the icon), or with
`python -m arc_agent.cli window`.

- **Top bar:**
  - ARC, and the local model ("Qwen3.5 9B · on this PC").
  - **Aa** buttons for three text sizes.
  - Three accent swatches: **Dawn** (copper, default), **Amber** and **Ember**. The planet, buttons and lines all
    follow the swatch.
  - Your initial.
- **Rail:** Home, Memory, Connections, Activity.
- **Home:**
  - "Good evening, *name*." with live date and time, and status chips: Grove, LM Studio, Mic (hollow = closed,
    pulsing = listening), Calendar.
  - **The planet:** a copper sphere with a tilted ring, an orbit with four moons, stars, and a voice wave. The
    ring glows with your voice while listening, the moons speed up while ARC thinks or works, and the planet
    pulses while it speaks. Tap or hold it to talk.
  - **Phase line:** *Ready* / *Listening* / *Thinking* / *Working* / *Speaking*, with a diamond that moves along it.
  - **Brief card:** before you say anything, it's a brief written from real data only, for example "Evening brief:
    2 Grove tasks left today and Lab session at 21:37. Calendar isn't connected…", with action chips. After you
    ask, it shows ARC's reply, approval cards (**Approve** / **Reject**, and whether voice is allowed) and
    **Undo**. "Earlier" shows the rest of the conversation.
- **Right column:**
  - **Up next:** Clock blocks still ahead, then tasks due today with no time, each with **Move**, which pre-fills
    the request.
  - **Memory:** a constellation of what ARC remembers (hover a star to read it), and **Wants to remember** with
    **Save** / **Skip** for a waiting memory proposal.
  - **Activity:** approved changes, refusals, reported failures and notifications, from the new read-only
    `/v1/activity`. It never shows your words.
- **Composer:** a mic button (tap to start and again to send, or hold and release; Space works too), a live level
  meter, the message box, and **Reset** for a new conversation. `/` focuses the box and Esc stops speaking.
- **Pages:** Memory (grouped by kind, with Forget), Connections (states, plus the command line to connect each
  one), Activity (the full list).
- **Phone width:** the layout stacks, the rail becomes a bottom bar, there's no sideways scroll, and Move and
  Forget stay visible on touch.

**Refinements (2026-11-05, owner feedback on a 2000 px laptop screen):**
- **Fits large screens:** type and spacing scale with the screen, and the right column fills the hero's height.
- **The ARC mark:** a copper planet with a crossing ring, drawn by `arc_agent/brand.py`. It is the window,
  taskbar and title-bar icon (ICO/PNG/SVG) and the tray icon, at the system's icon size, with a coloured status
  dot.
- **Profile menu (avatar):** set your name, toggle spoken replies, see the shortcuts.
- **Empty states:** prompts instead of blanks.
- **Other polish:** round memory stars, a calm mic chip, and an active marker on the rail.

**Security is unchanged:**
- **Sign-in:** a one-time code from the tray. The window session is kept in memory only.
- **Origin rules:** same origin only; the control token never works from a browser.
- **Page:** the strict CSP. Fonts are bundled locally, nothing is fetched from another host, and nothing is
  inserted as HTML.
- **Window limits:** a window session still can't change keys, connectors, folders, apps, screen reading or
  shutdown.
- **ARC doesn't need the window:** with it removed, every core path still works (`test_p7.test_l_window_is_optional`).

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
     complete, Clock block, remember, open an allowlisted app, and (P9) set a reminder, start a watcher, run a
     saved routine, start a focus session, press a media key, set the morning/evening notification time.
   - **Deletions and Clock removals** are refused by voice. They need the tray's visible Review dialog. So are
     whole-plan bundles, cancelling a reminder, and saving or deleting a routine.
   - **Notifications** from reminders and watchers appear as tray toasts. They are spoken only if you turn on
     tray → Speak notifications (off by default), and never during a conversation or while muted.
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
