import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { fmtMinutes } from "../api";
import { useArc } from "../store";
import { cx } from "./ui";

/** Today at a glance: your Grove Clock between your day's start and end, with a live "now" line. */
export function TodayStrip({ compact = false }: { compact?: boolean }) {
  const { overview, status, send } = useArc();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 60000);
    return () => clearInterval(t);
  }, []);
  if (!overview || status?.connectors.grove?.state !== "connected") return null;
  const start = overview.day_start;
  const end = Math.max(overview.day_end, start + 60);
  const span = end - start;
  const tz = overview.time_zone;
  const now = (() => {
    const p = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, ...(tz ? { timeZone: tz } : {}) }).split(":");
    return Number(p[0]) * 60 + Number(p[1]);
  })();
  const pct = (m: number) => `${(Math.max(0, Math.min(span, m - start)) / span) * 100}%`;
  const blocks = overview.blocks.filter((b) => b.end > start && b.start < end);
  const hours: number[] = [];
  const every = compact ? (span > 720 ? 6 : 3) : span > 600 ? 3 : 2;
  for (let h = Math.ceil(start / 60); h * 60 <= end; h += every) hours.push(h * 60);

  return (
    <motion.div initial={{ y: 8 }} animate={{ y: 0 }} className={compact ? "w-full" : "w-full max-w-[820px]"}>
      <div className="mb-2 flex items-center justify-between text-[12px] text-sand-400">
        <span className="font-medium uppercase tracking-[0.18em] text-sand-300">Today on your Clock</span>
        <button type="button" onClick={() => void send("/schedule")} className="text-gold-300 hover:text-gold-200">Read it to me</button>
      </div>
      <div className="relative h-11 rounded-xl border border-white/[0.07] bg-white/[0.02]">
        {hours.map((m) => (
          <span key={m} className="absolute top-0 h-full border-l border-white/[0.05]" style={{ left: pct(m) }}>
            <span className="absolute -bottom-5 -translate-x-1/2 whitespace-nowrap text-[10.5px] text-sand-500">{`${((m / 60) % 12) || 12}${m / 60 < 12 || m / 60 === 24 ? "a" : "p"}`}</span>
          </span>
        ))}
        {blocks.map((b) => {
          const past = b.end <= now;
          const current = b.start <= now && now < b.end;
          return (
            <button
              key={`${b.start}-${b.title}`}
              type="button"
              title={`${b.title} · ${fmtMinutes(b.start)} – ${fmtMinutes(b.end)} — click to move it`}
              onClick={() => dispatchEvent(new CustomEvent("arc:fill", { detail: `Move my ${b.title} to ` }))}
              className={cx(
                "absolute top-1 flex h-9 items-center overflow-hidden rounded-lg px-2 text-left text-[11.5px] font-medium transition hover:brightness-110",
                current ? "bg-[linear-gradient(180deg,#f6dfaa,#e5ad55)] text-[#1f1407] shadow-[0_0_18px_rgb(229_173_85/0.5)]" : past ? "bg-white/[0.06] text-sand-500" : "border border-gold-400/35 bg-gold-400/15 text-gold-100",
              )}
              style={{ left: pct(b.start), width: `max(6px, calc(${pct(b.end)} - ${pct(b.start)} - 2px))` }}
            >
              <span className="truncate">{b.title}</span>
            </button>
          );
        })}
        {now > start && now < end && (
          <span className="absolute -top-1.5 bottom-[-6px] w-px bg-rose-400" style={{ left: pct(now) }} aria-label="Now">
            <span className="absolute -left-[3px] -top-1 h-[7px] w-[7px] rounded-full bg-rose-400 shadow-[0_0_8px] shadow-rose-400" />
          </span>
        )}
        {!blocks.length && <span className="absolute inset-0 grid place-items-center text-[12.5px] text-sand-500">Nothing on your Clock today</span>}
      </div>
    </motion.div>
  );
}
