"""Multi-step requests: "find my resume, summarise it and remind me on Friday to update it".

The model only splits the request into up to five typed steps (one registered tool each, fields from the user's own
words). It never supplies record ids and never runs anything: every step goes through the same tool, validation and
approval path as a single request.

How a plan runs, in order:
- Read steps (find, summarise, show tasks...) run at once, while no change is waiting.
- Change steps are prepared (previewed) by their own tools, and the consecutive ones are offered as ONE approval
  that lists each change. Nothing changes until it is approved.
- Steps after a waiting change (a read that should see the change, or a step that names something the change creates)
  wait too. When the approval succeeds, ARC continues the plan from there and may offer the next approval.
- The plan stops, saying exactly what was and wasn't done, at a step that needs the user (which file?), fails, or is
  rejected. Undo after an approved group reverses all of its changes, newest first.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from .approvals import Proposal
from .connectors import ConnectorError
from .llm import ModelError
from .memory import MemoryStoreError
from .money import grounded
from .tools import ToolError

if TYPE_CHECKING:
    from .agent import Agent

MAX_STEPS = 5
_VERBS = (
    r"open|launch|close|quit|find|search|look\s+for|locate|summari[sz]e|read|explain|remind|move|rename|tidy|clean\s+up|sort|"
    r"add|create|make|schedule|block|put|mark|complete|finish|delete|remove|show|list|start|stop|set|play|pause|skip|brief|"
    r"tell|check|remember|save|forget|cancel|run|focus|plan|reschedule|prioriti[sz]e|what"
)
# A request that may hold more than one action. Only these go to the planner; everything else is routed as before,
# so ordinary requests cost no extra model call.
COMPOUND = re.compile(
    rf"\b(?:and\s+)?then\b|\bafter\s+that\b|\bafterwards\b|\balso\b|;|,\s*(?:and\s+)?(?:{_VERBS})\b|\band\s+(?:{_VERBS})\b", re.I
)
_OFFER = re.compile(r"confirm or reject|nothing has changed yet|want me to remember|I can (block|add it|move)", re.I)
# Plan steps never chat, and a plan never contains a plan of its own.
NOT_IN_PLAN = ("chat",)


@dataclass
class Step:
    n: int
    tool: str
    args: dict[str, Any]
    label: str
    status: str = "planned"  # planned, done, waiting, approved, needs_you, failed, not_run
    note: str = ""

    def public(self) -> dict[str, Any]:
        return {"n": self.n, "tool": self.tool, "label": self.label, "status": self.status, **({"note": self.note[:300]} if self.note else {})}


@dataclass
class Plan:
    request: str
    steps: list[Step]
    files: list[dict[str, Any]] = field(default_factory=list)

    def public(self) -> list[dict[str, Any]]:
        return [s.public() for s in self.steps]


# Safe places to split a request when the planner misses a step: explicit sequence words, and "and" followed by a
# command that starts a new action. Verbs that often sit inside task titles ("read and summarise chapter 3",
# "revise and practise") are deliberately not in this list.
_COMMANDS = r"remind|open|launch|close|quit|start|stop|tidy|move|rename|find|locate|show|schedule|block|remember|forget|play|pause|mark|cancel|brief"
_SEQUENCE = re.compile(r"\s*,?\s*\b(?:and\s+)?then\b\s*,?\s*|\s*,?\s*\bafter\s+that\b\s*,?\s*|\s*;\s*"
                       rf"|\s*,?\s*\band\s+(?=(?:also\s+)?(?:{_COMMANDS})\b)", re.I)


def clauses(text: str) -> list[str]:
    """The request split at sequence words ("then", "after that", ";", "and remind/open/…"), or [] when there are none."""
    parts = [p.strip(" ,.") for p in _SEQUENCE.split(text) if p and p.strip(" ,.")]
    return parts if 2 <= len(parts) <= MAX_STEPS and all(len(p.split()) >= 2 for p in parts) else []


def looks_compound(text: str) -> bool:
    return len(text.split()) >= 4 and bool(COMPOUND.search(text))


def _strip_offer(reply: str) -> str:
    return " ".join(x for x in re.split(r"(?<=[.!?])\s+", reply) if x and not _OFFER.search(x)).strip()


class PlanRunner:
    def __init__(self, agent: "Agent") -> None:
        self.agent = agent

    # ---- planning -------------------------------------------------------------------------------------
    def split(self, text: str, recent: list[dict[str, str]]) -> list[dict[str, Any]]:
        """Ask the model for the request's steps (typed fields only). Raises ModelError or ToolError."""
        from .agent import FIELDS, KINDS, PRIORITIES

        a = self.agent
        tools = [n for n in a.tools.names() if n not in NOT_IN_PLAN]
        step = {
            "type": "object",
            "additionalProperties": False,
            "required": ["tool", "step"],  # other fields only when the step needs them (fewer output tokens)
            "properties": {
                "tool": {"type": "string", "enum": tools},
                "step": {"type": "string"},
                **{k: {"type": "string"} for k in FIELDS},
                "kind": {"type": "string", "enum": ["", *KINDS]},
                "priority": {"type": "string", "enum": ["", *PRIORITIES]},
            },
        }
        schema = {"type": "object", "additionalProperties": False, "required": ["steps"],
                  "properties": {"steps": {"type": "array", "items": step, "minItems": 1, "maxItems": MAX_STEPS}}}
        today = a._today()
        out = a.model.complete(
            [
                {
                    "role": "system",
                    "content": "You plan requests for ARC, a personal assistant. The request JSON gives today's date. Split the request into the separate actions it asks for, "
                    f"in the order the user wants them, at most {MAX_STEPS}. Each step uses exactly one tool from the catalog, with the same fields a single "
                    "request would use (due YYYY-MM-DD, time 24-hour HH:MM, minutes as digits, target: an app name or words from a file name). "
                    "step: a short label for the step, like 'Find your resume'. text: the user's words for just this step (for memory.remember, the fact). "
                    "Keep one action whole: a task or reminder title that contains 'and' is one step ('read and summarise chapter 3' is one title). "
                    "When a step says 'it', 'them' or 'that file', repeat the words that name the thing from the earlier step. "
                    "Words like 'then', 'after that' and 'and then' always start a new step: 'open notepad and then start a 25 minute focus session' is two steps "
                    "(desktop.open_app, then focus.start). If the request is really one action, return one step. Never invent steps the user didn't ask for. Return JSON only."
                    "\n\nCatalog (tool: what it does, and the fields it uses):\n" + a.tools.compact_catalog(tools),
                },
                {"role": "user", "content": json.dumps({"today": today, "recentConversation": recent, "request": text})},
            ],
            schema=schema,
            max_tokens=600,
        )
        steps = out.get("steps") if isinstance(out, dict) else None
        if not isinstance(steps, list):
            raise ToolError("The model did not return a plan.")
        return [s for s in steps if isinstance(s, dict)][:MAX_STEPS]

    def build(self, text: str, raw: list[dict[str, Any]]) -> Plan | str:
        """Validate every step before anything runs; a step that can't be validated stops the whole plan."""
        a = self.agent
        steps: list[Step] = []
        for i, s in enumerate(raw, 1):
            tool = str(s.get("tool", ""))
            words = str(s.get("text") or "").strip() or text
            label = (str(s.get("step") or "").strip() or tool)[:80]
            try:
                if tool in NOT_IN_PLAN:
                    raise ToolError("that step isn't an action.")
                spec = a.tools.get(tool)
                args = spec.validate(a._args_for(tool, s, words[:2000]))
                if tool in ("money.add", "money.budget") and not grounded(str(args.get("text", "")), text):
                    raise ToolError("that amount isn't one you said.")
            except ToolError as e:
                return f"I couldn't plan step {i} (“{label}”) safely: {e} Nothing was changed."
            steps.append(Step(i, tool, args, label))
        return Plan(text, steps)

    # ---- running --------------------------------------------------------------------------------------
    def _run_tool(self, step: Step) -> dict[str, Any]:
        a = self.agent
        spec = a.tools.get(step.tool)
        a.approvals.audit("plan_step", tool=step.tool, step=step.n)
        try:
            return spec.run(**step.args)
        except (ToolError, ConnectorError, MemoryStoreError, ModelError) as e:
            return {"reply": str(e) or "That step failed.", "failed": True}

    def advance(self, plan: Plan, i: int = 0) -> dict[str, Any]:
        """Run the plan from step index i until it finishes, stops, or reaches changes that need approval."""
        a = self.agent
        chunk: list[tuple[Step, Proposal]] = []
        lines: list[str] = []
        stopped = False
        while i < len(plan.steps):
            st = plan.steps[i]
            spec = a.tools.get(st.tool)
            if spec.effect == "read":
                if chunk:
                    break  # it should see the changes first
                out = self._run_tool(st)
                if out.get("proposal"):  # a read's own side offer is not part of the plan
                    a.approvals.reject(out["proposal"]["id"])
                    out["reply"] = _strip_offer(str(out.get("reply", "")))
                reply = str(out.get("reply", ""))
                files = (out.get("data") or {}).get("files") if isinstance(out.get("data"), dict) else None
                if files:
                    plan.files.extend(files)
                if out.get("failed") or reply.rstrip().endswith("?"):
                    st.status, st.note = ("failed" if out.get("failed") else "needs_you"), reply
                    lines.append(f"{st.n}. {st.label}: {reply}")
                    stopped = True
                    i += 1
                    break
                st.status, st.note = "done", reply
                lines.append(f"{st.n}. {st.label}: {reply}")
            else:
                out = self._run_tool(st)
                prop = out.get("proposal")
                p = a.approvals.take(prop["id"]) if prop else None
                if p is not None:
                    st.status, st.note = "waiting", p.summary
                    chunk.append((st, p))
                elif chunk:
                    break  # it may name something the waiting changes create: prepare it after they're applied
                else:
                    reply = str(out.get("reply", "")) or "That step couldn't be prepared."
                    files = (out.get("data") or {}).get("files") if isinstance(out.get("data"), dict) else None
                    if files:
                        plan.files.extend(files)
                    st.status, st.note = ("needs_you" if reply.rstrip().endswith("?") else "failed"), reply
                    lines.append(f"{st.n}. {st.label}: {reply}")
                    stopped = True
                    i += 1
                    break
            i += 1
        rest = plan.steps[i:]
        if stopped:
            for s in rest:
                s.status = "not_run"
            if rest:
                lines.append("I stopped there, so I didn't do: " + "; ".join(f"{s.n}. {s.label}" for s in rest) + ".")
            return self._result(plan, lines)
        if not chunk:
            return self._result(plan, lines)
        return self._offer(plan, chunk, i, lines)

    def _offer(self, plan: Plan, chunk: list[tuple[Step, Proposal]], resume: int, lines: list[str]) -> dict[str, Any]:
        a = self.agent
        later = plan.steps[resume:]
        summary = ("Approve " + ("this change" if len(chunk) == 1 else f"these {len(chunk)} changes") + ": "
                   + " ".join(f"{s.n}. {p.summary}" for s, p in chunk))
        preview = {"steps": [{"n": s.n, "tool": p.tool, "summary": p.summary} for s, p in chunk], "tools": [p.tool for _, p in chunk],
                   **({"then": [s.label for s in later]} if later else {})}

        def execute() -> dict[str, Any]:
            done: list[str] = []
            receipts: list[str] = []
            for s, p in chunk:
                try:
                    r = p.execute()
                except Exception as e:  # report, never pretend it worked
                    r = {"reply": str(e) or "That change failed.", "failed": True}
                if isinstance(r, dict) and r.get("receipt_id"):
                    receipts.append(str(r["receipt_id"]))
                if not isinstance(r, dict) or r.get("failed"):
                    s.status, s.note = "failed", str((r or {}).get("reply", "")) if isinstance(r, dict) else "failed"
                    left = [x for x, _ in chunk if x.status == "waiting"] + later
                    for x in left:
                        x.status = "not_run"
                    rid = a.group_receipt(receipts)
                    reply = (f"Done: {'; '.join(done) or 'nothing'}. Step {s.n} failed: {s.note}"
                             + (" I didn't do: " + "; ".join(f"{x.n}. {x.label}" for x in left) + "." if left else ""))
                    return {"reply": reply, "failed": True, "plan": plan.public(), **({"receipt_id": rid} if rid else {})}
                s.status, s.note = "approved", str(r.get("reply", ""))
                done.append(f"{s.n}. {s.note}")
            rid = a.group_receipt(receipts)
            out: dict[str, Any] = {"reply": " ".join(done) + (" Undo reverses all of it." if rid and len(receipts) > 1 else ""),
                                   "plan": plan.public(), **({"receipt_id": rid} if rid else {})}
            if later:
                nxt = self.advance(plan, resume)
                out["next"] = {k: v for k, v in nxt.items() if k in ("reply", "proposal", "plan", "data")}
            return out

        p = a.approvals.propose("plan.run", summary, preview, execute)
        lines.append(summary + " Nothing has changed yet." + (" After that: " + "; ".join(f"{s.n}. {s.label}" for s in later) + "." if later else ""))
        return {**self._result(plan, lines), "proposal": p.public()}

    def _result(self, plan: Plan, lines: list[str]) -> dict[str, Any]:
        out: dict[str, Any] = {"tool": "plan.run", "reply": "\n".join(lines), "plan": plan.public()}
        if plan.files:
            out["data"] = {"files": plan.files[-8:]}
        return out
