import { useEffect, useRef } from "react";
import type { Phase } from "../../store";

/**
 * "Arcane orbit": ARC's planet floating over a turning magic circle, ringed by spectral swords, with embers,
 * stars and the odd shooting star. Drawn on a canvas from code (no images). It reacts to what ARC is doing:
 * the swords speed up and glow while it thinks or works, and the circle pulses with your voice while it listens.
 */

type Colors = { accent: string; soft: string; hi: string; mid: string; lo: string };
const readColors = (): Colors => {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => s.getPropertyValue(n).trim() || d;
  return { accent: v("--accent", "#e6a774"), soft: v("--accent-soft", "#f2c9a0"), hi: v("--planet-hi", "#f0b382"), mid: v("--planet-mid", "#c0623a"), lo: v("--planet-lo", "#4a1a0e") };
};

const rand = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const SWORDS = 7;

export function OrbitScene({ phase, level }: { phase: Phase; level: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ phase, level });
  live.current = { phase, level };

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let colors = readColors();
    const obs = new MutationObserver(() => (colors = readColors()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-accent"] });

    let W = 0, H = 0, dpr = 1;
    const size = () => {
      const r = canvas.getBoundingClientRect();
      dpr = Math.min(2, devicePixelRatio || 1);
      W = r.width;
      H = r.height;
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(canvas);

    const stars = Array.from({ length: 90 }, (_, i) => ({ x: rand(i), y: rand(i + 500), r: 0.4 + rand(i + 900) * 1.1, p: rand(i + 77) * 6.28 }));
    const embers: { x: number; y: number; vx: number; vy: number; life: number; max: number }[] = [];
    let shoot: { x: number; y: number; vx: number; vy: number; life: number } | null = null;
    let t = 0, last = performance.now(), energy = 0, voice = 0, raf = 0;

    // Two original blade styles alternate around the orbit. The tip points along +y (down), the hilt along -y.
    // Katana-inspired: a gentle curve, an angled tip, a wavy temper line, a round guard and a diamond-wrapped grip.
    const katana = (L: number, glow: number, k: number) => {
      const B = L * 0.66, w0 = L * 0.052, w1 = L * 0.04, end = B * 0.88, N = 14;
      const bend = (y: number) => (y / B) ** 2 * L * 0.07;
      const wid = (y: number) => w0 + (w1 - w0) * (y / B);
      const steel = ctx.createLinearGradient(-w0, 0, w0 + L * 0.07, 0);
      steel.addColorStop(0, "#8f8a86");
      steel.addColorStop(0.55, "#e9e4de");
      steel.addColorStop(1, "#ffffff");
      ctx.fillStyle = steel;
      ctx.shadowColor = colors.accent;
      ctx.shadowBlur = 8 + glow * 16;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const y = (end * i) / N;
        ctx.lineTo(bend(y) - wid(y) / 2, y); // spine
      }
      ctx.lineTo(bend(B) - w1 * 0.35, B); // angled tip
      for (let i = N; i >= 0; i--) {
        const y = (end * i) / N + (i === N ? (B - end) * 0.4 : 0);
        ctx.lineTo(bend(y) + wid(y) / 2, y); // edge
      }
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
      // glowing temper line, and the ridge line
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = colors.soft;
      ctx.globalAlpha *= 0.8;
      ctx.lineWidth = Math.max(0.6, L * 0.007);
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) {
        const y = L * 0.03 + ((end - L * 0.03) * i) / 40;
        ctx.lineTo(bend(y) + wid(y) * (0.12 + 0.1 * Math.sin((y / L) * 70 + k)), y);
      }
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = "rgba(60,56,54,0.55)";
      ctx.lineWidth = Math.max(0.5, L * 0.004);
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const y = (end * i) / N;
        ctx.lineTo(bend(y) - wid(y) * 0.12, y);
      }
      ctx.stroke();
      // collar, round guard, wrapped grip, end cap
      ctx.fillStyle = colors.hi;
      ctx.fillRect(-w0 * 0.6, 0, w0 * 1.2, L * 0.035);
      ctx.fillStyle = "#1a1412";
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = Math.max(0.8, L * 0.01);
      ctx.beginPath();
      ctx.ellipse(0, -L * 0.008, L * 0.115, L * 0.032, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      const gTop = -L * 0.3, gBot = -L * 0.03, gw = L * 0.05;
      ctx.fillStyle = colors.lo;
      ctx.beginPath();
      ctx.roundRect(-gw / 2, gTop, gw, gBot - gTop, gw * 0.3);
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      ctx.rect(-gw / 2, gTop, gw, gBot - gTop);
      ctx.clip();
      ctx.strokeStyle = colors.soft;
      ctx.globalAlpha *= 0.75;
      ctx.lineWidth = Math.max(0.6, L * 0.008);
      const step = gw * 0.9;
      for (let y = gTop - gw; y < gBot + gw; y += step) {
        ctx.beginPath();
        ctx.moveTo(-gw / 2, y);
        ctx.lineTo(gw / 2, y + step);
        ctx.moveTo(gw / 2, y);
        ctx.lineTo(-gw / 2, y + step);
        ctx.stroke();
      }
      ctx.restore();
      ctx.fillStyle = colors.accent;
      ctx.beginPath();
      ctx.roundRect(-gw * 0.6, gTop - L * 0.025, gw * 1.2, L * 0.03, L * 0.01);
      ctx.fill();
    };

    // Runeblade: a straight double edge with a fuller of glowing runes, a swept-wing guard with a gem, a banded grip.
    const runeblade = (L: number, glow: number, k: number) => {
      const B = L * 0.64, w0 = L * 0.078, w1 = L * 0.056, shoulder = B * 0.84;
      const steel = ctx.createLinearGradient(-w0 / 2, 0, w0 / 2, 0);
      steel.addColorStop(0, "#9a948e");
      steel.addColorStop(0.5, "#fbf7f2");
      steel.addColorStop(1, "#9a948e");
      ctx.fillStyle = steel;
      ctx.shadowColor = colors.accent;
      ctx.shadowBlur = 8 + glow * 16;
      ctx.beginPath();
      ctx.moveTo(-w0 / 2, 0);
      ctx.lineTo(-w1 / 2, shoulder);
      ctx.quadraticCurveTo(-w1 * 0.3, B * 0.95, 0, B);
      ctx.quadraticCurveTo(w1 * 0.3, B * 0.95, w1 / 2, shoulder);
      ctx.lineTo(w0 / 2, 0);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
      const fw = L * 0.022, fEnd = B * 0.72;
      ctx.fillStyle = "rgba(40,34,32,0.75)";
      ctx.beginPath();
      ctx.roundRect(-fw / 2, L * 0.05, fw, fEnd - L * 0.05, fw / 2);
      ctx.fill();
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = colors.accent;
      ctx.shadowColor = colors.accent;
      ctx.shadowBlur = 6 + glow * 10;
      ctx.lineWidth = Math.max(0.6, L * 0.007);
      const base = ctx.globalAlpha;
      for (let i = 0; i < 7; i++) {
        const y = L * 0.08 + ((fEnd - L * 0.12) * i) / 6, h = L * 0.022;
        ctx.globalAlpha = base * (0.55 + 0.45 * Math.sin(k * 2 + i * 0.9));
        ctx.beginPath();
        if (i % 3 === 0) {
          ctx.moveTo(-fw * 0.3, y - h / 2);
          ctx.lineTo(fw * 0.3, y + h / 2);
          ctx.moveTo(fw * 0.3, y - h / 2);
          ctx.lineTo(-fw * 0.3, y + h / 2);
        } else if (i % 3 === 1) {
          ctx.moveTo(0, y - h / 2);
          ctx.lineTo(0, y + h / 2);
          ctx.moveTo(0, y - h * 0.1);
          ctx.lineTo(fw * 0.32, y - h * 0.4);
        } else {
          ctx.moveTo(-fw * 0.3, y - h * 0.3);
          ctx.lineTo(0, y + h / 2);
          ctx.lineTo(fw * 0.3, y - h * 0.3);
        }
        ctx.stroke();
      }
      ctx.restore();
      const gx = L * 0.19;
      const guard = ctx.createLinearGradient(-gx, 0, gx, 0);
      guard.addColorStop(0, colors.mid);
      guard.addColorStop(0.5, colors.hi);
      guard.addColorStop(1, colors.mid);
      ctx.fillStyle = guard;
      ctx.beginPath();
      ctx.moveTo(0, -L * 0.03);
      ctx.quadraticCurveTo(gx * 0.55, -L * 0.05, gx, L * 0.055);
      ctx.quadraticCurveTo(gx * 0.6, L * 0.005, 0, L * 0.028);
      ctx.quadraticCurveTo(-gx * 0.6, L * 0.005, -gx, L * 0.055);
      ctx.quadraticCurveTo(-gx * 0.55, -L * 0.05, 0, -L * 0.03);
      ctx.fill();
      const gem = (y: number, rr: number) => {
        ctx.save();
        ctx.fillStyle = "#5cc8b2";
        ctx.shadowColor = "#5cc8b2";
        ctx.shadowBlur = 6 + glow * 10;
        ctx.beginPath();
        ctx.moveTo(0, y - rr);
        ctx.lineTo(rr * 0.8, y);
        ctx.lineTo(0, y + rr);
        ctx.lineTo(-rr * 0.8, y);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };
      gem(0, L * 0.028);
      const gTop = -L * 0.24, gw = L * 0.042;
      ctx.fillStyle = colors.lo;
      ctx.fillRect(-gw / 2, gTop, gw, -L * 0.03 - gTop);
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = Math.max(0.6, L * 0.007);
      for (let y = gTop + L * 0.02; y < -L * 0.035; y += L * 0.026) {
        ctx.beginPath();
        ctx.moveTo(-gw / 2, y);
        ctx.lineTo(gw / 2, y + L * 0.01);
        ctx.stroke();
      }
      ctx.fillStyle = colors.hi;
      ctx.beginPath();
      ctx.moveTo(0, gTop - L * 0.07);
      ctx.lineTo(L * 0.035, gTop - L * 0.02);
      ctx.lineTo(0, gTop + L * 0.005);
      ctx.lineTo(-L * 0.035, gTop - L * 0.02);
      ctx.closePath();
      ctx.fill();
      gem(gTop - L * 0.025, L * 0.016);
    };

    const sword = (x: number, y: number, L: number, angle: number, alpha: number, glow: number, kind: number, k: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.globalAlpha = alpha;
      const aura = ctx.createRadialGradient(0, L * 0.25, 0, 0, L * 0.25, L * 0.45);
      aura.addColorStop(0, `rgba(230,167,116,${0.1 + glow * 0.12})`);
      aura.addColorStop(1, "rgba(230,167,116,0)");
      ctx.fillStyle = aura;
      ctx.fillRect(-L * 0.45, -L * 0.2, L * 0.9, L * 0.9);
      if (kind === 0) katana(L, glow, k);
      else runeblade(L, glow, k);
      ctx.restore();
    };

    const runeCircle = (cx: number, cy: number, R: number, spin: number, bright: number) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, 0.3);
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = colors.accent;
      ctx.shadowColor = colors.accent;
      ctx.shadowBlur = 14 * bright;
      const ring = (r: number, w: number, a: number) => {
        ctx.globalAlpha = a * bright;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
      };
      ring(R, 2.2, 0.9);
      ring(R * 0.92, 1, 0.6);
      ring(R * 0.62, 1.4, 0.7);
      ring(R * 0.3, 1, 0.5);
      // rune band: ticks and small glyphs between the two outer rings
      ctx.save();
      ctx.rotate(spin);
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        ctx.save();
        ctx.rotate(a);
        ctx.globalAlpha = 0.75 * bright;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        if (i % 4 === 0) {
          ctx.moveTo(R * 0.935, -R * 0.012);
          ctx.lineTo(R * 0.985, 0);
          ctx.lineTo(R * 0.935, R * 0.012);
        } else if (i % 4 === 2) {
          ctx.moveTo(R * 0.94, 0);
          ctx.lineTo(R * 0.98, 0);
          ctx.moveTo(R * 0.96, -R * 0.01);
          ctx.lineTo(R * 0.96, R * 0.01);
        } else {
          ctx.arc(R * 0.96, 0, R * 0.006, 0, Math.PI * 2);
        }
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
      // two counter-turning triangles (a star) inside
      for (const dir of [1, -1]) {
        ctx.save();
        ctx.rotate(-spin * 1.6 * dir + (dir < 0 ? Math.PI : 0));
        ctx.globalAlpha = 0.55 * bright;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        for (let k = 0; k <= 3; k++) {
          const a = (k / 3) * Math.PI * 2 - Math.PI / 2;
          const px = Math.cos(a) * R * 0.6, py = Math.sin(a) * R * 0.6;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    };

    const planet = (cx: number, cy: number, r: number, back: boolean) => {
      const ringA = r * 1.85, ringB = r * 0.5, tilt = -0.32;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tilt);
      ctx.strokeStyle = "rgba(246,236,223,0.85)";
      ctx.lineWidth = Math.max(1.5, r * 0.07);
      ctx.beginPath();
      if (back) ctx.ellipse(0, 0, ringA, ringB, 0, Math.PI, Math.PI * 2);
      else ctx.ellipse(0, 0, ringA, ringB, 0, 0, Math.PI);
      ctx.stroke();
      ctx.restore();
      if (!back) return;
      const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r * 1.05);
      g.addColorStop(0, colors.hi);
      g.addColorStop(0.6, colors.mid);
      g.addColorStop(1, colors.lo);
      ctx.save();
      ctx.shadowColor = colors.accent;
      ctx.shadowBlur = r * 0.9;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      // gas bands
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = "#000";
      for (let k = -3; k <= 3; k++) ctx.fillRect(cx - r, cy + k * r * 0.3 + Math.sin(t * 0.3 + k) * r * 0.03, r * 2, r * 0.08);
      ctx.restore();
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const { phase: ph, level: lv } = live.current;
      const busy = ph === "thinking" || ph === "working";
      energy += ((busy ? 1 : ph === "speaking" ? 0.6 : ph === "listening" ? 0.4 : 0) - energy) * Math.min(1, dt * 3);
      voice += ((ph === "listening" ? lv : 0) - voice) * Math.min(1, dt * 10);
      t += dt * (1 + energy * 1.8);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const S = Math.min(W, H * 1.25);
      const cx = W / 2, cy = H * 0.44 + Math.sin(t * 0.8) * S * 0.012;
      const r = S * 0.11;

      // stars
      for (const s of stars) {
        ctx.globalAlpha = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(t * 1.3 + s.p));
        ctx.fillStyle = "#f4efe7";
        ctx.beginPath();
        ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // shooting star
      if (!shoot && Math.random() < dt * 0.12) shoot = { x: Math.random() * W * 0.6, y: Math.random() * H * 0.3, vx: W * 0.55, vy: H * 0.22, life: 1 };
      if (shoot) {
        shoot.x += shoot.vx * dt;
        shoot.y += shoot.vy * dt;
        shoot.life -= dt * 1.4;
        const g = ctx.createLinearGradient(shoot.x, shoot.y, shoot.x - shoot.vx * 0.18, shoot.y - shoot.vy * 0.18);
        g.addColorStop(0, `rgba(255,240,225,${Math.max(0, shoot.life)})`);
        g.addColorStop(1, "rgba(255,240,225,0)");
        ctx.strokeStyle = g;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(shoot.x, shoot.y);
        ctx.lineTo(shoot.x - shoot.vx * 0.18, shoot.y - shoot.vy * 0.18);
        ctx.stroke();
        if (shoot.life <= 0) shoot = null;
      }

      // magic circle and the light it throws up
      const circleY = cy + r * 2.35, circleR = r * 2.6 * (1 + voice * 0.12);
      const beam = ctx.createLinearGradient(0, circleY, 0, cy - r);
      beam.addColorStop(0, `rgba(230,167,116,${0.16 + energy * 0.12})`);
      beam.addColorStop(1, "rgba(230,167,116,0)");
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(cx - circleR * 0.62, circleY);
      ctx.lineTo(cx + circleR * 0.62, circleY);
      ctx.lineTo(cx + r * 1.1, cy - r);
      ctx.lineTo(cx - r * 1.1, cy - r);
      ctx.closePath();
      ctx.fill();
      runeCircle(cx, circleY, circleR, t * 0.25, 0.75 + energy * 0.25 + voice * 0.4);

      // embers rising from the circle
      if (!reduce && embers.length < 70 && Math.random() < dt * (14 + energy * 30)) {
        const a = Math.random() * Math.PI * 2, d = Math.random() * circleR * 0.9;
        embers.push({ x: cx + Math.cos(a) * d, y: circleY + Math.sin(a) * d * 0.3, vx: (Math.random() - 0.5) * 8, vy: -(18 + Math.random() * 30), life: 0, max: 2 + Math.random() * 2.5 });
      }
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (let i = embers.length - 1; i >= 0; i--) {
        const e = embers[i];
        e.life += dt;
        e.x += (e.vx + Math.sin(t * 2 + i) * 6) * dt;
        e.y += e.vy * dt;
        const k = e.life / e.max;
        if (k >= 1) {
          embers.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = Math.sin(k * Math.PI) * 0.9;
        ctx.fillStyle = colors.soft;
        ctx.beginPath();
        ctx.arc(e.x, e.y, 1.1 + (1 - k) * 1.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // swords on a tilted orbit; the back half is drawn behind the planet
      const orbitA = r * 3.2, orbitB = r * 0.95, L = r * 1.5;
      const swords = Array.from({ length: SWORDS }, (_, i) => {
        const a = t * 0.45 + (i / SWORDS) * Math.PI * 2;
        const depth = Math.sin(a);
        return { i, a, depth, x: cx + Math.cos(a) * orbitA, y: cy - r * 0.1 + depth * orbitB + Math.sin(t * 2 + i) * r * 0.08 };
      }).sort((p, q) => p.depth - q.depth);
      const drawSword = (s: (typeof swords)[number]) => {
        const scale = 0.78 + (s.depth + 1) * 0.16;
        sword(s.x, s.y - L * 0.22 * scale, L * scale, Math.cos(s.a) * 0.18, 0.5 + (s.depth + 1) * 0.25, energy, s.i % 2, t + s.i);
      };
      swords.filter((s) => s.depth < 0).forEach(drawSword);
      planet(cx, cy, r, true);
      planet(cx, cy, r, false);
      swords.filter((s) => s.depth >= 0).forEach(drawSword);

      if (!reduce) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      obs.disconnect();
    };
  }, []);

  return <canvas ref={ref} className="h-full w-full" aria-hidden />;
}
