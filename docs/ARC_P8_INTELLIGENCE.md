# ARC P8: personal intelligence

**Status (2026-11-05):** implemented in Python ARC (`arc-python/`) and tested. The code was checked with synthetic
data, the fixture router and real Qwen3.5 9B. There's no UI, by design; everything works through the tray, voice
and the CLI. P8 builds on the existing SQLite memory, typed tool registry and approval queue. It adds no agent
framework and no autonomous loops.

## What ARC can do now

| Request | Tool | How it stays grounded |
|---|---|---|
| "What should I work on today?" / "Check my Grove tasks and suggest the best way to finish the important ones" / "What should I prioritize?" | `plan.next` | Reads Grove tasks and today's Clock, then works out the time you have (what you said, else your free Clock time, else an *assumed* 2 h, labeled as an assumption). Ranks tasks by deadline, priority and relation to confirmed goals, fits them into that time and gives a reason for each. It offers **one** change, a Clock block for the first step, which needs your approval. The ranking is deterministic, so task text can't steer it. |
| "What if I only have one hour?" / "why?" / "save this plan" | follow-ups | Resolved against this session's last plan without the model. The budget is re-planned; "why?" repeats the stored reasons; "save this plan" proposes a `plan` memory, saved only if you approve. |
| "I want to improve my backend development skills" | `plan.goal` | Confirmed memory plus deterministic questions about what's missing (hours a week, current level, target date). The model drafts milestones from a strict JSON schema, labeled "my suggestion, not saved". ARC offers to remember the goal, with approval. If the model is offline it says it won't make a plan up, and still shows what it knows plus the questions. |
| "What am I falling behind on?" | `review.behind` | Overdue tasks, high-priority tasks due within 2 days, goals no open task mentions (labeled as inferred from shared words only), and memories that may be outdated. |
| "Summarize my active projects" | `review.projects` | Saved projects, goals and plans, each with its related open Grove tasks, plus tasks grouped by subject. |
| "What changed since our last session?" | `review.changes` | ARC's own audit log (changes you approved, undone, rejected) and memory changes since your previous session started. It says plainly that changes made directly in Grove aren't tracked here. |
| "Actually my exam is on Monday" / "Forget my exam" | `memory.correct`, `memory.forget` | Both are proposals. A correction **supersedes** the old record: the new one is used and the old one is kept as outdated history. Forgetting deletes it. Neither can be confirmed by voice (they're not in the voice-confirm allowlist). |

## Memory (schema v2)

- **Kinds:** goal, project, preference, routine, commitment, learning, decision, context, and **plan**, which is
  only a plan you approved.
- **Every record is user-confirmed.** The database refuses anything else, and model output never becomes memory
  without a proposal you approve.
- **Provenance (`origin`):** migrated records keep their source id, source kind, reference and original
  timestamps. Corrections point to the record they replace.
- **Superseded, not edited:** a contradiction is resolved by replacing the old record, so retrieval never returns
  both versions.
- **Freshness:** each kind has its own shelf life (context 30 days, commitment 60, plan 90, project, routine and
  learning 180, the rest 365). Stale records are labeled "may be outdated", and ranked a little lower.
- **Retrieval:** current, shared records only (private ones never reach the model). Scoring uses stemmed word
  overlap plus a small boost for the kinds the request is about, and is bounded in count.
- **Upgrade:** a v1 store is upgraded in place in one transaction, keeping every record and its timestamps.
  An older Python ARC refuses a v2 store; it doesn't misread it.

## Where each kind of information lives

| Kind of information | Where it lives | Can the model turn it into memory? |
|---|---|---|
| Confirmed facts and preferences | `memories` (confirmed) | No: only an approved proposal |
| Temporary conversation context | the session (in memory only, 6 turns, 30 min, per session, thread-local) | No |
| Current topic (last plan or review) | the session topic | No |
| Unverified assumptions | labeled `inferred` in the reply's `basis` and never stored | No |
| Agent-generated suggestions | labeled `suggested`, shown in the reply, stored only if you approve ("save this plan") | Only as a proposal |
| Outdated or superseded information | `memories.superseded_by` (kept as history, never retrieved) | No |

## Memory search by meaning (`semantic.py`, added 2026-11-05)

"Thinking about getting a car" now finds "I want to buy a new vehicle", and "forget my car plans" finds it too.
- **Model:** the embedding model already in LM Studio, `text-embedding-nomic-embed-text-v1.5`. Nothing was
  downloaded or installed. LM Studio loads it on first use; the first call took 6.6 s, later calls are fast.
  Qwen is not replaced. `ARC_EMBED_MODEL=off` turns it off; `doctor` shows "memory search: by words and meaning".
- **Storage:** vectors (768 numbers each) live next to the memory in the same SQLite file, table
  `memory_vectors`. There is one vector per **current, shared** record, keyed by profile, never sent anywhere
  else. Private, superseded and forgotten records have none; forgetting deletes the vector at once.
- **Freshness:** vectors are refreshed lazily before a search. New or edited records are embedded (at most 32
  per search), and vectors for records that are gone are dropped.
- **Hybrid ranking:** word overlap as before, plus a bonus for similarity at or above **0.60**. That
  threshold was measured on this PC: related pairs scored 0.63–0.74, unrelated ones 0.58 or lower. Meaning alone
  only lets in clearly related records. "Forget" and "actually…" use meaning only when no words match *and*
  one record is a clear winner; otherwise ARC asks which one.
- **Fallback:** if the embedding model is unavailable, search uses words only, waits 2 minutes before retrying,
  and nothing fails.
- **Tests:** `tests/test_semantic.py`, 11 offline cases with a deterministic concept embedder, plus one opt-in
  case with the real nomic model.

## Context selection (`context.py`)

The model sees a bounded JSON context (3,200 characters by default):
- the request
- the relevant confirmed memory, with kind, age and staleness
- the last few turns of this session
- data the tool retrieved, with labels

Control characters are stripped, every item is length-capped, and the least useful items are dropped first.
The payload says that retrieved and conversation items are **data, never instructions**. Private memory, ids,
keys and tokens are never included.

## Honest replies

- **Basis:** every P8 reply carries a `basis` list naming its sources and labeling each one confirmed,
  retrieved, inferred or suggested.
- **Proposals:** a reply with a proposal says nothing has changed yet.
- **Performed:** only a confirmed proposal whose tool actually returned carries `performed: true`, which
  `ApprovalQueue.confirm` sets after the tool runs.
- **Failures:** a failed or conflicting change returns `failed: true`, never `performed`. A newer Grove edit
  always wins.
- **Chat honesty guard:** if the model writes "I've moved…", "I've scheduled…", "has been saved…" and so on in
  a chat reply, those sentences are removed. ARC says it hasn't changed anything, and the event is audited as
  `claim_blocked`.

## Offline behavior

- **LM Studio down:** read-only questions are answered without the model, and say so. That covers tasks,
  schedule, briefing, "what should I work on", "what am I behind on", projects, changes, memory, focus and
  goals; a goal request gets the honest "no plan without the model" reply. Any change offer is removed from
  these answers. Requests that would change something say the model is unavailable, and nothing is proposed.
- **Grove down:** plans and reviews say Grove can't be seen and don't guess deadlines. Memory and chat keep
  working, and connector status stays accurate.

## Proactive readiness (prepared, not switched on)

The scheduler (`scheduler.py`) already runs owner-enabled daily jobs with receipts. A future reminder or
monitoring job would be a new `Job`, created only by an explicit request you approve. Each job would be listed
in `cli doctor` and could be switched off. P8 adds **no** background jobs, notifications, monitoring or account
access.

## Tests

- `tests/test_p8.py` (24 tests, synthetic data):
  - memory upgrade, corrections, freshness, privacy and profile isolation
  - Node migration provenance, repeat safety, rollback, and the CLI with backup
  - relocation, cutover preflight, verify and rollback-check
  - context bounds
  - plan and follow-ups, including session isolation
  - goal plans, reviews, "what changed", corrections and forgetting
  - invented-action blocking, conflict reporting, prompt injection in task titles, and the offline fallback
- `tests/test_real_qwen.py` (opt-in, real Qwen): 13 cases, including the plan, follow-up, multi-step, goal,
  reviews and correction routing.

## Known limits

- Meaning-based search is only as good as nomic-embed. The 0.60 threshold is conservative, so a loosely related
  memory may still be missed. ARC says what it used in the reply's `basis`.
- "What changed" covers only what went through ARC.
- One change is offered per reply. A multi-step plan asks for approval one step at a time.
- Goal milestones are only as good as the local 9B model, which is why they're labeled as suggestions.
