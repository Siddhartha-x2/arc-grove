import { ArrowRight, Check, CircleSlash, Mic, ShieldCheck, Undo2, X } from "lucide-react";
import { motion } from "motion/react";
import { fmtMinutes, type Proposal } from "../api";
import { useArc, type Decision } from "../store";
import { cx } from "./ui";

const LABEL: Record<string, string> = {
  "grove.create_task": "Grove · New task", "grove.reschedule_task": "Grove · Reschedule", "grove.set_priority": "Grove · Priority",
  "grove.complete_task": "Grove · Complete", "grove.delete_task": "Grove · Delete", "grove.schedule_block": "Grove Clock",
  "grove.remove_block": "Grove Clock · Remove", "memory.remember": "Memory", "desktop.open_app": "Open app",
};

function show(v: unknown): string {
  if (v === null || v === undefined) return "Nothing";
  if (typeof v !== "object") return String(v);
  const o = v as Record<string, unknown>;
  if (typeof o.s === "number" && typeof o.e === "number") return `${o.title ? `${o.title} · ` : ""}${fmtMinutes(o.s * 60)} – ${fmtMinutes(o.e * 60)}`;
  return Object.entries(o).map(([k, x]) => `${k} ${x}`).join(" · ");
}

function Diff({ preview }: { preview: Record<string, unknown> }) {
  const chip = "rounded-lg px-2.5 py-1 text-[12.5px] font-medium";
  if ("after" in preview)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className={cx(chip, "bg-rose-400/10 text-rose-300 line-through decoration-rose-300/60")}>{show(preview.before)}</span>
        <ArrowRight className="h-3.5 w-3.5 text-sand-500" />
        <span className={cx(chip, "bg-mint-400/10 text-mint-400")}>{show(preview.after)}</span>
      </div>
    );
  const v = preview.create ?? preview.text ?? preview.remove;
  if (v === undefined) return null;
  return <span className={cx(chip, preview.remove ? "bg-rose-400/10 text-rose-300" : "bg-mint-400/10 text-mint-400")}>{show(v)}</span>;
}

export function ProposalCard({ p, decision }: { p: Proposal; decision?: Decision }) {
  const { decide, undo, undone } = useArc();
  const destructive = p.tool === "grove.delete_task" || p.tool === "grove.remove_block";
  const done = decision?.decision === "confirm" && !decision.failed;
  const rejected = decision?.decision === "reject";
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: rejected ? 0.6 : 1, y: 0 }}
      className={cx(
        "mt-2 max-w-[640px] overflow-hidden rounded-2xl border p-4",
        !decision && "border-gold-400/35 bg-[linear-gradient(160deg,rgb(229_173_85/0.10),rgb(255_255_255/0.015)_60%)]",
        done && "border-mint-400/30 bg-[linear-gradient(160deg,rgb(69_212_154/0.07),rgb(255_255_255/0.015)_60%)]",
        rejected && "border-white/10 bg-white/[0.02]",
        decision?.failed && "border-rose-400/40 bg-rose-400/[0.04]",
      )}
    >
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em]">
        {done ? <Check className="h-3.5 w-3.5 text-mint-400" /> : rejected ? <CircleSlash className="h-3.5 w-3.5 text-sand-500" /> : <ShieldCheck className="h-3.5 w-3.5 text-gold-300" />}
        <span className={done ? "text-mint-400" : rejected ? "text-sand-500" : decision?.failed ? "text-rose-400" : "text-gold-300"}>
          {done ? "Done · " : rejected ? "Rejected · " : decision?.failed ? "Not changed · " : ""}
          {LABEL[p.tool] || p.tool}
        </span>
      </div>
      <p className="mt-2 text-[15px] font-medium leading-snug text-sand-50">{p.summary}</p>
      {p.preview && <div className="mt-3"><Diff preview={p.preview} /></div>}
      {!decision ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className="btn-gold" onClick={() => decide(p.id, "confirm")}>
            <Check className="h-4 w-4" /> {destructive ? "Approve change" : "Approve"}
          </button>
          <button type="button" className="btn-ghost" onClick={() => decide(p.id, "reject")}>
            <X className="h-4 w-4" /> Reject
          </button>
          {p.voice_ok !== undefined && (
            <span className={cx("ml-1 inline-flex items-center gap-1.5 text-[12px]", p.voice_ok ? "text-gold-200/80" : "text-sand-500")}>
              {p.voice_ok ? <><Mic className="h-3.5 w-3.5" /> or just say “yes”</> : "Approve here — not by voice"}
            </span>
          )}
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className="text-[13.5px] text-sand-400">{decision.reply}</p>
          {done && decision.receipt && (undone[decision.receipt] ? (
            <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-[12px] text-sand-400">Undone</span>
          ) : (
            <button type="button" className="btn-ghost !py-1.5" onClick={() => undo(decision.receipt!)}>
              <Undo2 className="h-3.5 w-3.5" /> Undo
            </button>
          ))}
        </div>
      )}
    </motion.div>
  );
}
