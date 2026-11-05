import { useEffect, useRef } from "react";
import type { Phase } from "../store";

const FEEL: Record<Phase, { speed: number; glow: number }> = {
  ready: { speed: 0.12, glow: 0.22 },
  listening: { speed: 0.2, glow: 0.34 },
  thinking: { speed: 0.55, glow: 0.3 },
  working: { speed: 0.75, glow: 0.36 },
  speaking: { speed: 0.22, glow: 0.4 },
  offline: { speed: 0.02, glow: 0.08 },
};

function vars() {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => s.getPropertyValue(n).trim() || d;
  return { accent: v("--accent", "#e6a774"), soft: v("--accent-soft", "#f2c9a0"), hi: v("--planet-hi", "#f0b382"), mid: v("--planet-mid", "#c0623a"), lo: v("--planet-lo", "#4a1a0e") };
}

function alpha(hex: string, a: number) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** ARC's planet: the sphere, its tilted ring, the orbit and its moons. It moves with ARC's state and your voice. */
export function Planet({ phase, level, onPress, onRelease }: { phase: Phase; level: number; onPress?: () => void; onRelease?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ phase, level });
  live.current = { phase, level };

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let colors = vars();
    const obs = new MutationObserver(() => (colors = vars()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-accent"] });
    const stars = Array.from({ length: 22 }, (_, i) => ({ x: ((i * 7919) % 1000) / 1000, y: ((i * 104729) % 1000) / 1000, r: 0.6 + ((i * 31) % 10) / 12, p: i }));
    let raf = 0;
    let t = 0;
    let last = performance.now();
    let glow = 0.2;
    let lvl = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const { phase: ph, level: lv } = live.current;
      const feel = FEEL[ph];
      t += dt * feel.speed * (reduce ? 0 : 1);
      glow += (feel.glow + (ph === "speaking" ? Math.sin(now / 260) * 0.08 : 0) - glow) * 0.06;
      lvl += (lv - lvl) * 0.25;

      const dpr = Math.min(2, devicePixelRatio || 1);
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const off = ph === "offline" ? 0.45 : 1;
      ctx.globalAlpha = off;

      const cx = w / 2;
      const cy = h * 0.46;
      const R = Math.max(34, Math.min(h * 0.23, w * 0.11, 130));

      // stars
      for (const s of stars) {
        const a = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(now / 1400 + s.p));
        ctx.fillStyle = `rgba(233,226,214,${(reduce ? 0.4 : a) * off})`;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h * 0.86, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // outer orbit
      const orx = Math.min(w * 0.4, R * 4.1);
      const ory = orx * 0.34;
      const tilt = -0.12;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tilt);
      ctx.strokeStyle = alpha(colors.accent, 0.55);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(0, 0, orx, ory, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([2, 5]);
      ctx.strokeStyle = "rgba(233,226,214,0.16)";
      ctx.beginPath();
      ctx.ellipse(0, 0, R * 1.9, R * 1.55, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      const moons = [
        { off: 0.2, sp: 1.0, draw: (x: number, y: number) => { ctx.strokeStyle = "#e58aa3"; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.ellipse(x, y, 6.5, 4, -0.5, 0, Math.PI * 2); ctx.stroke(); } },
        { off: 2.3, sp: 0.8, draw: (x: number, y: number) => { ctx.fillStyle = "#5cc8b2"; ctx.beginPath(); ctx.ellipse(x, y, 7, 3.6, -0.3, 0, Math.PI * 2); ctx.fill(); } },
        { off: 3.6, sp: 0.65, draw: (x: number, y: number) => { ctx.fillStyle = colors.accent; ctx.beginPath(); ctx.ellipse(x, y, 10, 2.6, 0, 0, Math.PI * 2); ctx.fill(); } },
        { off: 5.1, sp: 0.9, draw: (x: number, y: number) => { ctx.strokeStyle = "rgba(233,226,214,0.7)"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.ellipse(x, y, 6, 3, 0.2, 0, Math.PI * 2); ctx.stroke(); } },
      ];
      const pos = (a: number) => {
        const x = Math.cos(a) * orx;
        const y = Math.sin(a) * ory;
        return { x: cx + x * Math.cos(tilt) - y * Math.sin(tilt), y: cy + x * Math.sin(tilt) + y * Math.cos(tilt), front: Math.sin(a) > 0 };
      };
      const moonAt = moons.map((m) => ({ m, p: pos(m.off + t * m.sp * 2) }));
      for (const { m, p } of moonAt) if (!p.front) m.draw(p.x, p.y);

      // glow
      const g = ctx.createRadialGradient(cx, cy, R * 0.6, cx, cy, R * 2.6);
      g.addColorStop(0, alpha(colors.accent, glow));
      g.addColorStop(1, alpha(colors.accent, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 2.6, 0, Math.PI * 2);
      ctx.fill();

      // listening ripples
      if (ph === "listening") {
        for (let i = 0; i < 2; i++) {
          const k = ((now / 1400 + i / 2) % 1);
          ctx.strokeStyle = alpha(colors.soft, (1 - k) * (0.18 + lvl * 0.5));
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(cx, cy, R * (1.05 + k * 0.9 + lvl * 0.3), 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      const ring = (front: boolean) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-0.3);
        const grad = ctx.createLinearGradient(-R * 1.7, 0, R * 1.7, 0);
        grad.addColorStop(0, "rgba(255,255,255,0.15)");
        grad.addColorStop(0.5, `rgba(255,244,230,${0.75 + lvl * 0.25})`);
        grad.addColorStop(1, "rgba(255,255,255,0.2)");
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.2 + lvl * 2.5 + (ph === "thinking" || ph === "working" ? Math.sin(now / 120) * 0.6 + 0.6 : 0);
        ctx.beginPath();
        ctx.ellipse(0, 0, R * 1.62, R * 0.4, 0, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      };
      ring(false);

      // sphere
      const s = ctx.createRadialGradient(cx - R * 0.38, cy - R * 0.45, R * 0.08, cx, cy, R * 1.12);
      s.addColorStop(0, colors.hi);
      s.addColorStop(0.55, colors.mid);
      s.addColorStop(1, colors.lo);
      ctx.fillStyle = s;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();
      for (let i = -2; i <= 2; i++) {
        ctx.fillStyle = `rgba(40,10,4,${0.06 + Math.abs(i) * 0.015})`;
        ctx.beginPath();
        ctx.ellipse(cx + Math.sin(t * 2 + i) * 4, cy + i * R * 0.32, R * 1.2, R * 0.07, -0.25, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "rgba(30,6,2,0.35)";
      ctx.beginPath();
      ctx.ellipse(cx + R * 0.25, cy + R * 0.32, R * 0.12, R * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = alpha(colors.soft, 0.35);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, R + 0.5, 0, Math.PI * 2);
      ctx.stroke();
      ring(true);
      for (const { m, p } of moonAt) if (p.front) m.draw(p.x, p.y);

      // voice wave
      const wy = h - 16;
      const amp = ph === "listening" ? 2 + lvl * 14 : ph === "speaking" ? 4 + Math.sin(now / 200) * 2 : 3;
      const wg = ctx.createLinearGradient(0, 0, w, 0);
      wg.addColorStop(0, alpha(colors.accent, 0));
      wg.addColorStop(0.5, alpha(colors.accent, 0.45));
      wg.addColorStop(1, alpha(colors.accent, 0));
      ctx.strokeStyle = wg;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 4) {
        const y = wy + Math.sin(x / 38 + now / (ph === "ready" ? 1600 : 420)) * amp * Math.sin((x / w) * Math.PI);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (!reduce || ph !== "ready") raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      obs.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvas}
      role="button"
      tabIndex={0}
      aria-label={phase === "listening" ? "Listening: tap to send" : "Tap or hold to talk to ARC"}
      title="Tap to talk, or hold and release"
      onPointerDown={(e) => {
        if (!onPress) return;
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        onPress();
      }}
      onPointerUp={() => onRelease?.()}
      className="focus-ring block h-full w-full cursor-pointer touch-none select-none"
    />
  );
}
