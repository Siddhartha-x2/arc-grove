import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { fmtMinutes, type Overview } from "../api";
import { useArc } from "../store";
import { Orb } from "./Orb";

// Phases where ARC is doing something you'd want to watch: never drift into ambient then.
const BUSY = new Set(["recording", "thinking", "processing", "working", "speaking"]);

function minutesNow(tz?: string) {
  const p = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, ...(tz ? { timeZone: tz } : {}) }).split(":");
  return Number(p[0]) * 60 + Number(p[1]);
}

const span = (m: number) => {
  m = Math.max(0, Math.round(m));
  const h = Math.floor(m / 60);
  return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
};

/** Ring around the orb: the day from start to end, your Clock blocks, and how far through it you are. */
function DayRing({ o, now, size }: { o: Overview; now: number; size: number }) {
  const start = o.day_start;
  const end = Math.max(o.day_end, start + 60);
  const r = size / 2 - 6;
  const c = size / 2;
  const frac = (m: number) => Math.max(0, Math.min(1, (m - start) / (end - start)));
  const at = (f: number) => {
    const a = -Math.PI / 2 + f * Math.PI * 2;
    return [c + r * Math.cos(a), c + r * Math.sin(a)];
  };
  const arc = (f0: number, f1: number) => {
    if (f1 - f0 >= 0.999) f1 = f0 + 0.999;
    const [x0, y0] = at(f0);
    const [x1, y1] = at(f1);
    return `M${x0} ${y0} A${r} ${r} 0 ${f1 - f0 > 0.5 ? 1 : 0} 1 ${x1} ${y1}`;
  };
  const f = frac(now);
  const [nx, ny] = at(f);
  return (
    <svg width={size} height={size} className="pointer-events-none absolute inset-0" aria-hidden>
      <circle cx={c} cy={c} r={r} fill="none" stroke="rgb(255 255 255 / 0.06)" strokeWidth={2} />
      {f > 0 && <path d={arc(0, f)} fill="none" stroke="rgb(229 173 85 / 0.35)" strokeWidth={2} strokeLinecap="round" />}
      {o.blocks.filter((b) => b.end > start && b.start < end).map((b) => {
        const f0 = frac(b.start);
        const f1 = Math.max(frac(b.end), f0 + 0.004);
        const current = b.start <= now && now < b.end;
        return <path key={`${b.start}-${b.title}`} d={arc(f0, f1)} fill="none" stroke={current ? "#f6dfaa" : b.end <= now ? "rgb(255 255 255 / 0.16)" : "rgb(229 173 85 / 0.75)"} strokeWidth={current ? 7 : 5} strokeLinecap="round" />;
      })}
      {now > start && now < end && (
        <>
          <circle cx={nx} cy={ny} r={9} fill="rgb(251 113 133 / 0.18)" />
          <circle cx={nx} cy={ny} r={4} fill="#fb7185" />
        </>
      )}
    </svg>
  );
}

/** What matters right now: the block you're in, else the next one, else the next task. */
function NowNext({ o, now }: { o: Overview; now: number }) {
  const current = o.blocks.find((b) => b.start <= now && now < b.end);
  const next = o.blocks.find((b) => b.start > now);
  if (current) {
    const done = (now - current.start) / Math.max(1, current.end - current.start);
    return (
      <div className="w-full max-w-[440px]">
        <div className="text-[12px] font-medium uppercase tracking-[0.22em] text-gold-300">Now</div>
        <div className="mt-1.5 truncate text-[24px] font-medium text-sand-50">{current.title}</div>
        <div className="mx-auto mt-3 h-1 w-full overflow-hidden rounded-full bg-white/[0.07]">
          <div className="h-full rounded-full bg-[linear-gradient(90deg,#e5ad55,#f6dfaa)]" style={{ width: `${Math.round(done * 100)}%` }} />
        </div>
        <div className="mt-2 text-[13.5px] text-sand-400">{span(current.end - now)} left{next ? ` · then ${next.title} at ${fmtMinutes(next.start)}` : ""}</div>
      </div>
    );
  }
  if (next)
    return (
      <div>
        <div className="text-[12px] font-medium uppercase tracking-[0.22em] text-gold-300">Next</div>
        <div className="mt-1.5 text-[24px] font-medium text-sand-50">{next.title}</div>
        <div className="mt-1.5 text-[13.5px] text-sand-400">{fmtMinutes(next.start)} · in {span(next.start - now)}</div>
      </div>
    );
  if (o.next?.kind === "task")
    return (
      <div>
        <div className="text-[12px] font-medium uppercase tracking-[0.22em] text-gold-300">Up next</div>
        <div className="mt-1.5 text-[24px] font-medium text-sand-50">{o.next.title}</div>
      </div>
    );
  return <div className="text-[15px] text-sand-400">Nothing else on your Clock today</div>;
}

/**
 * Ambient mode: after a while with no input, the window becomes a calm desk display —
 * the orb, a big clock, your day as a ring, and what's now / next. Any key or click wakes it;
 * Space wakes straight into talking. Keys that wake it never reach anything else.
 */
export function Ambient() {
  const { ambient, setAmbient, ambientAfter, phase, palette, overview, messages, status, pressTalk, setView } = useArc();
  const tz = overview?.time_zone;
  const [now, setNow] = useState(() => minutesNow(tz));
  const [clock, setClock] = useState(() => new Date());
  const [deep, setDeep] = useState(false);
  const last = useRef(Date.now());
  const [vh, setVh] = useState(innerHeight);
  const [vw, setVw] = useState(innerWidth);
  useEffect(() => {
    const r = () => (setVh(innerHeight), setVw(innerWidth));
    addEventListener("resize", r);
    return () => removeEventListener("resize", r);
  }, []);
  const quiet = useRef(true);
  quiet.current = !BUSY.has(phase) && !palette;

  // Idle detection.
  useEffect(() => {
    const bump = () => (last.current = Date.now());
    const evs = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
    evs.forEach((e) => addEventListener(e, bump, { passive: true, capture: true }));
    const t = setInterval(() => {
      const draft = document.activeElement instanceof HTMLTextAreaElement && document.activeElement.value.trim();
      if (!quiet.current || draft) last.current = Date.now();
      else if (ambientAfter > 0 && Date.now() - last.current > ambientAfter * 60000) setAmbient(true);
    }, 3000);
    return () => {
      evs.forEach((e) => removeEventListener(e, bump, { capture: true }));
      clearInterval(t);
    };
  }, [ambientAfter, setAmbient]);

  // While ambient: tick the clock, dim after a long while, and let any input wake it.
  useEffect(() => {
    if (!ambient) {
      setDeep(false);
      return;
    }
    setNow(minutesNow(tz));
    setClock(new Date());
    const tick = setInterval(() => (setNow(minutesNow(tz)), setClock(new Date())), 5000);
    const dim = setTimeout(() => setDeep(true), 15 * 60000);
    let moved = 0;
    let px: number | null = null;
    let py = 0;
    const wake = () => {
      last.current = Date.now();
      setAmbient(false);
    };
    const key = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      wake();
      if (e.code === "Space") {
        setView("chat");
        pressTalk();
      }
    };
    const move = (e: PointerEvent) => {
      if (px !== null) moved += Math.hypot(e.clientX - px, e.clientY - py);
      px = e.clientX;
      py = e.clientY;
      if (moved > 60) wake();
    };
    addEventListener("keydown", key, { capture: true });
    addEventListener("pointermove", move, { passive: true });
    return () => {
      clearInterval(tick);
      clearTimeout(dim);
      removeEventListener("keydown", key, { capture: true });
      removeEventListener("pointermove", move);
    };
  }, [ambient, tz, setAmbient, pressTalk, setView]);

  const opt = tz ? { timeZone: tz } : {};
  const [hm, ampm] = clock.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...opt }).split(" ");
  const date = clock.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", ...opt });
  const grove = overview && status?.connectors.grove?.state === "connected";
  const pending = status?.pending.length || 0;
  const due = overview?.due.length || 0;
  const said = [...messages].reverse().find((m) => m.role === "arc" && !m.typing);
  const caption = said && Date.now() - said.at < 90000 ? said.text : null;
  // A slow drift keeps the display from burning in.
  const m = clock.getMinutes();
  const drift = { x: Math.sin(m / 3) * 14, y: Math.cos(m / 4) * 10 };
  const ring = Math.round(Math.max(200, Math.min(380, vh * 0.4, vw * 0.8)));
  const short = vh < 640;

  return (
    <AnimatePresence>
      {ambient && (
        <motion.div
          key="ambient"
          role="dialog"
          aria-label="Ambient mode — press any key to wake ARC"
          className="fixed inset-0 z-[60] grid cursor-none place-items-center overflow-hidden bg-[radial-gradient(ellipse_at_50%_40%,#17110a_0%,#07070a_60%,#030304_100%)]"
          initial={{ opacity: 0 }}
          animate={{ opacity: deep ? 0.55 : 1 }}
          exit={{ opacity: 0, transition: { duration: 0.25 } }}
          transition={{ duration: 1.2, ease: "easeOut" }}
          onPointerDown={(e) => {
            e.preventDefault();
            last.current = Date.now();
            setAmbient(false);
          }}
        >
          <motion.div className="flex flex-col items-center px-6 text-center" animate={drift} transition={{ duration: 8, ease: "easeInOut" }}>
            <div className="relative grid place-items-center" style={{ width: ring, height: ring }}>
              {grove && <DayRing o={overview} now={now} size={ring} />}
              <Orb phase={phase} level={0} size={Math.round(ring * 0.66)} />
            </div>
            <div className="mt-3 flex items-baseline gap-2 font-semibold tabular-nums tracking-[-0.04em] text-sand-50">
              <span className="text-[clamp(56px,min(11vw,14vh),120px)] leading-none">{hm}</span>
              <span className="text-[clamp(20px,2.4vw,28px)] font-medium tracking-normal text-sand-300">{ampm}</span>
            </div>
            <div className="mt-2 text-[16px] text-sand-400">{date}</div>
            <div className={short ? "mt-4" : "mt-8 min-h-[96px]"}>
              {caption ? (
                <p className="line-clamp-3 max-w-[560px] text-[18px] leading-relaxed text-sand-100">{caption}</p>
              ) : grove ? (
                <NowNext o={overview} now={now} />
              ) : null}
            </div>
            {(pending > 0 || due > 0) && (
              <div className={`flex flex-wrap justify-center gap-2.5 text-[13px] ${short ? "mt-3" : "mt-6"}`}>
                {pending > 0 && <span className="rounded-full border border-gold-400/40 bg-gold-400/10 px-3.5 py-1.5 text-gold-100">{pending} change{pending === 1 ? "" : "s"} waiting for you</span>}
                {due > 0 && <span className="rounded-full border border-white/10 px-3.5 py-1.5 text-sand-300">{due} task{due === 1 ? "" : "s"} due</span>}
              </div>
            )}
          </motion.div>
          <div className="absolute bottom-4 left-0 right-0 sm:bottom-7 text-center text-[12.5px] text-sand-600">Press any key to wake · Space to talk</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
