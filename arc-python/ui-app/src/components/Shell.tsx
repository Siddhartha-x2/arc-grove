import { Activity as ActivityIcon, LayoutDashboard, Link2, Settings2, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useArc, type Accent, type Phase, type View } from "../store";
import { SceneOptions } from "./Scene";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** ARC's mark: the copper planet with a tilted ring that passes in front of it (same drawing as the app icon). */
export function Logo({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <defs>
        <radialGradient id="arc-planet" cx="38%" cy="32%" r="72%">
          <stop offset="0" stopColor="var(--planet-hi)" />
          <stop offset="0.6" stopColor="var(--planet-mid)" />
          <stop offset="1" stopColor="var(--planet-lo)" />
        </radialGradient>
        <clipPath id="arc-back"><rect x="0" y="0" width="64" height="32" transform="rotate(-20 32 32)" /></clipPath>
        <clipPath id="arc-front"><rect x="0" y="32" width="64" height="32" transform="rotate(-20 32 32)" /></clipPath>
      </defs>
      <g clipPath="url(#arc-back)"><ellipse cx="32" cy="32" rx="30" ry="8.6" transform="rotate(-20 32 32)" fill="none" stroke="#f6ecdf" strokeOpacity="0.85" strokeWidth="3" /></g>
      <circle cx="32" cy="32" r="18.5" fill="url(#arc-planet)" />
      <g clipPath="url(#arc-front)"><ellipse cx="32" cy="32" rx="30" ry="8.6" transform="rotate(-20 32 32)" fill="none" stroke="#f6ecdf" strokeWidth="3" /></g>
    </svg>
  );
}

const PHASE_TEXT: Record<Phase, string> = { ready: "Ready", listening: "Listening", thinking: "Thinking", working: "Working", speaking: "Speaking", offline: "Reconnecting" };

/** What ARC is doing right now: the mark, with a ring that breathes while it's busy. */
export function Presence() {
  const { phase, level } = useArc();
  const busy = phase !== "ready" && phase !== "offline";
  return (
    <div className="flex items-center gap-2.5" role="status" aria-live="polite">
      <span className="relative grid h-9 w-9 place-items-center">
        {busy && (
          <motion.span
            className="absolute inset-0 rounded-full border border-[var(--accent)]"
            animate={{ scale: phase === "listening" ? 1 + level * 0.5 : [1, 1.18, 1], opacity: [0.7, 0.25, 0.7] }}
            transition={{ duration: 1.6, repeat: Infinity }}
          />
        )}
        <Logo className="h-8 w-8" />
      </span>
      <span className={cx("text-[0.8rem] font-semibold", phase === "offline" ? "text-signal" : busy ? "text-[var(--accent-soft)]" : "text-bone-200")}>{PHASE_TEXT[phase]}</span>
    </div>
  );
}

const NAV: { id: View; label: string; icon: typeof Sparkles }[] = [
  { id: "home", label: "Today", icon: LayoutDashboard },
  { id: "memory", label: "Memory", icon: Sparkles },
  { id: "connections", label: "Connections", icon: Link2 },
  { id: "activity", label: "Activity", icon: ActivityIcon },
];

function SystemRow({ label, detail, tone }: { label: string; detail: string; tone: "ok" | "bad" | "off" }) {
  return (
    <li className="flex items-center gap-2.5 py-1" title={`${label}: ${detail}`}>
      <span className={cx("dot", `dot-${tone}`)} />
      <span className="min-w-0 flex-1 truncate text-[0.78rem] text-bone-200">{label}</span>
      <span className="truncate text-[0.7rem] text-bone-400">{detail}</span>
    </li>
  );
}

export function Sidebar() {
  const { view, setView, status, memories, pending, recording } = useArc();
  const model = status?.model;
  const grove = status?.connectors.grove?.state;
  const cal = status?.connectors["google-calendar"]?.state;
  const counts: Partial<Record<View, number>> = { memory: memories.length, home: pending.length };
  return (
    <aside className="hidden w-[15.5rem] shrink-0 flex-col border-r border-white/[0.06] bg-[#09090b] px-3 py-4 md:flex" aria-label="ARC">
      <div className="flex items-center gap-2.5 px-2 pb-6 pt-1">
        <Logo className="h-8 w-8" />
        <div className="leading-none">
          <p className="text-[1.02rem] font-bold tracking-[0.18em] text-bone-50">ARC</p>
          <p className="mt-1 text-[0.66rem] text-bone-400">Personal assistant</p>
        </div>
      </div>
      <nav className="flex flex-col gap-0.5">
        {NAV.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" aria-current={view === id ? "page" : undefined} onClick={() => setView(id)} className="nav-item focus-ring">
            <Icon className="h-[1.05rem] w-[1.05rem]" strokeWidth={1.8} />
            <span className="flex-1 text-left">{label}</span>
            {!!counts[id] && (
              <span className={cx("num text-[0.7rem]", id === "home" ? "badge badge-medium" : "text-bone-400")} title={id === "home" ? "Waiting for your approval" : undefined}>
                {counts[id]}
              </span>
            )}
          </button>
        ))}
      </nav>
      <div className="mt-auto">
        <p className="label px-2 pb-1.5">System</p>
        <ul className="px-2">
          <SystemRow label="Local model" detail={model?.state === "ready" ? model.name || "Ready" : status ? "Offline" : "…"} tone={model?.state === "ready" ? "ok" : status ? "bad" : "off"} />
          <SystemRow label="Grove" detail={grove === "connected" ? "Connected" : grove === "not-connected" || !grove ? "Not connected" : "Unreachable"} tone={grove === "connected" ? "ok" : grove && grove !== "not-connected" ? "bad" : "off"} />
          <SystemRow label="Calendar" detail={cal === "connected" ? "Connected" : "Off"} tone={cal === "connected" ? "ok" : "off"} />
          <SystemRow label="Microphone" detail={recording ? "Listening" : "Closed"} tone={recording ? "bad" : "off"} />
        </ul>
        <div className="divider mx-2 mt-3 pt-3">
          <Profile />
        </div>
      </div>
    </aside>
  );
}

const SWATCHES: { id: Accent; color: string; label: string }[] = [
  { id: "dawn", color: "#e6a774", label: "Dawn" },
  { id: "amber", color: "#e7b75a", label: "Amber" },
  { id: "ember", color: "#c8663d", label: "Ember" },
];

function Profile() {
  const { overview, saveName, speak, setSpeak, accent, setAccent, size, setSize } = useArc();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const shown = (overview?.name || "").trim();
  useEffect(() => {
    if (!open) return;
    setName(shown);
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", away);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", esc);
    };
  }, [open, shown]);
  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} aria-label="Profile and preferences" onClick={() => setOpen((o) => !o)} className="nav-item focus-ring h-11 px-1.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-noir-800 text-[0.8rem] font-bold text-bone-50 ring-1 ring-white/10">{shown.charAt(0).toUpperCase() || "·"}</span>
        <span className="min-w-0 flex-1 truncate text-left text-[0.84rem] text-bone-100">{shown || "Set your name"}</span>
        <Settings2 className="h-4 w-4" strokeWidth={1.8} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.14 }}
            className="panel absolute bottom-14 left-0 z-40 w-[17rem] p-4 shadow-2xl shadow-black/60"
            role="dialog"
            aria-label="Preferences"
          >
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await saveName(name);
              }}
            >
              <label className="label" htmlFor="arc-name">Your name</label>
              <div className="mt-1.5 flex gap-2">
                <input id="arc-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="How ARC greets you" className="field min-w-0 flex-1" />
                <button type="submit" className="btn btn-primary focus-ring">Save</button>
              </div>
            </form>
            <p className="label mt-4">Accent</p>
            <div className="mt-2 flex gap-2" role="radiogroup" aria-label="Accent colour">
              {SWATCHES.map((s) => (
                <button key={s.id} type="button" role="radio" aria-checked={accent === s.id} aria-label={s.label} title={s.label} onClick={() => setAccent(s.id)}
                  className={cx("focus-ring h-6 w-6 rounded-full transition", accent === s.id ? "ring-2 ring-bone-50 ring-offset-2 ring-offset-noir-900" : "opacity-75 hover:opacity-100")}
                  style={{ background: s.color }} />
              ))}
            </div>
            <p className="label mt-4">Text size</p>
            <div className="mt-2 grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Text size">
              {["Default", "Large", "Larger"].map((l, n) => (
                <button key={l} type="button" role="radio" aria-checked={size === n} onClick={() => setSize(n)} className={cx("btn btn-sm focus-ring", size === n && "border-[var(--accent)] text-[var(--accent-soft)]")}>
                  {l}
                </button>
              ))}
            </div>
            <p className="label mt-4">Scene</p>
            <SceneOptions />
            <label className="mt-4 flex cursor-pointer items-center justify-between text-[0.82rem] text-bone-100">
              Speak replies aloud
              <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
            </label>
            <div className="divider mt-4 space-y-1 pt-3 text-[0.72rem] text-bone-400">
              <p><kbd className="text-bone-200">/</kbd> type a message · <kbd className="text-bone-200">Space</kbd> hold to talk</p>
              <p><kbd className="text-bone-200">Ctrl + Alt + A</kbd> talk from any app</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function MobileNav() {
  const { view, setView } = useArc();
  return (
    <nav aria-label="ARC" className="flex border-t border-white/[0.06] bg-noir-950 md:hidden">
      {NAV.map(({ id, label, icon: Icon }) => (
        <button key={id} type="button" aria-current={view === id ? "page" : undefined} onClick={() => setView(id)}
          className={cx("focus-ring flex flex-1 flex-col items-center gap-1 py-2.5 text-[0.68rem]", view === id ? "text-[var(--accent)]" : "text-bone-400")}>
          <Icon className="h-5 w-5" strokeWidth={1.8} />
          {label}
        </button>
      ))}
    </nav>
  );
}

export function Toasts() {
  const { toasts, undo } = useArc();
  return (
    <div className="pointer-events-none fixed bottom-6 right-6 z-50 grid w-[min(92vw,24rem)] gap-2" role="status" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.16 }}
            className={cx("panel pointer-events-auto flex items-center gap-3 px-4 py-3 text-[0.84rem] text-bone-100 shadow-2xl shadow-black/60", t.tone === "bad" && "border-signal/40")}
          >
            <span className={cx("dot", t.tone === "bad" ? "dot-bad" : "dot-ok")} />
            <span className="flex-1 leading-snug">{t.text}</span>
            {t.receipt && (
              <button type="button" className="btn btn-sm focus-ring" onClick={() => void undo(t.receipt!)}>
                Undo
              </button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
