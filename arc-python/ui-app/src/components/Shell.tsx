import {
  AudioLines, Bell, Blocks, Search, Boxes, CalendarDays, ChevronRight, Code2, Cpu, Folder, Layers, Leaf, Link2, MessageSquare, Monitor, Play, Settings, Sparkles, Target, Volume2, VolumeX, Zap,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { fmtMinutes } from "../api";
import { useArc, type View } from "../store";
import { TodayStrip } from "./TodayStrip";
import { cx, IconButton, Mark, Panel, StatusDot } from "./ui";

const NAV: { view: View; label: string; icon: typeof MessageSquare }[] = [
  { view: "chat", label: "Chat", icon: MessageSquare },
  { view: "memory", label: "Memory", icon: Layers },
  { view: "actions", label: "Actions", icon: Zap },
  { view: "integrations", label: "Integrations", icon: Blocks },
  { view: "skills", label: "Skills", icon: Boxes },
];

const PHASE_TEXT: Record<string, string> = {
  idle: "Ready", wake: "Listening for “Hey Arc”", active: "In a conversation", recording: "Hearing you", thinking: "Thinking", processing: "Thinking",
  working: "Working", speaking: "Speaking", muted: "Microphone muted", offline: "Not reachable", error: "Needs attention",
};

function NavItem({ view, label, Icon, badge }: { view: View; label: string; Icon: typeof MessageSquare; badge?: number }) {
  const { view: current, setView } = useArc();
  const active = current === view;
  return (
    <button
      type="button"
      onClick={() => setView(view)}
      aria-current={active ? "page" : undefined}
      className={cx(
        "group relative flex w-full items-center gap-4 rounded-2xl px-4 py-3 text-[15px] transition-colors lg:px-5",
        active ? "text-sand-50" : "text-sand-300 hover:bg-white/[0.035] hover:text-sand-100",
      )}
    >
      {active && (
        <motion.span
          layoutId="nav-active"
          className="absolute inset-0 rounded-2xl border border-gold-400/40 bg-[linear-gradient(180deg,rgb(229_173_85/0.12),rgb(229_173_85/0.04))] shadow-[inset_0_0_24px_rgb(229_173_85/0.08)]"
          transition={{ type: "spring", stiffness: 420, damping: 36 }}
        />
      )}
      <Icon className={cx("relative h-[21px] w-[21px] shrink-0", active ? "text-gold-300" : "text-sand-300")} strokeWidth={1.6} />
      <span className="relative hidden lg:inline">{label}</span>
      {!!badge && <span className="relative ml-auto hidden min-w-5 rounded-full bg-gold-400 px-1.5 text-center text-[11px] font-semibold text-[#1f1407] lg:inline">{badge}</span>}
      {!!badge && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-gold-400 lg:hidden" />}
    </button>
  );
}

export function Sidebar() {
  const { status, phase, online } = useArc();
  const pending = status?.pending.length || 0;
  return (
    <nav aria-label="ARC" className="hidden h-full flex-col border-r border-white/[0.06] bg-[linear-gradient(180deg,rgb(255_255_255/0.018),transparent_40%)] px-3 py-7 md:flex lg:px-5">
      <div className="mb-9 flex items-center justify-center gap-3 lg:justify-start lg:px-2">
        <Mark className="h-11 w-11 drop-shadow-[0_6px_18px_rgb(229_173_85/0.3)]" />
        <div className="hidden lg:block">
          <div className="text-[20px] font-semibold tracking-[0.34em] text-sand-50">ARC</div>
          <div className="mt-0.5 text-[12px] text-sand-400">Your Personal AI</div>
        </div>
      </div>
      <div className="space-y-1.5">
        {NAV.map((n) => <NavItem key={n.view} view={n.view} label={n.label} Icon={n.icon} badge={n.view === "actions" ? pending : undefined} />)}
        <div className="!my-4 mx-3 h-px bg-white/[0.06]" />
        <NavItem view="settings" label="Settings" Icon={Settings} />
      </div>
      <div className="mt-auto flex items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-3 lg:px-4 lg:py-3.5">
        <div className="hidden min-w-0 lg:block">
          <div className="flex items-center gap-2 text-[14px] font-medium text-sand-50">
            <span className={cx("h-1.5 w-1.5 rounded-full", online ? "bg-gold-300 shadow-[0_0_10px_2px] shadow-gold-400/60" : "bg-sand-600")} />
            {online ? "ARC Online" : "ARC Offline"}
          </div>
          <div className="mt-0.5 truncate pl-3.5 text-[12.5px] text-sand-400">{PHASE_TEXT[phase] || phase}</div>
        </div>
        <AudioLines className={cx("mx-auto h-6 w-6 text-gold-300 lg:mx-0", (phase === "speaking" || phase === "recording") && "animate-pulse")} strokeWidth={1.6} />
      </div>
    </nav>
  );
}

export function MobileNav() {
  const { view, setView, status } = useArc();
  const items = [...NAV, { view: "settings" as View, label: "Settings", icon: Settings }];
  return (
    <nav aria-label="ARC" className="flex items-center justify-around border-t border-white/[0.07] bg-ink-900/95 px-2 py-2 backdrop-blur-xl md:hidden">
      {items.map(({ view: v, label, icon: Icon }) => (
        <button key={v} type="button" aria-label={label} aria-current={view === v ? "page" : undefined} onClick={() => setView(v)} className={cx("relative grid h-11 w-11 place-items-center rounded-xl", view === v ? "bg-gold-400/10 text-gold-300 ring-1 ring-gold-400/40" : "text-sand-300")}>
          <Icon className="h-5 w-5" strokeWidth={1.7} />
          {v === "actions" && !!status?.pending.length && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-gold-400" />}
        </button>
      ))}
    </nav>
  );
}

export function Corner() {
  const { speak, setSpeak, status, setView, overview, toast, setPalette } = useArc();
  const pending = status?.pending.length || 0;
  const initials = (overview?.name || "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
  return (
    <div className="fixed right-4 top-4 z-30 flex items-center gap-2.5 sm:right-7 sm:top-6 sm:gap-3">
      <button type="button" onClick={() => setPalette(true)} title="Commands (Ctrl K)" className="hidden h-11 items-center gap-3 rounded-full border border-white/[0.08] bg-white/[0.03] pl-4 pr-2 text-[13px] text-sand-400 transition hover:border-white/15 hover:text-sand-200 lg:flex">
        <Search className="h-4 w-4" /> Search or ask
        <kbd className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-sand-300">Ctrl K</kbd>
      </button>
      <IconButton aria-pressed={speak} title={speak ? "Replies are spoken (click for text only)" : "Replies are text only (click to speak them)"} onClick={() => (setSpeak(!speak), toast(!speak ? "ARC will speak replies." : "Replies are text only."))}>
        {speak ? <Volume2 className="h-[19px] w-[19px]" strokeWidth={1.7} /> : <VolumeX className="h-[19px] w-[19px] text-sand-500" strokeWidth={1.7} />}
      </IconButton>
      <IconButton title={pending ? `${pending} change${pending === 1 ? "" : "s"} waiting for you` : "Nothing waiting"} onClick={() => setView("actions")}>
        <Bell className="h-[19px] w-[19px]" strokeWidth={1.7} />
        {!!pending && <span className="absolute right-[11px] top-[10px] h-2 w-2 rounded-full bg-[#ff9b3d] shadow-[0_0_8px_#ff9b3d]" />}
      </IconButton>
      <button type="button" title="Settings" onClick={() => setView("settings")} className="grid h-11 w-11 place-items-center rounded-full border border-white/[0.08] bg-[#2a2620] text-[15px] font-semibold tracking-wide text-sand-50 transition hover:border-white/20">
        {initials || <span className="text-sand-300">·</span>}
      </button>
    </div>
  );
}

const SYSTEMS = [
  { key: "grove", name: "Grove", icon: Leaf },
  { key: "google-calendar", name: "Calendar", icon: CalendarDays },
  { key: "github", name: "GitHub", icon: Code2 },
  { key: "files", name: "Files", icon: Folder },
  { key: "desktop", name: "Local System", icon: Monitor },
];

function Clock() {
  const { overview, status } = useArc();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10000);
    return () => clearInterval(t);
  }, []);
  const tz = overview?.time_zone;
  const opt = tz ? { timeZone: tz } : {};
  const parts = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...opt }).split(" ");
  const date = now.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", ...opt });
  return (
    <Panel className="flex items-center gap-5 px-6 py-5">
      <CalendarDays className="h-10 w-10 shrink-0 text-sand-200" strokeWidth={1.2} />
      <div className="min-w-0">
        <div className="text-[32px] font-semibold leading-none tracking-[-0.02em] text-sand-50 tabular-nums">
          {parts[0]}<span className="ml-1 text-[17px] font-medium text-sand-200">{parts[1]}</span>
        </div>
        <div className="mt-2 truncate text-[13px] text-sand-400">{date}{tz ? ` · ${tz === "Asia/Kolkata" ? "IST" : tz}` : ""}</div>
      </div>
      <div className="ml-auto text-right">
        <div className="flex items-center justify-end gap-1.5 text-[12px] text-sand-400"><Cpu className="h-3.5 w-3.5" />Local model</div>
        <div className="mt-1 text-[15px] font-medium text-sand-50">{status?.model.state === "ready" ? status.model.name || "Qwen" : status ? status.model.state : "…"}</div>
      </div>
    </Panel>
  );
}

function Systems() {
  const { status, setView } = useArc();
  return (
    <Panel className="px-4 py-5">
      <h3 className="mb-3 flex items-center gap-3 px-2 text-[16px] font-semibold text-sand-50"><Link2 className="h-[18px] w-[18px] text-gold-300" />Connected Systems</h3>
      <ul className="space-y-0.5">
        {SYSTEMS.map(({ key, name, icon: Icon }, i) => {
          const s = status?.connectors[key]?.state || "not-connected";
          return (
            <li key={key}>
              <button type="button" onClick={() => setView("integrations")} className={cx("group flex w-full items-center gap-4 rounded-xl px-3 py-2.5 text-left transition hover:bg-white/[0.04]", i === 0 && "border border-white/[0.06] bg-white/[0.035]")}>
                <Icon className="h-[20px] w-[20px] text-sand-200" strokeWidth={1.6} />
                <span className="flex-1 text-[14.5px] text-sand-100">{name}</span>
                <StatusDot state={s} />
                <ChevronRight className="h-4 w-4 text-sand-500 transition group-hover:translate-x-0.5 group-hover:text-sand-300" />
              </button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function GroveCard() {
  const { overview, status } = useArc();
  const connected = status?.connectors.grove?.state === "connected";
  const n = overview?.next;
  let label = "Grove", title = connected ? "Nothing scheduled" : "Not connected", sub = connected ? "Your Clock and tasks are clear." : "Connect Grove from the ARC command line.";
  if (n?.kind === "block") {
    label = "Next on your Grove Clock";
    title = n.title;
    sub = `${fmtMinutes(n.start)} – ${fmtMinutes(n.end)}`;
  } else if (n?.kind === "task") {
    label = overview && n.due < overview.date ? "Overdue in Grove" : overview && n.due === overview.date ? "Due today in Grove" : "Next in Grove";
    title = n.title;
    sub = `Due ${n.due} · ${n.priority} priority`;
  }
  return (
    <section className="relative overflow-hidden rounded-3xl border border-gold-400/30 bg-[linear-gradient(155deg,rgb(229_173_85/0.13),rgb(255_255_255/0.015)_58%)] p-5 shadow-[var(--shadow-panel)]">
      <span aria-hidden className="pointer-events-none absolute -bottom-28 -right-14 h-56 w-56 rounded-full border-t-[1.5px] border-gold-400/60" />
      <div className="flex items-center gap-3.5">
        <Leaf className="h-7 w-7 text-gold-300" strokeWidth={1.5} />
        <div>
          <div className="text-[17px] font-semibold text-sand-50">Grove</div>
          <div className="text-[12.5px] text-sand-400">Your productivity workspace</div>
        </div>
      </div>
      <div className="relative mt-4 flex items-center gap-5 rounded-2xl border border-white/[0.06] bg-black/35 px-5 py-4">
        <div className="grid shrink-0 grid-cols-3 gap-1" aria-hidden>
          {Array.from({ length: 9 }, (_, i) => <i key={i} className={cx("block h-3 w-3 rounded-[3px] bg-gold-400", i % 3 === 1 ? "opacity-70" : i > 5 ? "opacity-55" : "opacity-90")} />)}
        </div>
        <div className="min-w-0">
          <div className="text-[12.5px] text-sand-400">{label}</div>
          <div className="mt-0.5 truncate text-[17px] font-semibold text-sand-50">{title}</div>
          <div className="mt-0.5 text-[13px] text-sand-200">{sub}</div>
        </div>
      </div>
    </section>
  );
}

function Suggestions() {
  const { overview, send, setView } = useArc();
  const items: { icon: typeof Play; text: string; run: () => void }[] = [];
  if (overview?.pending) items.push({ icon: Zap, text: `Review ${overview.pending} change${overview.pending === 1 ? "" : "s"} waiting for you`, run: () => setView("actions") });
  for (const d of overview?.due.slice(0, 2) || []) items.push({ icon: Play, text: d.overdue ? `Catch up: ${d.title}` : `Start: ${d.title}`, run: () => void send(`Help me get started on my task: ${d.title}`) });
  items.push({ icon: CalendarDays, text: "Brief me on today", run: () => void send("What's my plan today?") });
  if (items.length < 3) items.push({ icon: Target, text: "What should I focus on next?", run: () => void send("What should I focus on next?") });
  return (
    <Panel className="p-5">
      <h3 className="mb-3.5 flex items-center gap-3 text-[16px] font-semibold text-sand-50"><Sparkles className="h-[18px] w-[18px] text-gold-300" />Suggestions for you</h3>
      <div className="space-y-2.5">
        {items.slice(0, 4).map((s) => (
          <button key={s.text} type="button" onClick={s.run} className="group flex w-full items-center gap-3.5 rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-left transition hover:border-gold-400/30 hover:bg-gold-400/[0.05]">
            <s.icon className="h-[19px] w-[19px] shrink-0 text-gold-300" strokeWidth={1.6} />
            <span className="flex-1 truncate text-[14px] text-sand-100">{s.text}</span>
            <ChevronRight className="h-4 w-4 text-sand-500 transition group-hover:translate-x-0.5" />
          </button>
        ))}
      </div>
    </Panel>
  );
}

function TodayCard() {
  const { status } = useArc();
  if (status?.connectors.grove?.state !== "connected") return null;
  return <Panel className="px-5 pb-8 pt-4"><TodayStrip compact /></Panel>;
}

export function Rail() {
  return (
    <aside aria-label="Today" className="hidden h-full min-h-0 flex-col gap-4 overflow-y-auto py-24 pl-1 pr-6 xl:flex [&>*]:shrink-0">
      <Clock />
      <TodayCard />
      <Systems />
      <GroveCard />
      <Suggestions />
    </aside>
  );
}
