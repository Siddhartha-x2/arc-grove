"""ARC performance benchmark: python -m tests.bench [--reps N] [--out DIR] [--no-live]

Low impact by design: one request at a time, a throwaway ARC profile (temp folder, synthetic memories, a fake Grove
with synthetic tasks), the owner's real LM Studio model as it is loaded now (never loaded, unloaded or
reconfigured). Records timings and token counts only, never request or reply text beyond the fixed prompts here.

Measures:
  * startup: import, construct and start times of a fresh ARC service (subprocess, run twice)
  * scenarios: 10 kinds of request, one cold pass right after start, then N warm passes; per request the
    end-to-end time, model calls, model time, LM Studio status-check time, prompt/completion tokens
  * approval: confirm-to-done time of an approved change
  * model: time to first token and generation speed of the loaded model (streamed probe)
  * memory: retrieval latency in the throwaway store, and this process's memory growth over the warm passes
  * live: CPU, memory and threads of the running ARC processes over 30 s of idle (read-only), unless --no-live
"""

from __future__ import annotations

import argparse
import ctypes
import json
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.request
from ctypes import wintypes as w
from pathlib import Path
from typing import Any

from arc_agent.config import Settings
from arc_agent.llm import LMStudioProvider
from arc_agent.service import ArcService

from .fakes import SYNTHETIC_TASKS, TOKEN, FakeGrove, free_port

LONG = ("Here are my notes from today's DBMS lecture. " + "Normalization removes redundancy by splitting relations; 1NF needs atomic values, "
        "2NF removes partial dependencies on a composite key, 3NF removes transitive dependencies, and BCNF requires every determinant "
        "to be a candidate key. Denormalization trades some redundancy for faster reads. " * 6)[:1700] + " In two sentences, what is the main idea?"

SCENARIOS: list[tuple[str, list[str]]] = [
    ("1 simple conversation", ["how are you doing today?"]),
    ("2 factual question", ["what is the capital of Australia?"]),
    ("3 memory retrieval", ["what project am I working on right now?"]),
    ("4 follow-up", ["when is my DBMS exam?", "how many days is that from today?"]),
    ("5 one tool", ["what time is it in London?"]),
    ("6 multiple tools", ["find my resume and remind me in 30 minutes to update it"]),
    ("7 grove task lookup", ["what tasks do I have?"]),
    ("8 long context", [LONG]),
    ("9 action approval", ["remind me at 18:00 to call mom"]),
    ("10 time (simple)", ["what time is it?"]),
]


# ---- process stats (Windows, read-only) ----------------------------------------------------------------
class _Counters(ctypes.Structure):
    _fields_ = [("cb", w.DWORD), ("PageFaultCount", w.DWORD), ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t), ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t), ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]


def proc(pid: int) -> dict[str, float] | None:
    k32, psapi = ctypes.windll.kernel32, ctypes.windll.psapi  # type: ignore[attr-defined]
    h = k32.OpenProcess(0x1000 | 0x0010, False, pid)
    if not h:
        return None
    try:
        c, e, kt, ut = w.FILETIME(), w.FILETIME(), w.FILETIME(), w.FILETIME()
        k32.GetProcessTimes(h, ctypes.byref(c), ctypes.byref(e), ctypes.byref(kt), ctypes.byref(ut))
        mc = _Counters()
        mc.cb = ctypes.sizeof(_Counters)
        psapi.GetProcessMemoryInfo(h, ctypes.byref(mc), mc.cb)
        cpu = ((kt.dwHighDateTime << 32 | kt.dwLowDateTime) + (ut.dwHighDateTime << 32 | ut.dwLowDateTime)) / 1e7
        return {"cpu_s": cpu, "ws_mb": mc.WorkingSetSize / 2**20, "private_mb": mc.PagefileUsage / 2**20}
    finally:
        k32.CloseHandle(h)


def arc_pids() -> list[dict[str, Any]]:
    ps = ("Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match '-m arc_agent( |$)|-m arc_agent\\.assistant' } | "
          "Select-Object ProcessId, ThreadCount, @{n='role';e={if ($_.CommandLine -match 'assistant') {'tray'} else {'service'}}} | ConvertTo-Json")
    out = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True, timeout=30).stdout.strip()
    if not out:
        return []
    rows = json.loads(out)
    return rows if isinstance(rows, list) else [rows]


def live_idle(seconds: float = 30.0) -> list[dict[str, Any]]:
    rows = arc_pids()
    first = {r["ProcessId"]: proc(r["ProcessId"]) for r in rows}
    time.sleep(seconds)
    out = []
    for r in arc_pids():
        a, b = first.get(r["ProcessId"]), proc(r["ProcessId"])
        if a and b:
            out.append({"role": r["role"], "threads": r["ThreadCount"], "cpu_pct_one_core": round((b["cpu_s"] - a["cpu_s"]) / seconds * 100, 3),
                        "working_set_mb": round(b["ws_mb"], 1), "private_mb": round(b["private_mb"], 1)})
    return out


# ---- startup -------------------------------------------------------------------------------------------
STARTUP = r"""
import sys, time, tempfile, json
t0 = time.perf_counter()
from arc_agent.config import Settings
from arc_agent.service import ArcService
t1 = time.perf_counter()
d = tempfile.mkdtemp(prefix="arc-bench-start-")
svc = ArcService(Settings(data_dir=__import__("pathlib").Path(d), port=int(sys.argv[1])), protect_secrets=False)
t2 = time.perf_counter()
svc.start()
t3 = time.perf_counter()
svc.stop()
import shutil; shutil.rmtree(d, ignore_errors=True)
print(json.dumps({"import_s": t1 - t0, "construct_s": t2 - t1, "start_s": t3 - t2, "total_s": t3 - t0}))
"""


def startup() -> list[dict[str, float]]:
    runs = []
    for _ in range(2):
        t = time.perf_counter()
        out = subprocess.run([sys.executable, "-c", STARTUP, str(free_port())], capture_output=True, text=True, timeout=120, cwd=Path(__file__).parents[1])
        d = json.loads(out.stdout.strip().splitlines()[-1])
        d["process_s"] = time.perf_counter() - t
        runs.append({k: round(v, 3) for k, v in d.items()})
    return runs


# ---- model probe ---------------------------------------------------------------------------------------
def stream_probe(port: int, model_id: str, messages: list[dict[str, str]], max_tokens: int) -> dict[str, float]:
    body = {"model": model_id, "messages": messages, "temperature": 0.1, "max_tokens": max_tokens, "stream": True, "store": False,
            "reasoning_effort": "none", "stream_options": {"include_usage": True}}
    req = urllib.request.Request(f"http://127.0.0.1:{port}/v1/chat/completions", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    t0 = time.perf_counter()
    first = None
    pieces = 0
    usage: dict[str, Any] = {}
    with urllib.request.urlopen(req, timeout=120) as r:
        for raw in r:
            line = raw.decode("utf-8", "replace").strip()
            if not line.startswith("data:") or line == "data: [DONE]":
                continue
            ev = json.loads(line[5:])
            if ev.get("usage"):
                usage = ev["usage"]
            delta = ((ev.get("choices") or [{}])[0].get("delta") or {}).get("content")
            if delta:
                pieces += 1
                if first is None:
                    first = time.perf_counter()
    end = time.perf_counter()
    gen = usage.get("completion_tokens") or pieces
    return {"ttft_s": round((first or end) - t0, 3), "total_s": round(end - t0, 3), "prompt_tokens": usage.get("prompt_tokens"),
            "completion_tokens": gen, "gen_tok_per_s": round(gen / max(1e-6, end - (first or end)), 1) if first else None}


# ---- scenarios -----------------------------------------------------------------------------------------
def pct(xs: list[float], p: float) -> float:
    xs = sorted(xs)
    if not xs:
        return float("nan")
    k = (len(xs) - 1) * p
    lo, hi = int(k), min(len(xs) - 1, int(k) + 1)
    return round(xs[lo] + (xs[hi] - xs[lo]) * (k - lo), 3)


def run_request(svc: ArcService, text: str, sid: str | None) -> tuple[dict[str, Any], dict[str, Any]]:
    prov = svc.model
    calls = getattr(prov, "calls", None)
    n0 = len(calls) if calls is not None else 0
    t = time.perf_counter()
    out = svc.agent.handle(text, sid)
    total = time.perf_counter() - t
    new = list(calls)[n0:] if calls is not None else []
    rec = {"total_s": round(total, 3), "model_calls": len(new), "model_s": round(sum(c["model_s"] for c in new), 3),
           "status_s": round(sum(c["status_s"] for c in new), 3), "prompt_tokens": sum(c.get("prompt_tokens") or 0 for c in new),
           "completion_tokens": sum(c.get("completion_tokens") or 0 for c in new), "tool": out.get("tool"),
           "proposal": bool(out.get("proposal"))}
    rec["arc_overhead_s"] = round(rec["total_s"] - rec["model_s"] - rec["status_s"], 3)
    return rec, out


def scenario_pass(svc: ArcService) -> dict[str, list[dict[str, Any]]]:
    res: dict[str, list[dict[str, Any]]] = {}
    for name, turns in SCENARIOS:
        sid = None
        for text in turns:
            rec, out = run_request(svc, text, sid)
            sid = out.get("session_id")
            if out.get("proposal"):
                t = time.perf_counter()
                if name.startswith("9"):
                    done = svc.approvals.confirm(out["proposal"]["id"])
                    rec["approve_to_done_s"] = round(time.perf_counter() - t, 4)
                    if done.get("reminder_id"):
                        svc.agent.proactive.cancel(done["reminder_id"])
                else:
                    svc.approvals.reject(out["proposal"]["id"])
            res.setdefault(name, []).append(rec)
    return res


def own_ws_mb() -> float:
    import os

    p = proc(os.getpid())
    return round(p["ws_mb"], 1) if p else float("nan")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m tests.bench")
    ap.add_argument("--reps", type=int, default=5)
    ap.add_argument("--out", default=str(Path.home() / "ARC" / "bench"))
    ap.add_argument("--no-live", action="store_true")
    ap.add_argument("--label", default="run")
    a = ap.parse_args(argv)
    report: dict[str, Any] = {"label": a.label, "at": time.strftime("%Y-%m-%dT%H:%M:%S"), "reps": a.reps}

    print("startup...", flush=True)
    report["startup"] = startup()

    tmp = Path(tempfile.mkdtemp(prefix="arc-bench-"))
    grove = FakeGrove(SYNTHETIC_TASKS)
    svc = ArcService(Settings(data_dir=tmp, port=free_port()), protect_secrets=False)
    try:
        svc.start()
        svc.connect_grove(grove.origin, TOKEN)
        svc.memory.add("project", "I'm building ARC, a local-first personal agent with a Windows voice assistant")
        svc.memory.add("commitment", "My DBMS exam is on 2026-11-20")
        svc.memory.add("preference", "I focus best in the mornings")
        st = svc.model.status()
        report["model"] = {"state": st.state, "name": getattr(st, "name", None)}
        if st.state != "ready":
            print(f"model is {st.state}; start LM Studio with Qwen loaded", file=sys.stderr)
            return 2
        t = time.perf_counter()
        for _ in range(20):
            svc.memory.relevant("what project am I working on")
        report["memory_lookup_ms"] = round((time.perf_counter() - t) / 20 * 1000, 2)

        print("cold pass...", flush=True)
        report["cold"] = scenario_pass(svc)
        ws0 = own_ws_mb()
        warm: dict[str, list[dict[str, Any]]] = {}
        for i in range(a.reps):
            print(f"warm pass {i + 1}/{a.reps}...", flush=True)
            for k, v in scenario_pass(svc).items():
                warm.setdefault(k, []).extend(v)
        report["bench_process_ws_mb"] = {"after_cold": ws0, "after_warm": own_ws_mb()}
        report["warm"] = warm

        # streamed probe with ARC's real routing prompt size and a 200-token answer
        if isinstance(svc.model, LMStudioProvider):
            mid = svc.model.status().model_id
            probe_msgs = [{"role": "user", "content": "Explain database normalization to a student in about 150 words."}]
            report["probe_generate"] = [stream_probe(int(svc.model.base.rsplit(":", 1)[1]), mid, probe_msgs, 220) for _ in range(2)]
    finally:
        svc.stop()
        grove.close()
        import shutil

        shutil.rmtree(tmp, ignore_errors=True)

    # offline: LM Studio unreachable (a closed port)
    tmp2 = Path(tempfile.mkdtemp(prefix="arc-bench-off-"))
    off = ArcService(Settings(data_dir=tmp2, port=free_port(), lm_port=free_port()), protect_secrets=False)
    try:
        recs = []
        for text in ("what's my plan today", "how are my habits?", "how are you?") * 3:
            t = time.perf_counter()
            off.agent.handle(text)
            recs.append(time.perf_counter() - t)
        report["offline_s"] = {"p50": pct(recs, 0.5), "p95": pct(recs, 0.95), "n": len(recs)}
    finally:
        off.stop()
        import shutil

        shutil.rmtree(tmp2, ignore_errors=True)

    if not a.no_live:
        print("live idle (30 s)...", flush=True)
        report["live_idle"] = live_idle(30)

    # summary
    summary = {}
    for name, _ in SCENARIOS:
        ws = report["warm"].get(name, [])
        tot = [r["total_s"] for r in ws]
        summary[name] = {"cold_s": round(sum(r["total_s"] for r in report["cold"].get(name, [])), 3), "warm_p50_s": pct(tot, 0.5), "warm_p95_s": pct(tot, 0.95),
                         "model_calls": round(statistics.mean(r["model_calls"] for r in ws), 2) if ws else None,
                         "prompt_tokens": round(statistics.mean(r["prompt_tokens"] for r in ws)) if ws else None,
                         "status_s": round(statistics.mean(r["status_s"] for r in ws), 3) if ws else None,
                         "arc_overhead_s": round(statistics.mean(r["arc_overhead_s"] for r in ws), 3) if ws else None,
                         "tools": sorted({str(r["tool"]) for r in ws})}
    alltot = [r["total_s"] for v in report["warm"].values() for r in v]
    summary["ALL"] = {"warm_p50_s": pct(alltot, 0.5), "warm_p95_s": pct(alltot, 0.95), "n": len(alltot),
                      "model_calls_total": sum(r["model_calls"] for v in report["warm"].values() for r in v)}
    report["summary"] = summary
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    f = out / f"bench-{a.label}-{time.strftime('%Y%m%d-%H%M%S')}.json"
    f.write_text(json.dumps(report, indent=1), "utf-8")
    print(json.dumps({k: report[k] for k in ("startup", "memory_lookup_ms", "offline_s", "bench_process_ws_mb") if k in report}, indent=1))
    print(json.dumps(report.get("probe_generate"), indent=1))
    print(json.dumps(report.get("live_idle"), indent=1))
    for k, v in summary.items():
        print(f"{k:24s} {json.dumps(v)}")
    print(f"Saved to {f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
