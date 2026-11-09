"""Quality checks for ARC's model choices: does the local model pick the right tool, fill the right fields and split
multi-step requests sensibly, and how long does it take?

Read-only by design: it calls only the routing and planning steps, in a throwaway ARC profile, so no tool runs, no
proposal is created and nothing is sent anywhere but the local model. Run it after changing models or prompts:

    python -m arc_agent.evals            (summary)
    python -m arc_agent.evals --json     (full results)

Each run is saved to %USERPROFILE%\\ARC\\evals\\<time>.json so results can be compared over time.
"""

from __future__ import annotations

import json
import statistics
import sys
import tempfile
import time
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Callable

from .config import Settings
from .llm import ModelError


@dataclass
class Case:
    text: str
    tools: tuple[str, ...]  # any of these is right
    fields: dict[str, Callable[[str], bool]] = field(default_factory=dict)  # field -> check
    steps: tuple[str, ...] | None = None  # for multi-step requests: the tools in order


def _has(*words: str) -> Callable[[str], bool]:
    return lambda v: all(w in v.lower() for w in words)


def _eq(x: str) -> Callable[[str], bool]:
    return lambda v: v.strip() == x


def cases(today: str) -> list[Case]:
    tomorrow = (date.fromisoformat(today) + timedelta(days=1)).isoformat()
    return [
        Case("what's my plan today", ("briefing.today",)),
        Case("brief me", ("briefing.today",)),
        Case("show my tasks", ("grove.list_tasks",)),
        Case("add a task to finish the DBMS assignment tomorrow", ("grove.create_task",), {"title": _has("dbms"), "due": _eq(tomorrow)}),
        Case("mark the OS lab record as done", ("grove.complete_task",), {"task_query": _has("os")}),
        Case("move the physics revision to tomorrow", ("grove.reschedule_task",), {"due": _eq(tomorrow)}),
        Case("put DSA practice on my clock at 7 pm for an hour", ("grove.schedule_block",), {"time": _eq("19:00")}),
        Case("what should I work on next", ("plan.next",)),
        Case("I want to learn machine learning", ("plan.goal",)),
        Case("what am I falling behind on", ("review.behind",)),
        Case("remember that I prefer studying at night", ("memory.remember",), {"text": _has("night")}),
        Case("what do you know about my exams", ("memory.recall",)),
        Case("remind me in 20 minutes to drink water", ("reminder.create",), {"minutes": _eq("20")}),
        Case("remind me at 6 pm to call mom", ("reminder.create",), {"time": _eq("18:00")}),
        Case("open notepad", ("desktop.open_app",), {"target": _has("notepad")}),
        Case("close chrome", ("desktop.close_app",), {"target": _has("chrome")}),
        Case("find my resume", ("files.find", "files.open"), {"target": _has("resume")}),
        Case("open my DBMS unit 3 notes", ("files.open",), {"target": _has("dbms")}),
        Case("summarise my project plan", ("files.summarize",), {"target": _has("plan")}),
        Case("what do my notes say about deadlocks", ("files.ask",)),
        Case("move the OS assignment to Documents/Sem 5", ("files.move",), {"target": _has("os"), "destination": _has("sem 5")}),
        Case("rename untitled.docx to DBMS notes", ("files.rename",), {"title": _has("dbms")}),
        Case("tidy my downloads", ("files.tidy",)),
        Case("what's 18% of 2450", ("util.answer",)),
        Case("what time is it in London", ("util.answer",)),
        Case("pause the music", ("media.control",)),
        Case("start a 25 minute focus session on DSA", ("focus.start",), {"minutes": _eq("25")}),
        Case("what's on my screen", ("screen.describe",)),
        Case("what's the weather", ("weather.today",)),
        Case("any news today", ("news.headlines",)),
        Case("how's my laptop doing", ("pc.status",)),
        Case("why is my PC so slow", ("pc.status",)),
        Case("quiz me on normalization from my DBMS notes", ("study.quiz",)),
        Case("how am I doing in my quizzes", ("study.progress",)),
        Case("I spent 250 on lunch", ("money.add",)),
        Case("paid 80 for an auto to college", ("money.add",)),
        Case("how much did I spend this week", ("money.summary",)),
        Case("set my monthly budget to 8000", ("money.budget",)),
        Case("track a habit of going to the gym 4 times a week", ("habit.create",)),
        Case("I went to the gym today", ("habit.done",)),
        Case("what's my reading streak", ("habit.status",)),
        Case("I spent 2 hours reading", ("habit.done", "chat")),
        Case("what time is it?", ("util.answer",)),
        Case("thanks a lot", ("chat",)),
        Case("Here are my notes from class: normalization splits relations to remove redundancy; 1NF needs atomic values, 2NF removes "
             "partial dependencies, 3NF removes transitive dependencies and BCNF needs every determinant to be a key. "
             "Explain the difference between 3NF and BCNF in two sentences.", ("chat",)),
        Case("what's the time in Tokyo", ("util.answer",)),
        Case("search the web for the latest Python release", ("web.search",)),
        Case("look up the population of Hyderabad online", ("web.search",)),
        Case("do I have any unread emails", ("email.unread",)),
        Case("summarise the email from Professor Rao", ("email.read",), {"target": _has("rao")}),
        Case("how are you doing", ("chat",)),
        Case("find my resume and remind me in 30 minutes to update it", ("plan",), steps=("files.find", "reminder.create")),
        Case("open notepad and then start a 25 minute focus session", ("plan",), steps=("desktop.open_app", "focus.start")),
        Case("rename the OS assignment to OS final then move it to Documents/Sem 5", ("plan",), steps=("files.rename", "files.move")),
    ]


def run(model: Any = None, data_dir: Path | None = None, out_dir: Path | None = None, log: Callable[[str], None] = lambda _: None) -> dict[str, Any]:
    import shutil

    tmp = Path(tempfile.mkdtemp(prefix="arc-evals-"))
    try:
        return _run(model, tmp, out_dir, log)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _run(model: Any, tmp: Path, out_dir: Path | None, log: Callable[[str], None]) -> dict[str, Any]:
    from .multistep import clauses, looks_compound
    from .service import ArcService

    svc = ArcService(Settings(data_dir=tmp, port=43299), model=model, protect_secrets=False)
    try:
        agent = svc.agent
        st = svc.model.status()
        if st.state != "ready":
            return {"error": f"The local model is {st.state}. Start LM Studio and load the model, then run again."}
        results = []
        for c in cases(agent._today()):
            t0 = time.monotonic()
            got: dict[str, Any] = {}
            try:
                if c.steps is not None:
                    compound = looks_compound(c.text)
                    steps = agent.plans.split(c.text, []) if compound else []
                    tools = [s.get("tool") for s in steps if s.get("tool") != "chat"]
                    if len(tools) < len(clauses(c.text)):  # the same fallback ARC uses: route each clearly separated part
                        tools = [agent._route(p, []).get("tool") for p in clauses(c.text)]
                    ok = compound and tools == list(c.steps)
                    got = {"compound": compound, "steps": tools}
                    field_ok: dict[str, bool] = {}
                else:
                    fast = agent._fast_route(c.text)  # ARC answers these without the model; judge what it would do
                    out = {"tool": fast} if fast else agent._route(c.text, [])
                    tool = str(out.get("tool"))
                    try:  # judge the arguments ARC would actually use (it reads durations and times from the words too)
                        out = {**out, **agent._args_for(tool, out, c.text)}
                    except Exception:
                        pass
                    got = {"tool": tool, **{k: out.get(k, "") for k in c.fields}}
                    field_ok = {k: bool(check(str(out.get(k) or ""))) for k, check in c.fields.items()} if tool in c.tools else {}
                    ok = tool in c.tools and all(field_ok.values())
            except ModelError as e:
                ok, field_ok, got = False, {}, {"error": e.code}
            ms = int((time.monotonic() - t0) * 1000)
            results.append({"request": c.text, "expected": list(c.steps or c.tools), "got": got, "ok": ok, "fields": field_ok, "ms": ms})
            log(f"{'PASS' if ok else 'FAIL'} {ms:>6} ms  {c.text}" + ("" if ok else f"  -> {json.dumps(got)}"))
        times = [r["ms"] for r in results]
        summary = {
            "model": st.name or st.model_id,
            "at": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "passed": sum(r["ok"] for r in results),
            "total": len(results),
            "median_ms": int(statistics.median(times)) if times else 0,
            "p90_ms": int(sorted(times)[int(len(times) * 0.9) - 1]) if times else 0,
            "results": results,
        }
        if out_dir is not None:
            out_dir.mkdir(parents=True, exist_ok=True)
            (out_dir / f"{time.strftime('%Y%m%d-%H%M%S')}.json").write_text(json.dumps(summary, indent=2), "utf-8")
        return summary
    finally:
        svc.stop()  # closes its memory database so the temporary profile can be deleted


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    as_json = "--json" in args
    home = Settings().data_dir
    summary = run(out_dir=home / "evals", log=(lambda _: None) if as_json else print)
    if as_json:
        print(json.dumps(summary, indent=2))
    elif "error" in summary:
        print(summary["error"])
    else:
        print(f"\n{summary['passed']}/{summary['total']} passed with {summary['model']}; median {summary['median_ms']} ms, 90th percentile {summary['p90_ms']} ms.")
        print(f"Saved to {home / 'evals'}.")
    return 0 if "error" not in summary else 2


if __name__ == "__main__":
    raise SystemExit(main())
