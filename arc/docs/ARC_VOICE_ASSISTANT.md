# ARC Windows voice assistant

**Status:** 2026-11-05, branch `arc/claude-handoff`. ARC's own process, separate from Grove. It needs no browser
tab, no Grove and no Node companion.

## Run it

```bash
cd arc/python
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
`arc/python/ui-app` (React 19, Tailwind 4, Vite, motion), and the build is in `arc_agent/ui`, which is committed so
running ARC never needs npm. Open it from the tray (**Open ARC window**, or a left-click on the icon), or with
`python -m arc_agent.cli window`.

**Workspace redesign (2026-11-05, owner feedback: "looks like a demo dashboard", sized for a 2560×1600 laptop
at 150%):** the window is now a working dashboard rather than a showcase. It opens maximized.
- **Sidebar:** the ARC mark, **Today / Memory / Connections / Activity** (with the approval count and the number
  of memories), a **System** list (local model, Grove, Calendar, microphone, each with a state dot) and your
  profile at the bottom. The profile menu holds your name, the accent (Dawn, Amber or Ember), the text size,
  spoken replies and the shortcuts.
- **Today:**
  - **Header:** "Good evening, *name*.", the live date and time, and ARC's presence: the mark with a ring that
    breathes while ARC listens, thinks, works or speaks.
  - **Four tiles from real data:** Due today (with the number that are high priority), Overdue, what's on your
    Clock now or next, and Needs your approval. Each tile jumps to its panel. With no Grove they show "—",
    never a guess.
  - **Assistant:** a proper conversation thread. ARC opens with a note written from real data only (tasks due,
    overdue, the Clock, and one thing to start with) and suggested asks. Your messages sit on the right, ARC's on
    the left, and proposals appear inline with **Approve** / **Reject** and then **Undo**. The composer at the bottom
    has the mic (tap, or hold and release; Space works too), a growing text box (Enter sends, Shift+Enter adds a
    line) and **Stop** while ARC speaks.
  - **Right column:**
    - **Needs your approval**, shown only when something is waiting.
    - **Today's schedule**, a timeline strip of your Clock with a now marker, then the blocks. **Now** shows on the
      current one, and finished ones are dimmed.
    - **Tasks**: due and overdue, then **Coming up**, with priority badges and the subject. The tick button asks to
      complete the task, and the arrow pre-fills a move. Both still go through approval.
    - **Reminders**, from `/v1/proactive` (read-only), with **Cancel**, which pre-fills the request.
    - **Memory**: the latest four memories.
    - **Recent activity**.
- **Pages:**
  - **Memory:** search, cards grouped by kind, and a two-step **Forget**.
  - **Connections:** each service with what it can do, a state badge, and the command to connect it.
  - **Activity:** grouped by day.
- **Ink and steel (2026-11-06, the owner's pick from eight concepts):** the conversation area is an ink-wash
  painting. A lone swordsman in a straw hat stands on a cliff under a copper moon with a brushed ring (ARC's
  planet). Around him are layered mountains fading into drifting mist, an old pine and falling leaves, and ARC's
  red seal sits in the corner.
  - **Ready:** calm wind.
  - **Listening:** the wind rises with your voice.
  - **Thinking or working:** brush strokes paint themselves across the sky and the mist speeds up.
  - **Answer arrives:** he draws his blade, and one copper brush slash cuts across the scene and scatters the leaves.
  - **Offline:** the painting dims.

  It fills the empty conversation and stays as a dimmed backdrop behind messages, so the reactions are always
  visible. It's drawn in code (`ui-app/src/components/Scene.tsx`) and is still under reduced motion. It replaces
  the earlier "Arcane orbit" planet-and-swords scene, which is in git history.
- **Scene picker (2026-11-06):** choose the conversation scene from the Assistant panel's header (a menu, plus
  a shuffle button that steps to the next scene) or under Preferences → Scene. The options are **Ink and steel**
  (default), **Arcane orbit** (the planet, magic circle and orbiting katana and runeblades) and **Off**. The choice
  is remembered in this window's browser storage, and scenes cross-fade when you switch. Scenes live in
  `ui-app/src/components/scenes/`; adding one to `scenes/index.ts` adds it to both pickers.
- **Six more scenes (2026-11-06, from the owner's cultivation-fantasy references).** Each is an original take, not
  a copy, built on a shared engine (`scenes/engine.ts`). The engine handles sizing, the frame loop, ARC's state,
  reduced motion and dimming when ARC is offline, and has a shared dragon painter.
  - **Ten thousand swords:** under a storm-blue vortex, a summoning circle holds a great sword over a floating
    figure, ringed by a host of blades.
    - Thinking: the blades turn and aim.
    - Answer: the great sword drops in a column of light.
  - **Heaven-splitting sword:** a storm painted live by brush strokes that pour out of a split of light holding a
    sword. A figure with teal ribbons rises in the light.
    - Your voice lifts the ribbons.
    - Answer: light floods the split.
  - **Twin dragons:** a silver dragon and a gold dragon chase a flaming pearl over gold-edged cloud scrolls.
    - Thinking: the chase speeds up.
    - Answer: both dragons close in on the pearl in a burst of light.
  - **Silver dragon, golden flame:** a silver dragon coils round a dark moon while golden flame climbs its eclipse
    edge.
    - Thinking: the flame grows.
    - Answer: a clash of sparks.
  - **Celestial seal:** a blue-and-gold seal seen from above, with rings turning against each other, four jade discs
    orbiting a figure of light, and golden spirit-serpents circling the rim.
    - Answer: the discs light up one after another.
  - **Void orb:** a dark orb holding a turning galaxy, wrapped in gold, rose and cyan ribbons, with lightning at its
    rim and light from a high window.
    - Your voice makes the lightning crackle.
    - Answer: a shockwave.
- **Your art, brought to life (2026-11-06).** Code-drawn scenes can't match hand-painted art, so ARC can animate
  the owner's own paintings and video loops. Put `.jpg`, `.png`, `.webp`, `.mp4` or `.webm` files in
  `%USERPROFILE%\ARC\scenes` (ARC creates it with a README) and they appear under **Your art** in the scene menu.
  - **Effects:** ARC adds a slow zoom and pointer parallax for depth, then layers effects chosen from the file
    name: mist, motes, embers, petals, snow, light rays, lightning and a glow at the focus.
  - **Reactions:** your voice calls lightning and swells the glow, thinking brightens the light, and an answer
    sends a flash and a ring of light from the focus.
  - **Tuning:** an optional sidecar `<name>.json` sets `effects`, `focus`, `tone` and `name`.
  - **Safety:** files are listed and served only from that folder (plain names, image and video types, 300 MB
    limit) through `/v1/scenes` and `/v1/scenes/file/<name>`. Both need a window session or the control token.
    The window loads them as `blob:` URLs, the only change to its content security policy.
  - **Art rights:** use art you are allowed to use.
- **Dragon painter rebuilt (`scenes/dragon.ts`):**
  - **Body:** shaded like a cylinder, textured with rows of overlapping scales and plated belly scales that flow
    along the spine, with a rim of light and specular glints that travel down the scales.
  - **Body parts:** a translucent dorsal fin, four legs with talons and a tail frond.
  - **Head:** antler horns, a flowing mane and beard, an opening jaw with teeth, nostril and cheek plates, a
    glowing slit-pupil eye and long whiskers.
  - **Trail:** a mist trail.

  Twin dragons and Silver dragon, golden flame also gained painted nebula skies, made from a shared tileable cloud
  texture, and the golden fire is now layered rising noise in a soft flame shape.

- **ARC 2: assistant-first redesign (2026-11-08).** The window is centred on the assistant, not on a dashboard.
  - **Presence core (`ui-app/src/components/Core.tsx`):** a WebGL glass core of warm light with no libraries. It
    has domain-warped filaments inside, a fresnel rim, fine orbital rings with travelling nodes and a soft halo.
    Each state has its own eased motion:

    | State | Motion |
    |---|---|
    | Ready | Breathing |
    | Listening | The rim ripples with your voice |
    | Thinking | The filaments quicken and nodes orbit |
    | Speaking | Waves leave the rim |
    | Pending approval | A dashed amber ring |
    | Executing | A sweeping arc |
    | Success | An expanding ring |
    | Error or offline | Colour drains and a red rim appears |

    It renders at a capped resolution, pauses when hidden or off-screen, follows reduced motion and has a canvas
    fallback. The store derives these states from ARC's phase, waiting approvals and the outcome of the last
    action.
  - **Stage:** when idle, the core, greeting, live state and suggestions fill the stage. Once a conversation
    starts, the core shrinks into the header with the state beside it. The thread has inline approval cards (key
    facts, Approve/Reject with a working state, then a result line with Undo), and the composer has focus glow, a
    mic state and a busy send button.
  - **Context rail:**
    - Needs your approval: shown first and highlighted, up to three, with how many more are waiting.
    - Context: a compact card for what's on your Clock, what's due and reminders. Grove stays the planner.
    - Memory: colour-tagged by kind.
    - Activity: a timeline.
    - Connections: status chips.
  - **Gone:** the stat tiles and the schedule and task columns. The sidebar names the home view **Assistant**, and
    its system list is one status line.
  - **Backdrops:** the illustrated scenes are optional backdrops, and the default is **No backdrop**, just the
    presence.
  - **Visual system:** graphite surfaces, hairline borders with a soft top highlight, warm gold accents, uppercase
    card labels, skeleton loading, and consistent hover, focus, press and disabled states.
- **Taskbar icon:** Edge gives `--app` windows a placeholder letter icon. When ARC opens its window,
  `arc_agent/assistant/window_icon.py` sets ARC's mark as the window icon and gives the window its own taskbar
  identity (`ARC.PersonalAssistant.Window`) with the same icon and a relaunch command. It only touches windows
  titled "ARC" that show ARC's local page.
- **Gone:** the large planet canvas, the phase line, the memory constellation and the top-bar controls. The
  overview endpoint now also reports `sources` (ready / unavailable / not-connected), `later` tasks and each
  task's subject, so the window can say a source failed instead of showing an empty list.
- **Phone width:** one column, a bottom navigation bar, and no sideways scroll.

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

- **Offline suite:** `npm --prefix arc/node run test:python`. Covers the detector, wake phrase, conversation controller (yes/no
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
