import { BookmarkPlus, CalendarDays, Check, Code2, Copy, GraduationCap, Mic, MoreHorizontal, Moon, PenLine, SendHorizontal, Square, SquarePen, Sun, Sunrise, Target, Volume2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useArc, type Msg, type Phase } from "../store";
import { Orb } from "./Orb";
import { DecisionDock } from "./Dock";
import { SLASH } from "./Palette";
import { ProposalCard } from "./ProposalCard";
import { TodayStrip } from "./TodayStrip";
import { cx, Mark } from "./ui";

const STEPS: { key: string; label: string; on: Phase[] }[] = [
  { key: "listening", label: "Listening", on: ["recording", "active", "wake"] },
  { key: "thinking", label: "Thinking", on: ["thinking", "processing"] },
  { key: "working", label: "Working", on: ["working"] },
  { key: "speaking", label: "Speaking", on: ["speaking"] },
];
// The first action follows your day: plan in the morning, keep going in the afternoon, wrap up at night.
function timeAction(hour: number) {
  if (hour >= 5 && hour < 12) return { icon: Sunrise, label: "Plan my day", say: "What's my plan today?" };
  if (hour >= 12 && hour < 18) return { icon: Sun, label: "What's next?", say: "What should I focus on next?" };
  return { icon: Moon, label: "Wrap up my day", say: "What's still open today, and what's coming up tomorrow?" };
}
const QUICK = [
  { icon: CalendarDays, label: "Plan my day", say: "What's my plan today?" },
  { icon: Target, label: "Focus me", say: "What should I focus on next?" },
  { icon: Code2, label: "Explain a file", fill: "Summarize my " },
  { icon: GraduationCap, label: "Study with me", fill: "Help me study " },
];
const MORE = [
  { label: "My Grove tasks", say: "What tasks do I have in Grove?" },
  { label: "Today's Clock", say: "What's on my Grove Clock today?" },
  { label: "My focus this week", say: "How much focus did I record this week?" },
  { label: "Coding progress", say: "Summarize my coding project progress" },
  { label: "Remember something…", fill: "Remember that " },
];

function useGreeting(name: string, tz?: string) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);
  const h = Number(now.toLocaleTimeString("en-GB", { hour: "2-digit", hour12: false, ...(tz ? { timeZone: tz } : {}) }).slice(0, 2));
  const part = h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  return name ? `${part}, ${name}` : part;
}

function useOrbSize(chatting: boolean) {
  const [s, setS] = useState(320);
  useEffect(() => {
    const f = () => setS(Math.round(Math.max(170, Math.min(340, window.innerHeight * 0.3, window.innerWidth * 0.62))));
    f();
    addEventListener("resize", f);
    return () => removeEventListener("resize", f);
  }, []);
  return chatting ? (window.innerWidth < 720 ? 52 : 76) : s;
}

function Steps({ phase }: { phase: Phase }) {
  return (
    <ol className="flex items-center gap-7 text-[13.5px]" aria-label="What ARC is doing">
      {STEPS.map((s) => {
        const on = s.on.includes(phase);
        return (
          <li key={s.key} className={cx("flex items-center gap-2 transition-colors duration-300", on ? "text-sand-50" : "text-sand-500")}>
            <span className={cx("h-1.5 w-1.5 rounded-full transition-all duration-300", on ? "bg-gold-300 shadow-[0_0_10px_2px] shadow-gold-400/60" : "bg-sand-600")} />
            {s.label}
          </li>
        );
      })}
    </ol>
  );
}

function MsgActions({ text, user }: { text: string; user?: boolean }) {
  const { say } = useArc();
  const [copied, setCopied] = useState(false);
  const btn = "grid h-7 w-7 place-items-center rounded-lg text-sand-500 transition hover:bg-white/[0.06] hover:text-sand-100";
  return (
    <span className={cx("flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100", user && "flex-row-reverse")}>
      <button type="button" className={btn} title="Copy" onClick={() => void navigator.clipboard.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1200)))}>
        {copied ? <Check className="h-3.5 w-3.5 text-mint-400" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
      {user ? (
        <button type="button" className={btn} title="Edit and resend" onClick={() => dispatchEvent(new CustomEvent("arc:fill", { detail: text }))}><PenLine className="h-3.5 w-3.5" /></button>
      ) : (
        <>
          <button type="button" className={btn} title="Say it again" onClick={() => void say(text)}><Volume2 className="h-3.5 w-3.5" /></button>
          <button type="button" className={btn} title="Remember this" onClick={() => dispatchEvent(new CustomEvent("arc:fill", { detail: `Remember that ${text.slice(0, 200)}` }))}><BookmarkPlus className="h-3.5 w-3.5" /></button>
        </>
      )}
    </span>
  );
}

function Bubble({ m }: { m: Msg }) {
  const { decisions } = useArc();
  const time = new Date(m.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (m.role === "user")
    return (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} className="group flex flex-col items-end">
        <div className="max-w-[min(640px,85%)] whitespace-pre-wrap rounded-2xl rounded-br-md border border-gold-400/25 bg-[linear-gradient(180deg,rgb(229_173_85/0.16),rgb(229_173_85/0.07))] px-4 py-2.5 text-[15px] leading-relaxed text-sand-50">
          {m.text}
        </div>
        <span className="mt-1 flex items-center gap-2 text-[11.5px] text-sand-500"><MsgActions text={m.text} user />{time}{m.source === "voice" ? " · spoken" : ""}</span>
      </motion.div>
    );
  const restates = m.proposal && m.text.startsWith(m.proposal.summary);
  const text = restates ? "Here's the change I'd make — review it below." : m.text.replace(/ I can add it to your Grove Clock: confirm or reject\.$/, "");
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} className="group flex gap-3">
      <div className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full border border-gold-400/30 bg-[radial-gradient(circle_at_35%_30%,rgb(255_255_255/0.12),#120d07)]">
        <Mark className="h-4 w-4" />
      </div>
      <div className="min-w-0">
        <div className="max-w-[680px] whitespace-pre-wrap rounded-2xl rounded-bl-md border border-white/[0.07] bg-white/[0.035] px-4 py-2.5 text-[15px] leading-relaxed text-sand-100">{text}</div>
        {m.proposal && <ProposalCard p={m.proposal} decision={decisions[m.proposal.id]} />}
        <span className="mt-1 flex items-center gap-2 text-[11.5px] text-sand-500">{time}{m.source === "voice" ? " · spoken" : ""}<MsgActions text={text} /></span>
      </div>
    </motion.div>
  );
}

function Typing() {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex gap-3">
      <div className="grid h-8 w-8 place-items-center rounded-full border border-gold-400/30 bg-[#120d07]"><Mark className="h-4 w-4" /></div>
      <div className="flex items-center gap-1.5 rounded-2xl rounded-bl-md border border-white/[0.07] bg-white/[0.035] px-4 py-3.5">
        {[0, 1, 2].map((i) => (
          <motion.i key={i} className="block h-1.5 w-1.5 rounded-full bg-gold-300" animate={{ y: [0, -4, 0], opacity: [0.35, 1, 0.35] }} transition={{ duration: 1, repeat: Infinity, delay: i * 0.15 }} />
        ))}
      </div>
    </motion.div>
  );
}

function Composer() {
  const { send, busy, phase, level, pressTalk, releaseTalk, stopTalk, speaking, stopSpeaking, latched } = useArc();
  const [text, setText] = useState("");
  const [pick, setPick] = useState(0);
  const slash = text.startsWith("/") && !text.includes(" ") ? SLASH.filter((c) => c.cmd.startsWith(text.toLowerCase())) : [];
  const ta = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ta.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = Math.min(140, el.scrollHeight) + "px";
    }
  }, [text]);
  useEffect(() => {
    const onFill = (e: Event) => {
      const v = (e as CustomEvent<string>).detail;
      setText(v);
      requestAnimationFrame(() => {
        ta.current?.focus();
        ta.current?.setSelectionRange(v.length, v.length);
      });
    };
    addEventListener("arc:fill", onFill);
    return () => removeEventListener("arc:fill", onFill);
  }, []);
  const submit = () => {
    if (!text.trim() || busy) return;
    void send(text);
    setText("");
  };
  const rec = phase === "recording";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="group relative flex w-full max-w-[820px] items-center gap-3 rounded-full border border-gold-400/30 bg-[linear-gradient(180deg,rgb(32_25_15/0.78),rgb(12_10_8/0.9))] py-2.5 pl-2.5 pr-3 shadow-[0_0_0_1px_rgb(0_0_0/0.6),0_24px_60px_-24px_rgb(0_0_0/0.95),inset_0_1px_0_rgb(255_236_200/0.07)] backdrop-blur-xl transition focus-within:border-gold-400/60 focus-within:shadow-[0_0_0_4px_rgb(229_173_85/0.08),0_24px_60px_-24px_rgb(0_0_0/0.95)]"
    >
      <button
        type="button"
        aria-label={latched ? "Tap to send" : "Tap or hold to talk"}
        title="Tap to start and stop, or hold to talk (Space works too)"
        onPointerDown={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          pressTalk();
        }}
        onPointerUp={releaseTalk}
        onPointerCancel={() => void stopTalk(false)}
        className={cx(
          "relative grid h-[54px] w-[54px] shrink-0 touch-none place-items-center rounded-full border transition",
          rec ? "border-transparent bg-[linear-gradient(180deg,#f6dfaa,#e5ad55_55%,#cf9240)] text-[#1f1407]" : "border-gold-400/70 bg-[radial-gradient(circle_at_50%_30%,rgb(229_173_85/0.16),rgb(0_0_0/0.4))] text-gold-300 hover:bg-[radial-gradient(circle_at_50%_30%,rgb(229_173_85/0.28),rgb(0_0_0/0.4))]",
        )}
        style={{ boxShadow: `0 0 ${10 + level * 34}px rgb(229 173 85 / ${0.2 + level * 0.4})` }}
      >
        <Mic className="h-[22px] w-[22px]" strokeWidth={1.8} />
      </button>
      <textarea
        ref={ta}
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (slash.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setPick((i) => (i + (e.key === "ArrowDown" ? 1 : slash.length - 1)) % slash.length);
            return;
          }
          if (slash.length && (e.key === "Tab" || (e.key === "Enter" && text !== slash[Math.min(pick, slash.length - 1)].cmd))) {
            e.preventDefault();
            setText(slash[Math.min(pick, slash.length - 1)].cmd);
            return;
          }
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder={rec ? (latched ? "Listening… tap the mic again to send" : "Listening… release to send") : "Ask anything — or type / for commands"}
        aria-label="Message ARC"
        className="min-w-0 flex-1 resize-none bg-transparent py-1 text-[16.5px] text-sand-50 outline-none placeholder:text-sand-500"
      />
      <span className={cx("hidden h-6 items-center gap-[3px] px-1 sm:flex", (rec || speaking) && "eq")} aria-hidden>
        {[0.45, 0.75, 1, 0.65, 0.4].map((h, i) => (
          <i key={i} className={cx("block w-[2.5px] rounded-full transition-colors", rec || speaking ? "bg-gold-300" : "bg-sand-500")} style={{ height: `${(8 + (h + level) * 10) | 0}px` }} />
        ))}
      </span>
      <AnimatePresence>
        {speaking && (
          <motion.button type="button" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }} onClick={stopSpeaking} title="Stop speaking (Esc)" className="grid h-10 w-10 place-items-center rounded-full text-rose-300 hover:bg-white/5">
            <Square className="h-4 w-4" fill="currentColor" />
          </motion.button>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {slash.length > 0 && (
          <motion.ul initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} className="absolute bottom-[calc(100%+10px)] left-16 z-20 min-w-[300px] rounded-2xl border border-white/10 bg-ink-800/95 p-1.5 shadow-2xl backdrop-blur-xl" role="listbox">
            {slash.map((c, i) => (
              <li key={c.cmd}>
                <button type="button" role="option" aria-selected={i === pick} onMouseDown={(e) => (e.preventDefault(), void send(c.cmd), setText(""))} onMouseMove={() => setPick(i)}
                  className={cx("flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[14px]", i === Math.min(pick, slash.length - 1) ? "bg-gold-400/10 text-sand-50" : "text-sand-200")}>
                  <c.icon className="h-4 w-4 text-gold-300" />
                  <span className="font-medium text-gold-200">{c.cmd}</span>
                  <span className="text-sand-400">{c.label}</span>
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
      <button type="submit" disabled={!text.trim() || busy} aria-label="Send" className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-sand-200 transition enabled:hover:bg-gold-400/10 enabled:hover:text-gold-300 disabled:text-sand-600">
        <SendHorizontal className="h-[21px] w-[21px]" strokeWidth={1.8} />
      </button>
    </form>
  );
}

function Quick({ compact }: { compact: boolean }) {
  const { send, overview } = useArc();
  const hour = Number(new Date().toLocaleTimeString("en-GB", { hour: "2-digit", hour12: false, ...(overview?.time_zone ? { timeZone: overview.time_zone } : {}) }).slice(0, 2));
  const first = timeAction(hour);
  const quick = [first, ...QUICK.filter((q) => q.label !== first.label && q.say !== first.say)].slice(0, 4);
  const [open, setOpen] = useState(false);
  const fill = (v: string) => dispatchEvent(new CustomEvent("arc:fill", { detail: v }));
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    addEventListener("click", close);
    return () => removeEventListener("click", close);
  }, [open]);
  const chip = cx(
    "inline-flex items-center gap-2.5 rounded-2xl border border-white/[0.08] bg-[linear-gradient(180deg,rgb(255_255_255/0.045),rgb(255_255_255/0.015))] text-sand-100 transition hover:-translate-y-px hover:border-gold-400/35 hover:bg-gold-400/[0.06]",
    compact ? "px-3.5 py-2 text-[13px]" : "px-5 py-3 text-[15px]",
  );
  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
      {quick.map((q) => (
        <button key={q.label} type="button" className={chip} onClick={() => ("fill" in q && q.fill ? fill(q.fill) : void send(q.say!))}>
          <q.icon className={compact ? "h-4 w-4 text-gold-300" : "h-[19px] w-[19px] text-gold-300"} strokeWidth={1.7} />
          {q.label}
        </button>
      ))}
      <div className="relative">
        <button type="button" aria-label="More" aria-expanded={open} className={cx(chip, "!px-4")} onClick={(e) => (e.stopPropagation(), setOpen(!open))}>
          <MoreHorizontal className="h-[19px] w-[19px]" />
        </button>
        <AnimatePresence>
          {open && (
            <motion.div initial={{ opacity: 0, y: 6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }} className="absolute bottom-[calc(100%+10px)] right-0 z-20 grid min-w-[230px] rounded-2xl border border-white/10 bg-ink-800/95 p-1.5 shadow-2xl backdrop-blur-xl">
              {MORE.map((m) => (
                <button key={m.label} type="button" className="rounded-xl px-3 py-2.5 text-left text-[14px] text-sand-100 hover:bg-white/[0.06]" onClick={() => (m.fill ? fill(m.fill) : void send(m.say!))}>
                  {m.label}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export function Home() {
  const { messages, phase, level, overview, busy, pressTalk, releaseTalk, latched, newChat } = useArc();
  const chatting = messages.length > 0;
  const greeting = useGreeting(overview?.name || "", overview?.time_zone);
  const size = useOrbSize(chatting);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, busy]);

  return (
    <div className={cx("relative flex h-full flex-col items-center px-4 pb-5 sm:px-10 sm:pb-6", chatting ? "pt-20 xl:pt-5" : "pt-20 sm:pt-10")}>
      <AnimatePresence initial={false}>
        {!chatting && (
          <motion.header key="hello" initial={{ y: -6 }} animate={{ y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }} className="text-center">
            <p className="eyebrow flex items-center justify-center gap-5">
              <span className="h-px w-9 bg-gradient-to-r from-transparent to-sand-400/70" />
              {greeting}
              <span className="h-px w-9 bg-gradient-to-r from-gold-400 to-transparent" />
            </p>
            <h1 className="mt-4 text-[clamp(44px,7vh,76px)] font-semibold leading-[1.02] tracking-[-0.035em] text-sand-50">
              I’m <span className="text-gold">ARC.</span>
            </h1>
            <p className="mt-3 text-[clamp(16px,2.3vh,21px)] font-light text-sand-300">Your personal AI assistant.</p>
          </motion.header>
        )}
      </AnimatePresence>

      <motion.div layout transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }} className={cx("flex items-center", chatting ? "w-full max-w-[860px] flex-row gap-5 pb-3" : "mt-[clamp(18px,3.6vh,40px)] flex-col")}>
        <Orb phase={phase} level={level} size={size} compact={chatting} onPress={pressTalk} onRelease={releaseTalk} />
        <div className={cx(chatting ? "hidden sm:block" : "mt-7")}>
          <Steps phase={phase} />
          {!chatting && <p className="mt-3 text-center text-[12.5px] text-sand-500">{latched ? "Listening — tap the orb again to send" : "Tap the orb to talk · Ctrl K for commands"}</p>}
        </div>
        {chatting && (
          <button type="button" onClick={newChat} title="Start a new conversation" className="ml-auto inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-white/[0.08] px-3 py-2 text-[13px] text-sand-300 transition hover:border-gold-400/35 hover:text-sand-50">
            <SquarePen className="h-4 w-4" /> <span className="hidden sm:inline">New chat</span>
          </button>
        )}
      </motion.div>
      {!chatting && <div aria-hidden className="pointer-events-none mt-2 h-14 w-[min(560px,80%)] bg-[radial-gradient(ellipse_at_center,rgb(229_173_85/0.55),rgb(229_173_85/0.1)_22%,transparent_62%)] [mask-image:linear-gradient(transparent_42%,#000_50%,transparent_58%)]" />}

      <div ref={list} className={cx("w-full max-w-[860px] overflow-y-auto", chatting ? "min-h-0 flex-1 space-y-5 px-1 pb-5 pt-2" : "flex min-h-0 flex-1 flex-col items-center justify-end pb-6")} aria-live="polite">
        {!chatting && <div className="hidden w-full [@media(min-height:860px)]:flex xl:!hidden"><TodayStrip /></div>}
        {messages.map((m) => <Bubble key={m.key} m={m} />)}
        <AnimatePresence>{busy && <Typing />}</AnimatePresence>
      </div>

      <DecisionDock />
      <Composer />
      <div className={chatting ? "mt-4" : "mt-6"}>
        <Quick compact={chatting} />
      </div>

    </div>
  );
}
