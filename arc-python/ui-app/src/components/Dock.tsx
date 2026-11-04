import { Check, ShieldCheck, Undo2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { useArc } from "../store";

const typing = () => ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName || "");

/** The next change waiting for you, docked above the composer: Y approves, N rejects. */
export function DecisionDock() {
  const { status, decisions, decide, palette } = useArc();
  const waiting = (status?.pending || []).filter((p) => !decisions[p.id]);
  const p = waiting[0];
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!p) return;
    const onKey = (e: KeyboardEvent) => {
      if (typing() || palette || e.ctrlKey || e.metaKey || e.altKey || busy) return;
      const k = e.key.toLowerCase();
      if (k === "y" || k === "n") {
        e.preventDefault();
        setBusy(true);
        void decide(p.id, k === "y" ? "confirm" : "reject").finally(() => setBusy(false));
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [p, decide, palette, busy]);

  return (
    <AnimatePresence>
      {p && (
        <motion.div
          key={p.id}
          initial={{ opacity: 0, y: 12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.98 }}
          transition={{ type: "spring", stiffness: 380, damping: 32 }}
          className="mb-3 flex w-full max-w-[820px] items-center gap-4 rounded-2xl border border-gold-400/35 bg-[linear-gradient(120deg,rgb(229_173_85/0.14),rgb(18_14_9/0.92)_55%)] px-4 py-3 shadow-[0_18px_50px_-24px_rgb(229_173_85/0.45)] backdrop-blur-xl"
          role="region"
          aria-label="Waiting for your approval"
        >
          <ShieldCheck className="h-5 w-5 shrink-0 text-gold-300" />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-gold-300">
              Needs your OK{waiting.length > 1 ? ` · 1 of ${waiting.length}` : ""}
            </div>
            <div className="truncate text-[14px] text-sand-50">{p.summary}</div>
          </div>
          <button type="button" disabled={busy} onClick={() => (setBusy(true), void decide(p.id, "reject").finally(() => setBusy(false)))} className="btn-ghost !px-3 !py-1.5" title="Reject (N)">
            <X className="h-4 w-4" /> <span className="hidden sm:inline">Reject</span> <kbd className="hidden text-[10.5px] text-sand-500 sm:inline">N</kbd>
          </button>
          <button type="button" disabled={busy} onClick={() => (setBusy(true), void decide(p.id, "confirm").finally(() => setBusy(false)))} className="btn-gold !px-3 !py-1.5" title="Approve (Y)">
            <Check className="h-4 w-4" /> <span className="hidden sm:inline">Approve</span> <kbd className="hidden text-[10.5px] opacity-60 sm:inline">Y</kbd>
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const SECONDS = 8;

/** After a change is applied: a short window to take it back (U). */
export function UndoBar() {
  const { undoBar, setUndoBar, undo } = useArc();
  const [left, setLeft] = useState(SECONDS);

  useEffect(() => {
    if (!undoBar) return;
    setLeft(SECONDS);
    const started = Date.now();
    const t = setInterval(() => {
      const l = SECONDS - (Date.now() - started) / 1000;
      if (l <= 0) setUndoBar(null);
      else setLeft(l);
    }, 100);
    const onKey = (e: KeyboardEvent) => {
      if (!typing() && e.key.toLowerCase() === "u" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        void undo(undoBar.receipt);
      }
    };
    addEventListener("keydown", onKey);
    return () => {
      clearInterval(t);
      removeEventListener("keydown", onKey);
    };
  }, [undoBar, setUndoBar, undo]);

  const r = 9;
  const c = 2 * Math.PI * r;
  return (
    <AnimatePresence>
      {undoBar && (
        <motion.div
          key={undoBar.id}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 10 }}
          className="fixed bottom-24 left-1/2 z-40 flex w-[min(560px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded-2xl border border-mint-400/25 bg-ink-800/95 px-4 py-3 shadow-2xl backdrop-blur-xl md:bottom-8"
          role="status"
        >
          <Check className="h-4 w-4 shrink-0 text-mint-400" />
          <span className="flex-1 truncate text-[13.5px] text-sand-100">{undoBar.text}</span>
          <button type="button" onClick={() => void undo(undoBar.receipt)} className="inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-[13px] font-semibold text-gold-200 hover:bg-white/[0.06]">
            <svg viewBox="0 0 24 24" className="h-5 w-5 -rotate-90" aria-hidden>
              <circle cx="12" cy="12" r={r} fill="none" stroke="rgb(255 255 255 / 0.1)" strokeWidth="2" />
              <circle cx="12" cy="12" r={r} fill="none" stroke="#efc77a" strokeWidth="2" strokeDasharray={c} strokeDashoffset={c * (1 - left / SECONDS)} strokeLinecap="round" />
            </svg>
            <Undo2 className="h-4 w-4" /> Undo <kbd className="text-[10.5px] text-sand-500">U</kbd>
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
