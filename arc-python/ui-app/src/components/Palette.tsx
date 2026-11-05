import {
  ArrowRight, Blocks, Moon, Boxes, CalendarClock, CalendarDays, Clock3, CornerDownLeft, Layers, ListTodo, MessageSquarePlus, Mic, Search, Settings, Sparkles, Square, Timer, Volume2, VolumeX, Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useArc, type View } from "../store";
import { cx } from "./ui";

type Item = { id: string; group: string; label: string; hint?: string; icon: typeof Search; run: () => void; keywords?: string };

export const SLASH = [
  { cmd: "/today", label: "Brief me on today", icon: CalendarClock },
  { cmd: "/tasks", label: "My Grove tasks", icon: ListTodo },
  { cmd: "/schedule", label: "Today's Grove Clock", icon: Clock3 },
  { cmd: "/focus", label: "My focus this week", icon: Timer },
  { cmd: "/memory", label: "Everything ARC remembers", icon: Layers },
];

export function Palette() {
  const arc = useArc();
  const { palette, setPalette } = arc;
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (palette) {
      setQ("");
      setSel(0);
      requestAnimationFrame(() => input.current?.focus());
    }
  }, [palette]);

  const items = useMemo<Item[]>(() => {
    const close = (fn: () => void) => () => {
      setPalette(false);
      fn();
    };
    const go = (v: View) => close(() => arc.setView(v));
    const pending = arc.status?.pending.length || 0;
    const base: Item[] = [
      { id: "new", group: "Actions", label: "New conversation", icon: MessageSquarePlus, run: close(arc.newChat), keywords: "clear reset chat" },
      { id: "talk", group: "Actions", label: "Talk to ARC", hint: "Space", icon: Mic, run: close(() => arc.pressTalk()), keywords: "voice speak listen mic" },
      ...(pending ? [{ id: "review", group: "Actions", label: `Review ${pending} waiting change${pending === 1 ? "" : "s"}`, hint: "Y / N", icon: Zap, run: go("actions") }] : []),
      ...(arc.speaking ? [{ id: "stop", group: "Actions", label: "Stop speaking", hint: "Esc", icon: Square, run: close(arc.stopSpeaking) }] : []),
      { id: "voice", group: "Actions", label: arc.speak ? "Turn spoken replies off" : "Turn spoken replies on", icon: arc.speak ? VolumeX : Volume2, run: close(() => arc.setSpeak(!arc.speak)), keywords: "sound mute" },
      { id: "ambient", group: "Actions", label: "Ambient mode", hint: "any key wakes", icon: Moon, run: close(() => arc.setAmbient(true)), keywords: "screensaver clock idle display desk" },
      ...SLASH.map((s) => ({ id: s.cmd, group: "Ask", label: s.label, hint: s.cmd, icon: s.icon, run: close(() => void arc.send(s.cmd)), keywords: s.cmd })),
      { id: "plan", group: "Ask", label: "What should I focus on next?", icon: Sparkles, run: close(() => void arc.send("What should I focus on next?")) },
      { id: "v-chat", group: "Go to", label: "Chat", icon: CalendarDays, run: go("chat") },
      { id: "v-memory", group: "Go to", label: "Memory", icon: Layers, run: go("memory") },
      { id: "v-actions", group: "Go to", label: "Actions", icon: Zap, run: go("actions") },
      { id: "v-int", group: "Go to", label: "Integrations", icon: Blocks, run: go("integrations") },
      { id: "v-skills", group: "Go to", label: "Skills", icon: Boxes, run: go("skills") },
      { id: "v-settings", group: "Go to", label: "Settings", icon: Settings, run: go("settings"), keywords: "name voice day preferences" },
    ];
    const needle = q.trim().toLowerCase();
    const found = needle ? base.filter((i) => `${i.label} ${i.keywords || ""} ${i.hint || ""}`.toLowerCase().includes(needle)) : base;
    // Anything typed can always go straight to ARC.
    // A command whose name starts with the text wins Enter; otherwise asking comes first.
    if (needle && !needle.startsWith("/")) {
      const ask: Item = { id: "ask", group: "Ask ARC", label: q.trim(), hint: found.length ? undefined : "Enter", icon: ArrowRight, run: close(() => void arc.send(q)) };
      if (found.some((i) => i.label.toLowerCase().startsWith(needle))) found.push(ask);
      else found.unshift(ask);
    }
    return found;
  }, [arc, q, setPalette]);

  useEffect(() => setSel(0), [q]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((s) => Math.min(items.length - 1, s + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      items[sel]?.run();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setPalette(false);
    }
  };

  let lastGroup = "";
  return (
    <AnimatePresence>
      {palette && (
        <motion.div className="fixed inset-0 z-50 flex flex-col items-center bg-black/55 px-4 pt-[14vh] backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={() => setPalette(false)}>
          <motion.div
            role="dialog"
            aria-label="Command palette"
            initial={{ y: -10, scale: 0.98 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: -6, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            onMouseDown={(e) => e.stopPropagation()}
            className="w-full max-w-[620px] overflow-hidden rounded-3xl border border-white/10 bg-ink-850/95 shadow-[0_40px_120px_-30px_rgb(0_0_0/0.9),0_0_0_1px_rgb(229_173_85/0.12)] backdrop-blur-2xl"
          >
            <div className="flex items-center gap-3 border-b border-white/[0.07] px-5 py-4">
              <Search className="h-5 w-5 text-gold-300" />
              <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Ask ARC, or jump to anything…" aria-label="Command" className="flex-1 bg-transparent text-[16px] text-sand-50 outline-none placeholder:text-sand-500" />
              <kbd className="rounded-md border border-white/10 px-1.5 py-0.5 text-[11px] text-sand-400">Esc</kbd>
            </div>
            <ul className="max-h-[52vh] overflow-y-auto p-2" role="listbox">
              {items.map((it, i) => {
                const header = it.group !== lastGroup ? it.group : null;
                lastGroup = it.group;
                return (
                  <li key={it.id}>
                    {header && <div className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-sand-500">{header}</div>}
                    <button
                      type="button"
                      role="option"
                      aria-selected={i === sel}
                      onMouseMove={() => setSel(i)}
                      onClick={it.run}
                      className={cx("flex w-full items-center gap-3.5 rounded-xl px-3 py-2.5 text-left text-[14.5px] transition-colors", i === sel ? "bg-gold-400/10 text-sand-50" : "text-sand-200")}
                    >
                      <it.icon className={cx("h-[18px] w-[18px] shrink-0", i === sel ? "text-gold-300" : "text-sand-400")} strokeWidth={1.7} />
                      <span className="flex-1 truncate">{it.label}</span>
                      {it.hint && <span className="text-[12px] text-sand-500">{it.hint}</span>}
                      {i === sel && <CornerDownLeft className="h-3.5 w-3.5 text-gold-300" />}
                    </button>
                  </li>
                );
              })}
              {!items.length && <li className="px-4 py-6 text-center text-[14px] text-sand-500">Nothing matches.</li>}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
