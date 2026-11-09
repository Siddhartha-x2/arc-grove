# ARC performance (Python ARC, 2026-11-09)

How fast ARC is on the owner's laptop, why it was slow, what changed, and what's still limiting it. Every number
here was measured on 2026-11-09 with the benchmark below.

## Setup checked

- **Model:** Qwen3.5 9B Q4_K_M in LM Studio on 127.0.0.1:1235, plus nomic-embed.
  - Context 16,384 tokens, **4 parallel slots**, flash attention, KV cache on the GPU.
  - Read-only checks; nothing in LM Studio was changed.
- **GPU:** RTX 5060 Laptop, 8 GB, with **7.59 of 8.15 GB already in use**.
  - While generating it ran at about 55% utilisation and about 45 W.
  - Many other GPU apps were open: browsers, Teams, Notion, WhatsApp, Copilot, Codex.
- **ARC:** Python service on 43191 with data in `%USERPROFILE%\ARC`. The live memory store holds 0 records.

## How to measure

```
python -m tests.bench --reps 5 --label NAME      # in arc-python; results go to %USERPROFILE%\ARC\bench
python -m arc_agent.evals                          # routing quality on real Qwen (54 cases)
```

The benchmark is built to be low impact:
- It sends one request at a time.
- It uses a throwaway profile with synthetic memories and a fake Grove with synthetic tasks.
- It uses the model exactly as loaded; it never loads, unloads or reconfigures it.
- It records timings and token counts only (`LMStudioProvider.calls`), never content.

It covers 10 scenarios, plus startup, offline, memory lookup, the streamed model probe and 30 s of live idle.

## Diagnosis

**Verified (measured):**

1. **The routing reply was the main cost.**
   - Every request first asks the model to pick a tool.
   - The reply had to contain all 11 fields, mostly empty, and often a copy of the request.
   - That's about 75–90 output tokens. At about 27 tokens/s, that's about 3 s per request, before any tool runs.
2. **The routing prompt was large:** about 4,800 tokens.
   - About 3,300 of them were the tool catalog, sent as JSON.
   - With nothing reused, the prompt alone takes about 6–7 s (about 700–900 tokens/s).
   - LM Studio reuses only part of a repeated prompt on this model (hybrid Qwen3.5 with 4 slots): an identical
     repeat still took 1.7–3.6 s.
3. **Simple requests always went through the model.** "What time is it?" got a routing call, and then the
   exact-answer tool couldn't even tell the local time.
4. **Some answers were wrong:**
   - "What is the capital of Australia?" went to the calculator or web search.
   - A pasted note went to the file summariser or the memory tool.
5. **An offline LM Studio cost about 2 s per request:** Windows retries a refused local connection.
6. **Each model call paid about 30–60 ms** for a status request plus a connection.
7. **Answers appeared only when complete.** A 200-token answer means about 7 s of nothing.

**Measured and not a bottleneck:**

| Area | Measurement |
|---|---|
| ARC's own Python work per request | under 50 ms |
| Startup | about 0.3 s import, 0.04 s construct, 0.01 s start |
| Idle, service | 0.10% of one core, 38 MB, 7 threads |
| Idle, tray | 0.10% of one core, 36 MB, 7 threads |
| Memory growth over 50+ requests | none (47.9 → 47.9 MB) |
| Memory retrieval | 2 ms at 100 records, 10 ms at the 500-record cap; right record first 15/15 |
| Approve-to-done | about 2.5 ms |

**Hypothesis, not proven:** the model doesn't fully fit in GPU memory, so it partly runs from system RAM.
Evidence: memory almost full, about 55% utilisation, and 27 tokens/s, where this GPU should manage about 50.

## What changed

| Change | Files | Why |
|---|---|---|
| Routing reply requires only `tool`; `text` only for remember, remind and echo | `agent.py`, `multistep.py` | Output tokens per request 109 → 41 |
| Compact catalog: one line per tool with `Fields:` | `tools.py`, `agent.py`, `multistep.py` | Prompt about 4,800 → 3,500 tokens |
| Fixed prompt start: date, recent conversation and request moved last | `agent.py`, `multistep.py` | The start of the prompt is byte-identical, so LM Studio can reuse it |
| Untrusted MCP tool descriptions flattened and quoted in the catalog | `tools.py` | Keeps the protection the JSON form had |
| Fast routes: whole-sentence, read-only questions skip the routing call | `fastpath.py`, `agent.py` | Time, date, tasks, weather, news, habits, reminders, laptop, spending totals, briefing, greetings |
| Local time added ("what time is it?") | `local_tools.py` | Was missing; the fast path uses it only when it really computes an answer |
| Missing fields filled from the user's words, only for fixed shapes ("rename X to Y", "move X to Y", "open/close X") | `agent.py` | Keeps 54/54 with fewer output tokens; the allowlist and file index still decide |
| Plain questions to chat, not the calculator; calculations keep the exact tool's honest refusal | `agent.py` | Fixes "capital of Australia" |
| Pasted text over 400 characters goes to chat, never to file tools or the planner | `agent.py` | Fixes the long-paste misroutes |
| 0.25 s connection check before contacting LM Studio | `llm.py` | Offline answers in milliseconds instead of about 2 s |
| Connection check skipped for 30 s after a success; "ready" reused for 3 s; both dropped on any failure | `llm.py` | Removes about 30–60 ms per call |
| Streamed answers for chat, document questions, summaries and web answers | `llm.py`, `agent.py`, `service.py`, `ui_support.py`, `ui-app/src` | The first words show in about 0.3 s |
| Call timing counters (no content) and the benchmark script | `llm.py`, `tests/bench.py` | Repeatable measurements |

**Streaming safety:**
- Drafts pass the same false-claim filter as final replies, so a draft can never say something was done.
- The event feed keeps only the newest draft, so drafts can't push approval decisions out of the replay.
- Routing (structured replies) never streams.
- The tray, voice and CLI get normal replies.

**Rejected after measuring:**
- **Optimising memory retrieval:** 10 ms at the cap, not worth the risk.
- **`tool(fields)` line format:** left 2 of 5 fields empty.
- **Caching model status for longer:** a tiny gain, and a stale status could make LM Studio load a model on demand.

## Before and after

Baseline: the original code at commit 0531625, plus only the timing counters. Both versions ran the same
benchmark: 1 cold pass, then 5 warm passes of 11 requests (55 timed requests), on the same laptop and loaded
model. Times are end to end, in seconds.

| Metric | Before | After | Change | Test conditions |
|---|---|---|---|---|
| All requests, p50 | 3.78 | 1.22 | −68% | 55 warm requests |
| All requests, p95 | 12.74 | 5.29 | −58% | 55 warm requests |
| 1 conversation ("how are you") | 4.41 | 0.90 | −80% | Fast route, 2 → 1 model calls |
| 2 factual question | 2.25, **wrong tool** | 2.63, correct answer | Slower, but now correct | Calculator/web search → chat |
| 3 memory question | 3.32 | 0.94 | −72% | |
| 4 follow-up (2 turns) | 3.95 | 2.19 | −45% | |
| 5 one tool (London time) | 3.57 | 1.18 | −67% | |
| 6 two tools (plan) | 11.95 | 4.62 | −61% | |
| 7 Grove tasks (fake Grove) | 3.55 | 0.02 | −99% | Fast route |
| 8 long pasted text | 13.89, **wrong tool** | 5.33, correct | −62% | Now chat |
| 9 action approval (to proposal) | 3.93 | 1.63 | −59% | Approve-to-done about 2.5 ms in both |
| 10 "what time is it?" | 2.37, **no answer** | 0.004 | −99.8% | Exact local time |
| Model calls per request | 1.20 | 1.09 | −9% | |
| Prompt tokens per request | 5,215 | 2,624 | −50% | |
| Output tokens per request | 109 | 41 | −62% | |
| Offline (LM Studio closed), p50 | 2.05 | 0.005 | −99.8% | 9 requests |
| Offline, p95 | 2.07 | 0.42 | −80% | 9 requests |
| Routing checks on Qwen, median | 3.72 | 1.17 | −69% | `arc_agent.evals`, 54 cases |
| Routing checks on Qwen, p90 | 4.71 | 1.9–3.2 | −32 to −60% | Two runs |
| Time to first words, streamed chat | whole reply | 1.4 s before the end | Earlier output | Window check, short answer |
| Startup (import / construct / start) | 0.30 / 0.03 / 0.01 | 0.30 / 0.04 / 0.01 | Unchanged | 4 runs each |
| Idle CPU / memory | 0.10% / 38 MB | Not re-measured live | — | See below |

**Notes on the results:**
- Scenario 2 got slower because it now actually answers instead of failing fast.
- Scenario 8's first cold request was 16.5 s before and 5.9 s after.
- One baseline cold request took 28.5 s (the first chat after start). It wasn't reproduced and isn't counted.
- **Idle wasn't re-measured live:** restarting the live ARC on the new code was blocked by the permission check.
  This work changed no background loops, so idle should be unchanged.

## Quality and reliability

- **Routing checks on Qwen:** 54/54 before and 54/54 after, now including the clock, thanks, pasted notes and
  Tokyo time. Intermediate versions scoring 52/54 and 53/54 were fixed before being kept.
- **Answers fixed:** three benchmark scenarios that were wrong before are now correct: the factual question,
  "what time is it?" and the pasted note.
- **Python tests:** 360 pass, 21 skipped. New suites:
  - `test_fastpath`
  - `test_model_speed`
  - `test_streaming`
- **Covered by the new tests:**
  - Fast routes only reach read-only tools; actions still route through the model and approval.
  - The catalog can't be faked by MCP descriptions.
  - Missing fields come only from the user's words.
  - Drafts are filtered and kept only as the newest one.
  - Cut-off or tool-call streams are refused.
  - A closed model server is reported fast.
- **Window typecheck and build pass.**
- **Not verified:** real microphone, speaker and wake word (postponed). In the synthetic voice tests,
  whisper.cpp takes 0.7–1.6 s per utterance and Windows speech takes about 1.1 s to start; this work didn't change
  either.

## What's still limiting speed (ranked)

| # | Limit or option | Expected benefit | Effort | Risk | Needs |
|---|---|---|---|---|---|
| 1 | LM Studio: 4 parallel slots → 1 | High: frees GPU memory for the model, reuses the prompt reliably | Settings change | Low, reversible | Owner's approval (live model) |
| 2 | Free GPU memory: close GPU-heavy apps, or context 16k → 8k (ARC's prompts are under 5k tokens), then check all layers are on the GPU | High if the model is partly in system RAM (about 27 → 50 tokens/s possible) | Low | Low | Owner's approval |
| 3 | Planner (about 4.6 s): route clearly separated parts with the fast path first | Medium | Medium | Medium (accuracy) | — |
| 4 | Speak the first sentence while the rest is written | Medium for voice | Medium | Low | — |
| 5 | Speculative decoding in LM Studio (`speculative_draft_mtp`), if Qwen3.5 supports it | Possibly high generation speed | Low to try | Unknown quality effect | Owner's approval and measurement |

Hardware limit: a 9B model at 4 bits on an 8 GB laptop GPU shared with other apps generates at a few tens of
tokens a second at best. Long answers will always take seconds; streaming makes that wait visible and useful.
