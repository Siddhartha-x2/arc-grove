import { ArrowUp, ChevronDown, Mic, Square } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Overview, Proposal, Status } from "../api";
import { useArc, type Phase, type Turn } from "../store";
import { Planet } from "./Planet";
import { cx, Logo } from "./Shell";

const clockText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function useNow(tz?: string) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);
  const opt = tz ? { timeZone: tz } : {};
  const hour = Number(now.toLocaleString("en-GB", { hour: "2-digit", hour12: false, ...opt }).slice(0, 2));
  const date = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", ...opt });
  const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, ...opt });
  return { hour, line: `${date} · ${time}` };
}

const part = (h: number) => (h < 5 ? "evening" : h < 12 ? "morning" : h < 17 ? "afternoon" : "evening");

function Dot({ tone }: { tone: "on" | "ok" | "bad" | "off" | "live" }) {
  return (
    <span
      className={cx(
        "inline-block h-2 w-2 rounded-full",
        tone === "on" && "bg-[var(--accent)]",
        tone === "ok" && "bg-teal",
        tone === "bad" && "border-[1.5px] border-signal",
        tone === "off" && "border-[1.5px] border-bone-500",
        tone === "live" && "animate-pulse bg-signal",
      )}
    />
  );
}

function Chips({ status, recording }: { status: Status | null; recording: boolean }) {
  const grove = status?.connectors.grove?.state;
  const cal = status?.connectors["google-calendar"]?.state;
  const model = status?.model.state;
  const items: { label: string; tone: "on" | "ok" | "bad" | "off" | "live"; title: string }[] = [
    { label: "Grove", tone: grove === "connected" ? "on" : grove && grove !== "not-connected" ? "bad" : "off", title: `Grove: ${grove || "…"}` },
    { label: "LM Studio", tone: model === "ready" ? "ok" : "bad", title: `Local model: ${model || "…"}` },
    { label: recording ? "Listening" : "Mic", tone: recording ? "live" : "off", title: recording ? "Listening now" : "Microphone closed: it opens only while you talk" },
    { label: "Calendar", tone: cal === "connected" ? "on" : "off", title: `Google Calendar: ${cal || "not connected"}` },
  ];
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((i) => (
        <span key={i.label} className="chip" title={i.title}>
          <Dot tone={i.tone} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

const STEPS: { id: Phase; label: string }[] = [
  { id: "ready", label: "Ready" },
  { id: "listening", label: "Listening" },
  { id: "thinking", label: "Thinking" },
  { id: "working", label: "Working" },
  { id: "speaking", label: "Speaking" },
];

function PhaseLine({ phase }: { phase: Phase }) {
  const i = Math.max(0, STEPS.findIndex((s) => s.id === phase));
  const label = phase === "offline" ? "Offline" : STEPS[i].label;
  const dots = 8;
  const at = phase === "offline" ? 0 : [0, 2, 3, 5, 7][i];
  return (
    <div className="flex items-center gap-6 px-1">
      <AnimatePresence mode="wait">
        <motion.span key={label} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} className={cx("serif w-28 text-[1.9rem] italic leading-none", phase === "offline" ? "text-signal" : "text-[var(--accent)]")} aria-live="polite">
          {label}
        </motion.span>
      </AnimatePresence>
      <div className="relative h-4 flex-1">
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-white/10" />
        {Array.from({ length: dots }, (_, k) => (
          <span key={k} className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-white/20 bg-noir-850" style={{ left: `${(k / (dots - 1)) * 100}%` }} />
        ))}
        <motion.span
          className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[3px] bg-[var(--accent)] shadow-[0_0_14px] shadow-[var(--accent)]"
          animate={{ left: `${(at / (dots - 1)) * 100}%` }}
          transition={{ type: "spring", stiffness: 160, damping: 22 }}
        />
      </div>
    </div>
  );
}

/** The opening brief: written from real data only (Grove, the Clock, connector states). No model, nothing invented. */
function composeBrief(o: Overview | null, s: Status | null, hour: number): { text: string; chips: { label: string; say?: string; fill?: string }[] } {
  const p = part(hour);
  const P = p[0].toUpperCase() + p.slice(1);
  const grove = s?.connectors.grove?.state;
  const cal = s?.connectors["google-calendar"]?.state;
  if (!o || !s) return { text: "Getting your day together…", chips: [] };
  if (grove !== "connected") {
    return {
      text: `${P} brief: Grove isn't ${grove === "not-connected" || !grove ? "connected" : "reachable right now"}, so I can't see your tasks. Ask me anything, set a reminder, or start a focus session.`,
      chips: [
        { label: "Start a 25-minute focus", say: "start a 25 minute focus" },
        { label: "What are my reminders?", say: "what are my reminders?" },
      ],
    };
  }
  const today = o.due.filter((d) => !d.overdue);
  const overdue = o.due.filter((d) => d.overdue);
  const upcoming = o.blocks.filter((b) => b.end > o.minute);
  const bits: string[] = [];
  bits.push(today.length ? `${today.length} Grove task${today.length > 1 ? "s" : ""} left today` : "nothing due today");
  if (overdue.length) bits.push(`${overdue.length} overdue`);
  const next = upcoming[0];
  let text = `${P} brief: ${bits.join(", ")}${next ? ` and ${next.title} at ${clockText(next.start)}` : ""}.`;
  text += cal === "connected" ? "" : " Calendar isn't connected, so I'm only using Grove.";
  const chips: { label: string; say?: string; fill?: string }[] = [];
  const first = [...overdue, ...today][0];
  if (first && hour >= 12) chips.push({ label: `Move ${first.title.length > 26 ? first.title.slice(0, 25) + "…" : first.title} to tomorrow`, say: `move my ${first.title} to tomorrow` });
  chips.push({ label: p === "evening" ? "Plan my evening" : p === "morning" ? "Plan my day" : "Plan my afternoon", say: "what should I work on now?" });
  if (p === "evening") chips.push({ label: "Wrap up my day", say: "let's wrap up my day" });
  else if (!first || hour < 12) chips.push({ label: "Brief me", say: "brief me on my day" });
  return { text, chips };
}

function ProposalBlock({ p }: { p: Proposal }) {
  const { decisions, decide, undo, pending } = useArc();
  const d = decisions[p.id];
  const still = pending.some((x) => x.id === p.id);
  if (d)
    return (
      <div className="mt-3 flex flex-wrap items-center gap-3 text-[0.86rem]">
        <span className={cx(d.failed ? "text-signal" : d.decision === "reject" ? "text-bone-300" : "text-[var(--accent-soft)]")}>
          {d.decision === "reject" ? "Rejected. Nothing changed." : d.reply}
        </span>
        {d.receipt && !d.failed && (
          <button type="button" className="pill focus-ring" onClick={() => void undo(d.receipt!)}>
            Undo
          </button>
        )}
      </div>
    );
  if (!still) return <p className="mt-3 text-[0.8rem] text-bone-400">This proposal is no longer waiting.</p>;
  return (
    <div className="mt-3 rounded-2xl border border-[color-mix(in_oklab,var(--accent)_30%,transparent)] bg-[color-mix(in_oklab,var(--accent)_7%,var(--color-noir-900))] p-3.5">
      <p className="text-[0.86rem] leading-relaxed text-bone-100">{p.summary}</p>
      <div className="mt-3 flex gap-2">
        <button type="button" className="pill pill-accent focus-ring" onClick={() => void decide(p, "confirm")}>
          Approve
        </button>
        <button type="button" className="pill focus-ring" onClick={() => void decide(p, "reject")}>
          Reject
        </button>
        <span className="ml-auto self-center text-[0.72rem] text-bone-400">{p.voice_ok === false ? "Needs your click" : "Or say yes"}</span>
      </div>
    </div>
  );
}

function TurnView({ t }: { t: Turn }) {
  return (
    <div>
      {t.user && (
        <p className="mb-1.5 text-[0.78rem] text-bone-400">
          You{t.userSource === "voice" ? " (spoken)" : ""}: <span className="text-bone-300">{t.user}</span>
        </p>
      )}
      {t.pending ? (
        <p className="text-[1.02rem] text-bone-300">
          <span className="inline-flex gap-1 align-middle">
            {[0, 1, 2].map((i) => (
              <motion.span key={i} className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" animate={{ opacity: [0.2, 1, 0.2] }} transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.18 }} />
            ))}
          </span>
        </p>
      ) : (
        <p className="whitespace-pre-line text-[1.08rem] leading-relaxed text-bone-50">{t.reply}</p>
      )}
      {t.proposal && !t.pending && <ProposalBlock p={t.proposal} />}
    </div>
  );
}

function Brief() {
  const { overview, status, turns, send, busy } = useArc();
  const { hour } = useNow(overview?.time_zone);
  const [history, setHistory] = useState(false);
  const brief = useMemo(() => composeBrief(overview, status, hour), [overview, status, hour]);
  const last = turns[turns.length - 1];
  const earlier = turns.slice(0, -1);
  return (
    <div className="well relative px-5 py-4">
      <div className="flex gap-3.5">
        <Logo className="mt-0.5 h-6 w-6 shrink-0" />
        <div className="min-w-0 flex-1">
          {history && earlier.length > 0 && (
            <div className="mb-4 max-h-56 space-y-4 overflow-y-auto border-b border-white/5 pb-4 pr-2">
              {earlier.map((t) => (
                <TurnView key={t.key} t={t} />
              ))}
            </div>
          )}
          {last ? (
            <TurnView t={last} />
          ) : (
            <p className="text-[1.1rem] leading-relaxed text-bone-50">{brief.text}</p>
          )}
          <div className="mt-3.5 flex flex-wrap gap-2">
            {!last &&
              brief.chips.map((c) => (
                <button key={c.label} type="button" disabled={busy} className="pill focus-ring" onClick={() => void send(c.say!)}>
                  {c.label}
                </button>
              ))}
            {earlier.length > 0 && (
              <button type="button" className="pill focus-ring text-bone-300" onClick={() => setHistory((h) => !h)} aria-expanded={history}>
                <ChevronDown className={cx("h-3.5 w-3.5 transition", history && "rotate-180")} />
                {history ? "Hide earlier" : `Earlier (${earlier.length})`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function Hero() {
  const { overview, status, phase, level, pressTalk, releaseTalk, recording } = useArc();
  const { hour, line } = useNow(overview?.time_zone);
  const name = overview?.name?.trim();
  return (
    <section className="card flex min-h-0 flex-col gap-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="serif text-[2.35rem] leading-[1.05] text-bone-50 sm:text-[2.6rem]">
            Good {part(hour)}
            {name ? `, ${name}` : ""}
            <span className="text-[var(--accent)]">.</span>
          </h1>
          <p className="mt-1.5 text-[0.82rem] text-bone-300">{line}</p>
        </div>
        <Chips status={status} recording={recording} />
      </div>
      <div className="relative min-h-[13rem] flex-1">
        <Planet phase={phase} level={level} onPress={pressTalk} onRelease={releaseTalk} />
      </div>
      <PhaseLine phase={phase} />
      <Brief />
    </section>
  );
}

export function Composer() {
  const { send, busy, level, recording, latched, pressTalk, releaseTalk, stopTalk, reset, phase, stopSpeaking } = useArc();
  const [text, setText] = useState("");
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const fill = (e: Event) => {
      setText(String((e as CustomEvent).detail || ""));
      requestAnimationFrame(() => box.current?.focus());
    };
    addEventListener("arc:fill", fill);
    return () => removeEventListener("arc:fill", fill);
  }, []);
  const submit = () => {
    if (!text.trim() || busy) return;
    void send(text);
    setText("");
  };
  const bars = 10;
  return (
    <form
      className="card flex items-center gap-3 rounded-[1.4rem] p-2.5 pr-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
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
        className={cx(
          "focus-ring relative grid h-12 w-12 shrink-0 place-items-center rounded-full text-[#1b120b] transition",
          recording ? "bg-signal text-white" : "bg-[var(--accent)] hover:bg-[var(--accent-soft)]",
        )}
      >
        {recording && <span className="absolute inset-0 animate-ping rounded-full bg-signal/40" />}
        <Mic className="relative h-5 w-5" strokeWidth={2} />
      </button>
      <div className="hidden items-center gap-[3px] sm:flex" aria-hidden>
        {Array.from({ length: bars }, (_, i) => (
          <span
            key={i}
            className="w-[3px] rounded-full transition-all duration-100"
            style={{
              height: recording ? `${4 + Math.max(0, level * 18 - Math.abs(i - bars / 2) * 2)}px` : "4px",
              background: recording && level * bars > i * 0.6 ? "var(--accent)" : "var(--color-noir-600)",
            }}
          />
        ))}
      </div>
      <input
        ref={box}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setText("");
            stopSpeaking();
          }
        }}
        placeholder={recording ? (latched ? "Listening… tap the mic again to send" : "Listening… release to send") : "Say or type what you need…"}
        aria-label="Message ARC"
        className="min-w-0 flex-1 bg-transparent text-[0.95rem] text-bone-50 outline-none placeholder:text-bone-500"
        maxLength={2000}
      />
      {text.trim() ? (
        <button type="submit" disabled={busy} aria-label="Send" className="focus-ring grid h-10 w-10 place-items-center rounded-full bg-[var(--accent)] text-[#1b120b] transition hover:bg-[var(--accent-soft)] disabled:opacity-40">
          <ArrowUp className="h-[1.1rem] w-[1.1rem]" strokeWidth={2.2} />
        </button>
      ) : phase === "speaking" ? (
        <button type="button" onClick={stopSpeaking} className="pill focus-ring">
          <Square className="h-3 w-3" /> Stop
        </button>
      ) : (
        <span className="hidden text-[0.74rem] text-bone-400 lg:inline">Ctrl + Alt + A anywhere</span>
      )}
      <button type="button" onClick={reset} className="pill focus-ring" title="Start a new conversation">
        Reset
      </button>
    </form>
  );
}
