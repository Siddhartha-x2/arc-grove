import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import type { Phase } from "../store";

// How the ribbon behaves in each phase: flow speed, amplitude, warmth.
const FEEL: Record<string, { speed: number; amp: number; warm: number; mute?: boolean }> = {
  idle: { speed: 0.32, amp: 1, warm: 1 },
  wake: { speed: 0.42, amp: 1.02, warm: 0.95 },
  active: { speed: 0.5, amp: 1.05, warm: 1 },
  recording: { speed: 0.9, amp: 1.15, warm: 1.1 },
  thinking: { speed: 1.6, amp: 0.92, warm: 1 },
  processing: { speed: 1.6, amp: 0.92, warm: 1 },
  working: { speed: 2.1, amp: 0.95, warm: 1.15 },
  speaking: { speed: 1.0, amp: 1.12, warm: 1.1 },
  muted: { speed: 0.08, amp: 0.85, warm: 0.4, mute: true },
  offline: { speed: 0.05, amp: 0.8, warm: 0.3, mute: true },
  error: { speed: 0.2, amp: 0.9, warm: 0.6 },
};

export function Orb({ phase, level, size, compact = false, onPress, onRelease }: {
  phase: Phase; level: number; size: number; compact?: boolean; onPress?: () => void; onRelease?: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ phase, level });
  live.current = { phase, level };

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(size * dpr);
    c.height = Math.round(size * dpr);
    const S = size * dpr;
    const R = S / 2 - 3 * dpr;
    const cx = S / 2;
    const cy = S / 2;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let t = 0;
    let smoothLevel = 0;
    let feel = FEEL.idle;
    let raf = 0;
    let last = performance.now();
    const strands = compact ? 26 : 48;

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const target = FEEL[live.current.phase] || FEEL.idle;
      // ease between phases so changes feel physical, not abrupt
      feel = {
        speed: feel.speed + (target.speed - feel.speed) * 0.06,
        amp: feel.amp + (target.amp - feel.amp) * 0.06,
        warm: feel.warm + (target.warm - feel.warm) * 0.06,
        mute: target.mute,
      };
      smoothLevel += (live.current.level - smoothLevel) * 0.25;
      t += dt * feel.speed;
      const pulse = live.current.phase === "speaking" ? 1 + 0.12 * Math.sin(now / 95) : 1;

      ctx.clearRect(0, 0, S, S);

      // sphere body
      const body = ctx.createRadialGradient(cx, cy * 1.08, R * 0.1, cx, cy, R);
      body.addColorStop(0, "#0d0d0f");
      body.addColorStop(0.7, "#070708");
      body.addColorStop(1, "#020203");
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R - 1 * dpr, 0, Math.PI * 2);
      ctx.clip();

      // warm inner glow from below
      const under = ctx.createRadialGradient(cx, cy + R * 0.95, 0, cx, cy + R * 0.95, R * 1.05);
      under.addColorStop(0, `rgba(229,173,85,${0.38 * feel.warm})`);
      under.addColorStop(1, "rgba(229,173,85,0)");
      ctx.fillStyle = under;
      ctx.fillRect(0, 0, S, S);

      // the silk ribbon
      ctx.globalCompositeOperation = "lighter";
      const step = S / 70;
      for (let i = 0; i < strands; i++) {
        const u = i / (strands - 1);
        const bell = Math.sin(Math.PI * u);
        const y0 = cy + R * 0.12 + (u - 0.5) * R * 0.34;
        const amp = R * (0.16 + 0.13 * bell) * feel.amp * (1 + smoothLevel * 0.9) * pulse;
        const phase = t * 2.2 + u * 1.9;
        const grad = ctx.createLinearGradient(cx - R, 0, cx + R, 0);
        const a = (0.05 + 0.34 * Math.pow(bell, 1.6)) * (feel.mute ? 0.5 : 1);
        if (feel.mute) {
          grad.addColorStop(0, `rgba(160,160,160,0)`);
          grad.addColorStop(0.5, `rgba(200,200,200,${a})`);
          grad.addColorStop(1, `rgba(160,160,160,0)`);
        } else {
          grad.addColorStop(0, `rgba(229,173,85,0)`);
          grad.addColorStop(0.18, `rgba(239,199,122,${a * 0.9})`);
          grad.addColorStop(0.48, `rgba(255,244,222,${a})`);
          grad.addColorStop(0.78, `rgba(196,212,236,${a * 0.75})`);
          grad.addColorStop(1, `rgba(170,190,220,0)`);
        }
        ctx.strokeStyle = grad;
        ctx.lineWidth = (u > 0.42 && u < 0.5 ? 1.4 : 0.6) * dpr;
        ctx.beginPath();
        for (let x = cx - R * 1.1; x <= cx + R * 1.1; x += step) {
          const k = (x - cx) / R; // -1..1
          const env = 0.55 + 0.45 * Math.cos(k * Math.PI * 0.5);
          const y =
            y0 +
            amp * env * Math.sin(k * Math.PI * 1.15 + phase) +
            amp * 0.32 * Math.sin(k * Math.PI * 2.6 - phase * 1.35 + u * 2.4);
          if (x === cx - R * 1.1) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.globalCompositeOperation = "source-over";

      // specular highlight
      const spec = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.5, 0, cx - R * 0.35, cy - R * 0.5, R * 0.75);
      spec.addColorStop(0, "rgba(255,255,255,0.16)");
      spec.addColorStop(0.5, "rgba(255,255,255,0.04)");
      spec.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = spec;
      ctx.fillRect(0, 0, S, S);
      ctx.restore();

      // rim: gold to ice, with a soft glow
      ctx.save();
      const rim = typeof ctx.createConicGradient === "function" ? ctx.createConicGradient(-Math.PI * 0.75 + t * 0.15, cx, cy) : null;
      const stops: [number, string][] = feel.mute
        ? [[0, "#9a9a9a"], [0.5, "#d0d0d0"], [1, "#9a9a9a"]]
        : [[0, "#fff4de"], [0.16, "#efc77a"], [0.34, "#cf9240"], [0.5, "#b8c7de"], [0.66, "#fff7e8"], [0.84, "#e5ad55"], [1, "#fff4de"]];
      if (rim) stops.forEach(([o, col]) => rim.addColorStop(o, col));
      ctx.strokeStyle = rim || "#efc77a";
      ctx.shadowColor = feel.mute ? "rgba(200,200,200,.25)" : `rgba(229,173,85,${0.55 + smoothLevel * 0.4})`;
      ctx.shadowBlur = (compact ? 14 : 34) * dpr;
      ctx.lineWidth = (compact ? 1.6 : 2.4) * dpr;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(255,255,255,0.14)";
      ctx.lineWidth = 1 * dpr;
      ctx.beginPath();
      ctx.arc(cx, cy, R - 4 * dpr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      if (!reduce && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const onVis = () => {
      if (!document.hidden && !reduce) {
        last = performance.now();
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(frame);
      }
    };
    raf = requestAnimationFrame(frame);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [size, compact]);

  return (
    <motion.button
      type="button"
      aria-label="Hold to talk to ARC"
      onPointerDown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        onPress?.();
      }}
      onPointerUp={() => onRelease?.()}
      onPointerCancel={() => onRelease?.()}
      className="relative grid shrink-0 touch-none place-items-center rounded-full outline-offset-8"
      style={{ width: size, height: size }}
      animate={{ scale: 1 + level * 0.05 }}
      transition={{ type: "spring", stiffness: 300, damping: 24 }}
      whileTap={{ scale: 0.98 }}
    >
      {!compact && (
        <motion.svg
          viewBox="0 0 200 200"
          className="pointer-events-none absolute -inset-[9%] h-[118%] w-[118%] overflow-visible"
          animate={{ rotate: 360 }}
          transition={{ duration: phase === "thinking" || phase === "working" ? 14 : 70, repeat: Infinity, ease: "linear" }}
          aria-hidden
        >
          <defs>
            <linearGradient id="orbit" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#f6dfaa" stopOpacity="0.9" />
              <stop offset="1" stopColor="#a26d2a" stopOpacity="0.2" />
            </linearGradient>
          </defs>
          <circle cx="100" cy="100" r="97" fill="none" stroke="rgba(246,223,170,0.07)" strokeWidth="0.4" />
          <path d="M100 3a97 97 0 0 1 86 52" fill="none" stroke="url(#orbit)" strokeWidth="0.7" strokeLinecap="round" />
          <path d="M14 145a97 97 0 0 1-11-45" fill="none" stroke="url(#orbit)" strokeWidth="0.7" strokeLinecap="round" />
          {[[197, 100, 1.3], [3, 100, 1.3], [100, 197, 1.1], [168.6, 31.4, 0.9], [31.4, 168.6, 0.9], [185, 140, 0.7]].map(([x, y, r]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill="#efc77a" opacity="0.85" />
          ))}
        </motion.svg>
      )}
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-hidden />
      <svg viewBox="0 0 64 64" className="relative" style={{ width: size * 0.24, height: size * 0.24, transform: "translateY(-12%)" }} aria-hidden>
        <defs>
          <linearGradient id="arc-mark" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#fbf0d6" />
            <stop offset="0.45" stopColor="#e5ad55" />
            <stop offset="1" stopColor="#a26d2a" />
          </linearGradient>
          <filter id="arc-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="2.4" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        <path d="M8 54 30.5 10a1.7 1.7 0 0 1 3 0L56 54l-9-6.5L32 20 17 47.5 8 54z" fill="url(#arc-mark)" filter="url(#arc-glow)" />
      </svg>
    </motion.button>
  );
}
