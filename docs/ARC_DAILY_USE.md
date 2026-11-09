# Using ARC every day

ARC starts when you sign in. Its icon sits by the clock: click **^** if you don't see it, and pin it in Settings →
Personalization → Taskbar → Other system tray icons.

**The ARC window:** right-click the tray icon → Open ARC window, or left-click the icon. It opens maximized on
**Today**: tiles for due, overdue, your Clock and approvals; the conversation with ARC; and your schedule, tasks,
reminders, memory and activity on the right. Your name at the bottom left opens preferences (name, accent, text
size, spoken replies).

You can talk to ARC in three ways:
- **Ctrl+Alt+A:** talk, then press it again to end.
- **Tray icon:** right-click for the menu.
- **Typing:** `python -m arc_agent.cli "your request"` in `arc-python\`.

Anything that changes something is shown to you first and waits for **confirm** or **reject**. Simple changes can be
confirmed by saying "yes"; deleting things needs a click on screen. Most changes can be undone.

## A normal day

| When | Say | What ARC does |
|---|---|---|
| Morning | "Brief me" / "What's my plan today?" | Your deadlines, Grove Clock, focus time and a suggested next step. |
| Once | "Brief me every morning at 8" | Sends that briefing as a notification every morning, after you approve it. |
| Planning | "What should I work on today?" | Ranks your tasks by deadline, priority and your goals, fits them into your free time, and says why. |
| | "What if I only have one hour?" / "why?" | Re-plans for that time, or explains its choices. |
| | "Block my whole plan" | Puts every step on your Clock in one approval. One Undo removes them all. |
| Working | "Start a 25-minute focus on DSA" | Blocks the time on your Clock and tells you when to take a break. "Stop focus" ends it. |
| | "Start my study setup" | Runs a routine you saved, for example opening VS Code and blocking focus time. |
| | "Pause the music" / "Next song" / "Turn it down" | Media keys for any player. |
| | "What's on my screen?" / "Read this error" | Looks at your screen, only if you turned screen reading on. |
| Quick answers | "What's 18% of 3500?" / "5 km in miles" / "Time in Tokyo?" / "Days until Dec 25?" / "How's my battery?" | Computed exactly on your PC, never guessed. Works even when the model is offline. |
| Reminders | "Remind me to call mom at 7 pm" / "in 20 minutes" | A tray notification at that time. Quiet hours (22:30–07:00) hold notifications until morning. |
| | "Tell me when a task becomes overdue" / "Every morning tell me what's due" | Watchers that notify you. "What are my reminders?" lists them, "Cancel the reminder about mom" removes one. |
| Evening | "Let's wrap up my day" | What's still open, tomorrow's deadlines, what you did. Offers to move one unfinished task to tomorrow. |
| Once | "Wrap up every evening at 9:30" | Sends the wrap-up as a notification every evening. |
| Weekly | "Give me my weekly review" | The week ahead, overdue tasks, focus against your goal, goals with no next step. |
| Anytime | "What am I falling behind on?" / "Summarize my projects" / "What changed since last time?" | Grounded summaries from Grove, memory and ARC's own log. |

## Memory: what ARC knows about you

- **Saving:** "Remember that my exam is on Friday" saves it after you approve. If you mention something lasting,
  like "I usually study late in the evening", ARC offers to remember it but never saves without asking.
- **Recalling:** "Do you remember anything about my exam?" works by meaning, not just matching words.
- **Correcting:** "Actually my exam is on Monday" replaces the old version.
- **Forgetting:** "Forget my exam" deletes it.
- **I want to…:** "I want to get better at backend development" gives you milestones and first steps, clearly
  marked as a suggestion, and asks what it doesn't know.

## Turning things on and off

Run these from `arc-python\`:

| What | Command |
|---|---|
| Screen reading (off by default) | `python -m arc_agent.cli screen-reading on` (or `off`) |
| Read notifications aloud (off by default) | Tray menu → **Speak notifications** |
| "Hey Arc" hands-free (off by default) | Tray menu → **Listen for "Hey Arc"** |
| Quiet hours | `python -m arc_agent.cli quiet-hours 22:30 07:00` |
| See reminders, watchers, quiet hours | `python -m arc_agent.cli reminders` |
| Morning briefing / evening wrap-up off | "Turn off the morning briefing" / "Turn off the evening wrap-up" |
| Is everything healthy? | `python -m arc_agent.cli doctor` |
| Start at sign-in on/off | `python -m arc_agent.cutover startup install --yes` / `startup remove --yes` |

## If something's off

- **No icon:** click **^** by the clock. If ARC isn't running, start it with `pythonw -m arc_agent.assistant` in
  `arc-python\`.
- **"My local model is offline":** start LM Studio with Qwen3.5 9B loaded. Quick answers, tasks, reviews and
  reminders still work meanwhile.
- **"Grove is unavailable":** start your local Grove (`npx.cmd vinext dev --port 3000` in the project folder), or
  wait for the deployed Grove update.
- **Anything else:** run `python -m arc_agent.cli doctor`. It says exactly what's wrong without printing secrets.


## Files and apps (set up 2026-11-06 with the owner's permission)

- **Shared folders (read and search):** Downloads, Desktop, Documents and Videos. ARC reads only small text
  files, never secret-looking ones (`.env`, keys, passwords, tokens, `secrets` folders), and skips tool folders such
  as `node_modules`. Manage them with `python -m arc_agent.cli folders | files-allow <folder> | files-deny <folder>`.
- **Apps it can open:** VS Code, Brave, Opera, Notepad, Calculator, File Explorer, Chrome, Edge, Excel, PowerPoint,
  OneNote, Notion, Cursor, IntelliJ IDEA, Git Bash, pgAdmin, Task Manager, Riot Client and VALORANT. VALORANT has
  fixed launch options stored in `apps.json`; the model can never add options.
- **Screen:** on, and only when you ask ("what's on my screen?"). ARC never looks in the background.
- **What you can ask (each one is previewed and needs your approval):**
  - "open my DBMS notes" or "show the Sem 5 folder": opens it in its app or in File Explorer. ARC never opens
    programs or scripts.
  - "move the OS assignment into Documents/Sem 5": the folder is created if needed. ARC never overwrites anything,
    and Undo puts it back.
  - "rename untitled.docx to DBMS notes": the extension is kept, and Undo is available.
  - "tidy my downloads": sorts loose files into PDFs, Images, Videos, Audio, Documents, Archives, Installers, Code
    and Other. Files from the last 10 minutes and unfinished downloads are left alone, and Undo puts everything back.
  - "close Chrome": closes it as clicking X would, so it still asks to save. Undo reopens it.
- Opening files and closing apps can be approved by voice. Moving, renaming and tidying need a click on screen.
  ARC never deletes files.

**Finding files without the exact name (2026-11-08).** Ask the way you'd ask a person:
- **Loose names:** related words ("resume" finds a CV), partial words, small typos, names written together
  (`myResume_v2`), Roman numerals ("unit 3" finds "UNIT-III"), number words and initials ("fifth normal form" finds
  `5NF.pdf`), and abbreviations ("2 mark answers" finds `2M ANS`).
- **What documents say and mean:** ARC keeps a private index on this PC
  (`%USERPROFILE%\ARC\file_index.sqlite3`) of the text in your PDFs, Word, PowerPoint, OpenDocument, RTF and text
  files, so "notes about pipelining" finds the right unit PDF or slides. It searches by meaning with the local
  embedding model, and still works by keywords when LM Studio is off.
- **Honest answers:** when nothing clearly matches, ARC says so and lists the closest files. When several fit, it
  asks which one.
- **Summaries:** ARC can summarise PDFs, Word and PowerPoint files now, not only text files. Scanned PDFs have no
  text, so ARC offers to open them instead.
- **The index:** it covers only the shared folders and follows the same rules as reading (no secret-looking files,
  no tool folders, no project docs inside code repos). It refreshes every 20 minutes and forgets files that are
  deleted or unshared.

## Weather and news in your briefing (2026-11-08, off until you set them)

```bash
python -m arc_agent.cli weather-set "Hyderabad, India"
```
```bash
python -m arc_agent.cli news-add https://feeds.bbci.co.uk/news/rss.xml
```
- The morning briefing then includes today's weather and up to four headlines. You can also ask "what's the weather?"
  or "any news?". Weather comes from Open-Meteo (no account needed). ARC looks the place name up once, and after that
  sends only its coordinates.
- **News:** up to 6 feeds you add, RSS or Atom over https. ARC refuses links to this PC or your home network, links
  with passwords in them, and feeds that use XML tricks. It keeps only headline titles, which are shown and never
  acted on.
- **Turn off:** `weather-off`, `news-remove <link>`. `weather` and `news` show what's set. Nothing is fetched until
  you set something.

## Habits and streaks (2026-11-09)

Say "track a habit of reading every day" or "gym 4 times a week", then "I went to the gym" or "did my reading
yesterday".
- **You approve each change.** Starting a habit, checking one off and stopping one each need a confirm, and each
  can be undone. You can confirm a check-off with your voice.
- **Progress:** "how are my habits?" or "what's my gym streak?". Daily habits show a streak of days. Weekly ones
  show this week's count against the goal and a streak of weeks that met it.
- **Briefing:** each morning it lists the habits still open today.
- **Stopping a habit** removes its check-ins too. Undo brings the habit and its history back.
- **Stays on this PC:** everything is in `%USERPROFILE%\ARC\habits.json`.

## Tracking what you spend (2026-11-09)

Say "I spent 250 on lunch", "paid ₹80 for an auto", "1200 on groceries yesterday", or several at once: "spent 100 on
chai, 40 on samosa and 300 on a movie".
- **You approve each entry.** ARC shows the amount, what it was for, the category and the day, and you confirm it
  (by voice too). Undo removes it. Vague amounts ("3 or 4 hundred") get a question instead of a guess.
- **Totals:** "how much did I spend this week?", "…on food this month?", "…last month?". You get the total,
  totals by category and the biggest expense.
- **Budget:** "set my monthly budget to 8000" (or "remove my budget"). The briefing mentions it only once 80% of
  the month's budget is used.
- **Fixing mistakes:** "delete the auto expense" or "remove my last expense". You approve it, and undo puts it back.
- **Only a record:** ARC never touches a bank or moves money. Everything stays in `%USERPROFILE%\ARC\money.json`.

## How your laptop is doing (2026-11-09)

Ask "how's my laptop doing?", "why is my PC slow?" or "how much storage is left?".
- **What ARC reports:** CPU use, memory, free space on the system drive, battery (charging or not), how long it's
  been on, whether the internet works, and the three apps using the most CPU and the most memory.
- **The briefing** mentions the laptop only when something needs attention: under 10 GB (or 8%) free, battery at 20%
  or less and unplugged, memory over 92% full, not restarted for a week, or no internet.
- **Read-only:** built-in Windows functions only. ARC never closes or changes anything; to close an app, ask
  ("close Chrome") and approve it.

## Study quizzes from your notes (2026-11-09)

Say "quiz me on normalization from my DBMS notes", "test me on deadlocks" or "quiz me on my mistakes".
- **Questions from your notes:** ARC writes 5 short questions using only passages from your shared notes, shows
  which files they came from (as cards you can open), and asks them one at a time.
- **Answer in your own words.** Grading is lenient about wording. Say "hint" (a hinted correct answer counts half),
  "skip", "repeat" or "stop quiz". A wrong answer shows the right one and the file it's from.
- **Asking something else** ("what's the weather?") pauses the quiz. Say "continue quiz" to go back.
- **Progress:** "how am I doing?" lists each topic's last score and when to revise it. Weak scores are due now, and
  good ones come back after 1, 3, 7, 14 and then 30 days. Missed questions are kept for "quiz me on my mistakes",
  and answering one right removes it.
- **Private:** ARC only reads your notes, and progress stays in `%USERPROFILE%\ARC\study.json` (questions,
  answers and scores, not your notes).

## Searching the web (2026-11-08, on)

Say "search the web for …", "look up … online" or "what's the latest on …". ARC searches DuckDuckGo (or Wikipedia),
reads the top pages and answers with numbered sources and their links.
- **Only when you ask in so many words** (search, look up, online, internet, web, Google, Wikipedia, latest). A
  question like "when is my exam?" never goes to the internet, even if the model picks the wrong tool.
- **Safe pages:** only public https pages are read. Redirects are checked again, and so are links that turn out to
  point at this PC or your network. Downloads are skipped, and scripts and menus are removed.
- **Untrusted pages:** the local model is told to ignore anything in a page that tries to change its task.
- **Turn off:** `python -m arc_agent.cli web-search off` (and `on` again).

## If the window was slow to open (fixed 2026-11-08)

ARC used to wait up to about 17 seconds when Grove wasn't running, because each refused connection to
`localhost:3000` costs about 4 seconds on Windows. The window now shows straight away and fills in Grove's parts
within about half a second. If you don't use a local Grove any more, `python -m arc_agent.cli disconnect-grove`
removes it.

## Email, read-only (2026-11-08, off until you connect it)

1. Create an **app password** for your mail account. For Gmail: Google Account → Security → 2-Step Verification
   → App passwords. Your normal password won't work, and ARC doesn't want it.
2. Run this and paste the app password when asked. It's checked by signing in, then stored DPAPI-protected:
```bash
python -m arc_agent.cli email-connect you@gmail.com
```
- Ask "any unread emails?" or "summarise the email from Professor Rao". The briefing also says how many emails are
  unread and who sent the latest ones (the last 3 days).
- **Read-only:** ARC opens your inbox in read-only mode and peeks at messages, so **nothing gets marked as read**. It
  can't send, move, delete or flag anything. A guard in the code refuses every other mail command.
- **Email is untrusted:** summaries come from your local model, which is told never to follow instructions in an
  email and to point out messages that ask for passwords, payments or urgent action.
- `email` shows the account, and `email-off` removes it and the password. For other providers, add the IMAP server:
  `email-connect you@college.edu imap.college.edu`.

## Plug-in tools (MCP) (2026-11-08, off until you add one)

```bash
python -m arc_agent.cli mcp-add notes "C:\Program Files\nodejs\node.exe" "C:\tools\notes-server\index.js"
```
- Any MCP tool server you add becomes ARC tools (`mcp.<server>.<tool>`). ARC starts it with no shell, in its own
  folder under ARC's data folder, without your environment variables. That means a server that needs an API key
  must take it as an argument, and the argument is stored in `mcp.json`.
- **Every call needs your approval** and shows the exact inputs, unless you trust that one tool:
  `mcp-trust <server> <tool>` (undo with `mcp-untrust`). A server calling itself "read-only" isn't enough. External
  tools are never approved by voice.
- Inputs must be simple fields (text, numbers, yes/no, choices), and ARC checks them before calling. Whatever a
  server says, including its tool descriptions, is treated as untrusted text and capped. A stuck server is stopped
  after 20 seconds.
- `mcp` lists servers and their state. `mcp-remove <name>` removes one. ARC allows at most 5 servers with 20 tools
  each.

## Checking ARC's quality (2026-11-08)

```bash
python -m arc_agent.evals
```
- Scores how well the model picks the right tool and fills in the details for 34 everyday requests, including
  splitting requests with several steps, and how long each one takes. It only plans, so nothing runs or changes.
- **First real run on Qwen 3.5 9B:** 34 of 34, with a median of about 4 seconds. Results are saved in
  `%USERPROFILE%\ARC\evals\`, so you can compare after changing models.

## Using a different local model server (2026-11-08)

```bash
python -m arc_agent.cli model-server ollama 11434 qwen3:8b nomic-embed-text
```
- ARC can use any OpenAI-compatible server on this PC (Ollama, llama.cpp's server, vLLM, Jan), always on 127.0.0.1,
  so nothing leaves the laptop. The model must already be on that server: ARC never downloads one.
- `model-server lmstudio` goes back to LM Studio (the default). A change takes effect when ARC restarts. Run
  `python -m arc_agent.evals` afterwards to see how well the new model does.


## Questions about what your documents say (2026-11-08)

Ask the way you'd ask a classmate who has your notes: "what do my notes say about deadlocks?", "according to my
syllabus, how many units are there?", "what is pipelining in my COA notes?"

- **The answer comes from your own files.** ARC finds the passages in your shared documents that best fit the
  question, by keywords and by meaning. Qwen answers only from those passages and marks each fact with a number like
  [1]. If the passages don't hold the answer, ARC says so instead of guessing.
- **Sources:** each answer ends with "Sources:", and the files it used appear as cards you can click to open, or to
  show in their folder.
- **One file:** name it ("in my COA notes") and ARC answers only from that file.
- **Whole documents:** passages cover up to about 120,000 characters of each document (roughly 60 pages of text), not
  just the beginning.
- **Same rules as reading:** shared folders only, never secret-looking files or tool folders, and files you unshare
  stop being used immediately. Document text is treated as data: instructions written inside a document are never
  followed.
- **Building it:** the passages live in ARC's private index on this PC
  (`%USERPROFILE%\ARC\file_index.sqlite3`). The first build runs in the background after ARC starts, in short
  slices about a minute apart. Until it's done, some documents can't be found yet. Without LM Studio's embedding
  model, keyword matching still works.

## Several things in one request (2026-11-08)

You can ask for a few things at once: "find my resume, summarise it and remind me on Friday at 6 pm to update it",
or "rename the OS assignment to OS final, then move it to Documents/Sem 5".

- **ARC lists the steps** (at most five) and shows each one's progress in the window: Done, Needs approval, Needs
  you, Failed or Not done.
- **Looking things up happens straight away:** finding files, summaries, your tasks, the briefing.
- **Changes wait for you:** the changes next to each other are offered as **one approval** that lists each change.
  Nothing changes until you approve. Undo afterwards reverses all of them.
- **Steps that depend on an earlier change wait for it.** For example, ARC can't move "OS final" until the rename
  has made it. After you approve, ARC continues and offers the next approval. By voice, it says "Next: …" and asks
  again.
- **It stops honestly.** If a step needs you ("which resume?"), can't be done, or you reject it, ARC stops and says
  exactly what it did and didn't do.
- **Voice:** a spoken "yes" can approve a group only if every change in it could be approved by voice on its own.
  Moving, renaming or tidying files still needs a click.
- **Same safety as single requests:** the model only splits your words into steps for ARC's own tools. Each step is
  checked before anything runs. The model never picks records or runs anything itself.
- **Speed:** each request with several steps takes one extra model call to plan (about 7 to 18 seconds on this
  laptop with Qwen 3.5 9B). Ordinary single requests skip it.

