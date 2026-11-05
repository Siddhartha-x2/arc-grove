import { Activity as ActivityIcon, CircleDot, Link2, Star, User, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useArc, type Accent, type View } from "../store";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Logo({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <defs>
        <radialGradient id="lg" cx="38%" cy="32%" r="70%">
          <stop offset="0" stopColor="var(--planet-hi)" />
          <stop offset="0.6" stopColor="var(--planet-mid)" />
          <stop offset="1" stopColor="var(--planet-lo)" />
        </radialGradient>
      </defs>
      <circle cx="16" cy="16" r="7.5" fill="url(#lg)" />
      <ellipse cx="16" cy="16" rx="14" ry="4.2" transform="rotate(-18 16 16)" fill="none" stroke="#f4efe7" strokeWidth="1.6" strokeOpacity="0.85" />
    </svg>
  );
}

const SWATCHES: { id: Accent; color: string; label: string }[] = [
  { id: "dawn", color: "#e6a774", label: "Dawn" },
  { id: "amber", color: "#e7b75a", label: "Amber" },
  { id: "ember", color: "#c8663d", label: "Ember" },
];

export function TopBar() {
  const { status, overview, accent, setAccent, size, setSize } = useArc();
  const model = status?.model;
  const ready = model?.state === "ready";
  const initial = (overview?.name || "").trim().charAt(0).toUpperCase() || "·";
  return (
    <header className="flex items-center gap-4 px-5 pb-3 pt-4 sm:px-7">
      <Logo className="h-8 w-8 shrink-0" />
      <span className="eyebrow text-[var(--accent)]">ARC</span>
      <span className="hidden items-center gap-2 text-[0.74rem] text-bone-300 sm:inline-flex">
        <span className={cx("h-1.5 w-1.5 rounded-full", ready ? "bg-teal" : "bg-signal")} />
        {ready ? `${model?.name || "Local model"} · on this PC` : status ? "Local model offline" : "Connecting…"}
      </span>
      <div className="ml-auto flex items-center gap-1.5">
        <div className="hidden items-center gap-1 sm:flex" role="radiogroup" aria-label="Text size">
          {[0, 1, 2].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={size === n}
              title={["Comfortable text", "Larger text", "Largest text"][n]}
              onClick={() => setSize(n)}
              className={cx("focus-ring grid h-9 w-10 place-items-center rounded-xl serif transition", size === n ? "bg-[color-mix(in_oklab,var(--accent)_22%,var(--color-noir-800))] text-[var(--accent-soft)]" : "text-bone-300 hover:text-bone-100")}
              style={{ fontSize: `${1 + n * 0.12}rem` }}
            >
              Aa
            </button>
          ))}
        </div>
        <span className="mx-2 hidden h-6 w-px bg-white/10 sm:block" />
        <div className="flex items-center gap-2" role="radiogroup" aria-label="Accent colour">
          {SWATCHES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={accent === s.id}
              aria-label={s.label}
              title={s.label}
              onClick={() => setAccent(s.id)}
              className={cx("focus-ring h-6 w-6 rounded-full transition", accent === s.id ? "ring-2 ring-bone-50 ring-offset-2 ring-offset-[var(--color-noir-950)]" : "opacity-80 hover:opacity-100")}
              style={{ background: s.color }}
            />
          ))}
        </div>
        <span className="mx-2 h-6 w-px bg-white/10" />
        <Profile initial={initial} />
      </div>
    </header>
  );
}

function Profile({ initial }: { initial: string }) {
  const { overview, saveName, speak, setSpeak } = useArc();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setName(overview?.name || "");
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", away);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", esc);
    };
  }, [open, overview?.name]);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label="Profile and preferences"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="focus-ring grid h-9 w-9 place-items-center rounded-full bg-noir-800 text-[0.82rem] font-semibold text-bone-100 ring-1 ring-white/10 transition hover:ring-[var(--accent)]"
      >
        {initial === "·" ? <User className="h-4 w-4 text-bone-300" /> : initial}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="card absolute right-0 top-12 z-40 w-72 p-4"
            role="dialog"
            aria-label="Profile"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void saveName(name);
                setOpen(false);
              }}
            >
              <label className="text-[0.74rem] text-bone-400" htmlFor="arc-name">How ARC greets you</label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id="arc-name"
                  value={name}
                  maxLength={40}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="focus-ring min-w-0 flex-1 rounded-xl border border-white/10 bg-noir-900 px-3 py-2 text-[0.88rem] text-bone-50 outline-none placeholder:text-bone-500"
                />
                <button type="submit" className="pill pill-accent focus-ring">Save</button>
              </div>
            </form>
            <label className="mt-4 flex cursor-pointer items-center justify-between text-[0.86rem] text-bone-100">
              Speak replies in this window
              <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
            </label>
            <div className="mt-4 border-t border-white/[0.06] pt-3 text-[0.74rem] leading-relaxed text-bone-400">
              <p><kbd className="text-bone-200">Space</kbd> talk · <kbd className="text-bone-200">/</kbd> type · <kbd className="text-bone-200">Esc</kbd> stop</p>
              <p className="mt-1"><kbd className="text-bone-200">Ctrl + Alt + A</kbd> talk from any app</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const NAV: { id: View; label: string; icon: typeof Star }[] = [
  { id: "home", label: "Home", icon: CircleDot },
  { id: "memory", label: "Memory", icon: Star },
  { id: "connections", label: "Connections", icon: Link2 },
  { id: "activity", label: "Activity", icon: ActivityIcon },
];

export function Rail() {
  const { view, setView } = useArc();
  return (
    <nav aria-label="ARC" className="relative hidden w-[4.6rem] shrink-0 flex-col items-center gap-2 overflow-hidden rounded-l-[1.9rem] border-r border-white/[0.04] bg-noir-900 pt-5 md:flex">
      {NAV.map(({ id, label, icon: Icon }) => (
        <button key={id} type="button" aria-label={label} title={label} aria-current={view === id ? "page" : undefined} onClick={() => setView(id)} className="icon-btn focus-ring">
          <Icon className="h-[1.15rem] w-[1.15rem]" strokeWidth={1.7} />
        </button>
      ))}
      <svg viewBox="0 0 74 90" className="pointer-events-none absolute inset-x-0 bottom-0 h-24 w-full" preserveAspectRatio="none" aria-hidden>
        <path d="M0 52 C 16 74, 30 76, 42 58 C 52 44, 60 30, 74 34 L74 90 L0 90 Z" fill="color-mix(in oklab, var(--accent) 30%, #1a120c)" />
        <path d="M0 52 C 16 74, 30 76, 42 58 C 52 44, 60 30, 74 34" fill="none" stroke="var(--accent)" strokeOpacity="0.7" strokeWidth="1.2" />
      </svg>
    </nav>
  );
}

export function MobileNav() {
  const { view, setView } = useArc();
  return (
    <nav aria-label="ARC" className="flex justify-around border-t border-white/[0.05] bg-noir-900 py-1.5 md:hidden">
      {NAV.map(({ id, label, icon: Icon }) => (
        <button key={id} type="button" aria-label={label} aria-current={view === id ? "page" : undefined} onClick={() => setView(id)} className="icon-btn focus-ring">
          <Icon className="h-5 w-5" strokeWidth={1.7} />
        </button>
      ))}
    </nav>
  );
}

export function Toasts() {
  const { toasts, undo } = useArc();
  return (
    <div className="pointer-events-none fixed bottom-28 left-1/2 z-50 grid w-[min(92vw,30rem)] -translate-x-1/2 gap-2" role="status" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className={cx(
              "pointer-events-auto flex items-center gap-3 rounded-2xl border bg-noir-800/95 px-4 py-3 text-[0.86rem] text-bone-100 shadow-2xl backdrop-blur",
              t.tone === "bad" ? "border-signal/40" : "border-[color-mix(in_oklab,var(--accent)_35%,transparent)]",
            )}
          >
            <span className="flex-1 leading-snug">{t.text}</span>
            {t.receipt && (
              <button type="button" className="pill focus-ring" onClick={() => void undo(t.receipt!)}>
                Undo
              </button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function CloseButton({ onClick, label = "Close" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="icon-btn focus-ring h-8 w-8">
      <X className="h-4 w-4" />
    </button>
  );
}
