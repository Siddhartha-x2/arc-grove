import { ArrowDown, ArrowUp, Mic, RefreshCw, RotateCcw, Square } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Overview, Proposal, Status } from "../api";
import { useArc, type Turn } from "../store";
import { cx, Logo, Presence } from "./Shell";

export const clockText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;
let queued: string | null = null; // text for the composer when it isn't on screen yet (another page asked)
export const fill = (text: string) => {
  queued = text;
  dispatchEvent(new CustomEvent("arc:fill", { detail: text }));
};
const part = (h: number) => (h < 5 ? "evening" : h < 12 ? "morning" : h < 17 ? "afternoon" : "evening");

export function useNow(tz?: string) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);
  const opt = tz ? { timeZone: tz } : {};
  const hour = Number(now.toLocaleString("en-GB", { hour: "2-digit", hour12: false, ...opt }).slice(0, 2));
  const date = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", ...opt });
  const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, ...opt });
  return { hour, date, time };
}

// ---- Header and the day at a glance --------------------------------------------------------------------------------

export function TodayHeader() {
  const { overview, refresh } = useArc();
  const { hour, date, time } = useNow(overview?.time_zone);
  const [spin, setSpin] = useState(false);
  const name = overview?.name?.trim();
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="text-[0.8rem] text-bone-400">
          {date} <span className="mx-1.5 text-bone-500">·</span> <span className="num">{time}</span>
        </p>
        <h1 className="serif mt-1 text-[2.4rem] leading-[1.05] text-bone-50">
          Good {part(hour)}
          {name ? `, ${name}` : ""}
          <span className="text-[var(--accent)]">.</span>
        </h1>
      </div>
      <div className="flex items-center gap-2">
        <Presence />
        <button
          type="button"
          className="icon-btn focus-ring"
          aria-label="Refresh"
          title="Refresh"
          onClick={async () => {
            setSpin(true);
            await refresh();
            setSpin(false);
          }}
        >
          <RefreshCw className={cx("h-4 w-4", spin && "animate-spin")} />
        </button>
      </div>
    </header>
  );
}

function Stat({ label, value, sub, tone, onClick }: { label: string; value: string; sub?: string; tone?: "bad" | "accent"; onClick?: () => void }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag type={onClick ? "button" : undefined} onClick={onClick} className={cx("panel stat", onClick && "focus-ring transition hover:border-white/15")}>
      <span className="label">{label}</span>
      <span className={cx("stat-value truncate", tone === "bad" && "text-signal", tone === "accent" && "text-[var(--accent-soft)]")}>{value}</span>
      {sub && <span className="truncate text-[0.74rem] text-bone-400">{sub}</span>}
    </Tag>
  );
}

export function DayStats() {
  const { overview: o, status, pending, loaded } = useArc();
  const tasksReady = o?.sources ? o.sources.tasks === "ready" : status?.connectors.grove?.state === "connected";
  const today = o?.due.filter((d) => !d.overdue) ?? [];
  const overdue = o?.due.filter((d) => d.overdue) ?? [];
  const high = today.filter((d) => d.priority === "high").length;
  const block = o?.blocks.find((b) => b.end > o.minute);
  const dash = !loaded || !tasksReady;
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Stat label="Due today" value={dash ? "—" : String(today.length)} sub={dash ? (loaded ? "Grove not connected" : "Loading") : high ? `${high} high priority` : today.length ? "On track" : "Nothing due"} onClick={() => scrollTo("tasks")} />
      <Stat label="Overdue" value={dash ? "—" : String(overdue.length)} tone={overdue.length ? "bad" : undefined} sub={dash ? undefined : overdue.length ? `Oldest from ${overdue[0].due}` : "All caught up"} onClick={() => scrollTo("tasks")} />
      <Stat
        label={block && block.start <= (o?.minute ?? 0) ? "On your Clock now" : "Next on your Clock"}
        value={block ? block.title : "—"}
        sub={block ? `${clockText(block.start)} – ${clockText(block.end)}` : o?.sources?.schedule === "ready" ? "Nothing else today" : "No schedule"}
        onClick={() => scrollTo("schedule")}
      />
      <Stat label="Needs your approval" value={String(pending.length)} tone={pending.length ? "accent" : undefined} sub={pending.length ? "Review on the right" : "Nothing waiting"} onClick={() => scrollTo("approvals")} />
    </div>
  );
}

// ---- Conversation --------------------------------------------------------------------------------------------------

/** The opening note: written from real data only (Grove, the Clock, connector states). No model, nothing invented. */
function composeBrief(o: Overview | null, s: Status | null, hour: number): { text: string; asks: string[] } {
  const p = part(hour);
  if (!o || !s) return { text: "Getting your day together…", asks: [] };
  const grove = s.connectors.grove?.state;
  if (grove !== "connected")
    return {
      text: `Grove isn't ${grove === "not-connected" || !grove ? "connected" : "reachable right now"}, so I can't see your tasks or Clock. I can still answer questions, keep reminders, run a focus session or remember things for you.`,
      asks: ["Start a 25 minute focus", "What are my reminders?", "What can you do?"],
    };
  const today = o.due.filter((d) => !d.overdue);
  const overdue = o.due.filter((d) => d.overdue);
  const next = o.blocks.find((b) => b.end > o.minute);
  const bits = [today.length ? `${today.length} task${today.length > 1 ? "s" : ""} due today` : "nothing due today"];
  if (overdue.length) bits.push(`${overdue.length} overdue`);
  let text = `Here's your ${p}: ${bits.join(" and ")}.`;
  if (next) text += next.start <= o.minute ? ` You're in ${next.title} until ${clockText(next.end)}.` : ` Next on your Clock is ${next.title} at ${clockText(next.start)}.`;
  const first = [...overdue, ...today][0];
  if (first) text += ` If you want one thing to focus on, I'd start with ${first.title}.`;
  const asks = [p === "evening" ? "Plan my evening" : p === "morning" ? "Plan my day" : "Plan my afternoon", "What should I work on now?"];
  asks.push(p === "evening" ? "Let's wrap up my day" : "Start a 25 minute focus");
  return { text, asks };
}

export function ProposalCard({ p, compact }: { p: Proposal; compact?: boolean }) {
  const { decisions, decide, undo, pending } = useArc();
  const d = decisions[p.id];
  const still = pending.some((x) => x.id === p.id);
  if (d)
    return (
      <div className="mt-2 flex flex-wrap items-center gap-3 text-[0.84rem]">
        <span className={cx(d.failed ? "text-signal" : d.decision === "reject" ? "text-bone-300" : "text-teal")}>{d.decision === "reject" ? "Rejected. Nothing changed." : d.reply}</span>
        {d.receipt && !d.failed && (
          <button type="button" className="btn btn-sm focus-ring" onClick={() => void undo(d.receipt!)}>
            <RotateCcw className="h-3 w-3" /> Undo
          </button>
        )}
      </div>
    );
  if (!still) return compact ? null : <p className="mt-2 text-[0.78rem] text-bone-400">This proposal is no longer waiting.</p>;
  return (
    <div className={cx("rounded-[0.7rem] border border-[color-mix(in_oklab,var(--accent)_35%,transparent)] bg-[color-mix(in_oklab,var(--accent)_6%,var(--color-noir-900))] p-3", !compact && "mt-2.5")}>
      <p className="label text-[var(--accent-soft)]">Proposed change · nothing happens until you approve</p>
      <p className="mt-1.5 text-[0.86rem] leading-relaxed text-bone-50">{p.summary}</p>
      <div className="mt-3 flex items-center gap-2">
        <button type="button" className="btn btn-primary btn-sm focus-ring" onClick={() => void decide(p, "confirm")}>
          Approve
        </button>
        <button type="button" className="btn btn-sm focus-ring" onClick={() => void decide(p, "reject")}>
          Reject
        </button>
        <span className="ml-auto text-[0.7rem] text-bone-400">{p.voice_ok === false ? "Needs a click" : "Or say “yes”"}</span>
      </div>
    </div>
  );
}

function ArcMessage({ children, time }: { children: React.ReactNode; time?: number }) {
  return (
    <div className="flex gap-3">
      <Logo className="mt-0.5 h-6 w-6 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="mb-1 text-[0.72rem] font-semibold text-bone-300">
          ARC {time ? <span className="ml-1 font-normal text-bone-500">{new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span> : null}
        </p>
        {children}
      </div>
    </div>
  );
}

function TurnView({ t }: { t: Turn }) {
  return (
    <div className="space-y-4">
      {t.user && (
        <div className="flex justify-end">
          <div className="max-w-[78%] rounded-[0.9rem] rounded-br-[0.3rem] bg-noir-750 px-3.5 py-2.5 text-[0.9rem] leading-relaxed text-bone-50">
            {t.userSource === "voice" && <span className="mb-0.5 block text-[0.68rem] text-bone-400">Spoken</span>}
            {t.user}
          </div>
        </div>
      )}
      {(t.pending || t.reply) && (
        <ArcMessage time={t.pending ? undefined : t.at}>
          {t.pending ? (
            <span className="inline-flex gap-1 py-2" aria-label="ARC is thinking">
              {[0, 1, 2].map((i) => (
                <motion.span key={i} className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" animate={{ opacity: [0.2, 1, 0.2] }} transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.18 }} />
              ))}
            </span>
          ) : (
            <p className="whitespace-pre-line text-[0.94rem] leading-[1.7] text-bone-100">{t.reply}</p>
          )}
          {t.proposal && !t.pending && <ProposalCard p={t.proposal} />}
        </ArcMessage>
      )}
    </div>
  );
}

export function Conversation() {
  const { overview, status, turns, send, busy, reset } = useArc();
  const { hour } = useNow(overview?.time_zone);
  const brief = useMemo(() => composeBrief(overview, status, hour), [overview, status, hour]);
  const log = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  useLayoutEffect(() => {
    if (following && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns, following]);
  return (
    <section className="panel flex min-h-[26rem] flex-1 flex-col overflow-hidden" aria-label="Conversation with ARC">
      <div className="panel-head border-b border-white/[0.05] pb-3">
        <div>
          <h2 className="panel-title">Assistant</h2>
          <p className="panel-meta mt-0.5">Runs on this PC · changes wait for your approval</p>
        </div>
        {turns.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm focus-ring" disabled={busy} onClick={reset}>
            New conversation
          </button>
        )}
      </div>
      <div
        ref={log}
        className="relative min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5"
        onScroll={() => {
          const el = log.current;
          if (el) setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
        }}
      >
        <ArcMessage>
          <p className="text-[0.94rem] leading-[1.7] text-bone-100">{brief.text}</p>
          {!turns.length && brief.asks.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {brief.asks.map((q) => (
                <button key={q} type="button" disabled={busy} className="btn btn-sm focus-ring" onClick={() => void send(q)}>
                  {q}
                </button>
              ))}
            </div>
          )}
        </ArcMessage>
        {turns.map((t) => (
          <TurnView key={t.key} t={t} />
        ))}
      </div>
      {!following && (
        <button
          type="button"
          className="btn btn-sm focus-ring mx-auto -mt-11 mb-3 shadow-lg shadow-black/40"
          onClick={() => {
            setFollowing(true);
            if (log.current) log.current.scrollTop = log.current.scrollHeight;
          }}
        >
          <ArrowDown className="h-3 w-3" /> Latest
        </button>
      )}
      <Composer />
    </section>
  );
}

export function Composer() {
  const { send, busy, level, recording, latched, pressTalk, releaseTalk, stopTalk, phase, stopSpeaking } = useArc();
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const onFill = (e: Event) => {
      queued = null;
      setText(String((e as CustomEvent).detail || ""));
      requestAnimationFrame(() => {
        const el = box.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    };
    addEventListener("arc:fill", onFill);
    if (queued !== null) onFill(new CustomEvent("arc:fill", { detail: queued }));
    return () => removeEventListener("arc:fill", onFill);
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);
  const submit = () => {
    if (!text.trim() || busy) return;
    void send(text);
    setText("");
  };
  const bars = 14;
  return (
    <form
      className="border-t border-white/[0.05] p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className={cx("flex items-end gap-2 rounded-[0.8rem] border bg-noir-950 p-2 transition", recording ? "border-signal/50" : "border-white/[0.08] focus-within:border-[color-mix(in_oklab,var(--accent)_55%,transparent)]")}>
        <button
          type="button"
          aria-label={recording ? (latched ? "Tap to send" : "Release to send") : "Tap or hold to talk"}
          title="Tap to start and again to send, or hold and release (Space works too)"
          onPointerDown={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            pressTalk();
          }}
          onPointerUp={releaseTalk}
          onPointerCancel={() => void stopTalk(false)}
          className={cx("focus-ring relative grid h-9 w-9 shrink-0 place-items-center rounded-[0.6rem] transition", recording ? "bg-signal text-white" : "bg-noir-800 text-bone-200 hover:text-bone-50")}
        >
          {recording && <span className="absolute inset-0 animate-ping rounded-[0.6rem] bg-signal/30" />}
          <Mic className="relative h-[1.05rem] w-[1.05rem]" strokeWidth={2} />
        </button>
        {recording ? (
          <div className="flex h-9 flex-1 items-center gap-[3px] px-1" aria-hidden>
            {Array.from({ length: bars }, (_, i) => (
              <span key={i} className="w-[3px] rounded-full bg-[var(--accent)] transition-all duration-100" style={{ height: `${4 + Math.max(0, level * 26 - Math.abs(i - bars / 2) * 2.4)}px` }} />
            ))}
            <span className="ml-3 text-[0.8rem] text-bone-300">{latched ? "Listening… tap the mic to send" : "Listening… release to send"}</span>
          </div>
        ) : (
          <textarea
            ref={box}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              } else if (e.key === "Escape") {
                setText("");
                stopSpeaking();
              }
            }}
            placeholder="Ask ARC, or tell it what needs doing…"
            aria-label="Message ARC"
            maxLength={2000}
            className="max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-1 py-[0.45rem] text-[0.92rem] leading-normal text-bone-50 outline-none placeholder:text-bone-500"
          />
        )}
        {phase === "speaking" && (
          <button type="button" onClick={stopSpeaking} className="btn btn-sm focus-ring self-center">
            <Square className="h-3 w-3" /> Stop
          </button>
        )}
        <button type="submit" disabled={busy || !text.trim() || recording} aria-label="Send" className="focus-ring grid h-9 w-9 shrink-0 place-items-center rounded-[0.6rem] bg-[var(--accent)] text-[#1b120b] transition hover:bg-[var(--accent-soft)] disabled:bg-noir-800 disabled:text-bone-500">
          <ArrowUp className="h-[1.05rem] w-[1.05rem]" strokeWidth={2.2} />
        </button>
      </div>
      <p className="mt-2 px-1 text-[0.7rem] text-bone-500">Enter to send · Shift + Enter for a new line · Ctrl + Alt + A talks from any app</p>
    </form>
  );
}
