import { createElement, useEffect, useRef, type ComponentType } from "react";
import type { Phase } from "../../store";

/**
 * A small engine for ARC's animated scenes: it sizes the canvas for the screen, runs the frame loop, tracks what
 * ARC is doing, and hands each frame to the scene's painter. Scenes only paint.
 */

export type SceneProps = { phase: Phase; level: number };
export type Colors = { accent: string; soft: string; deep: string };
export type Frame = {
  ctx: CanvasRenderingContext2D;
  W: number;
  H: number;
  /** a size unit: min(width, height * 1.6) */
  S: number;
  t: number;
  dt: number;
  /** 0..1, rises while ARC thinks or works */
  energy: number;
  /** 0..1, your voice level while listening */
  voice: number;
  busy: boolean;
  listening: boolean;
  /** seconds since the last answer arrived (Infinity before the first) */
  since: number;
  colors: Colors;
};
export type Painter = (f: Frame) => void;

const readColors = (): Colors => {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => s.getPropertyValue(n).trim() || d;
  return { accent: v("--accent", "#e6a774"), soft: v("--accent-soft", "#f2c9a0"), deep: v("--accent-deep", "#b4552e") };
};

export function makeScene(setup: () => Painter): ComponentType<SceneProps> {
  function SceneCanvas({ phase, level }: SceneProps) {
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
      const paint = setup();
      let t = 0, last = performance.now(), raf = 0, energy = 0, voice = 0, dim = 0, busyPrev = false, answered = -Infinity;
      const step = (dt: number) => {
        const { phase: ph, level: lv } = live.current;
        const busy = ph === "thinking" || ph === "working";
        if (busyPrev && !busy && ph !== "offline") answered = t;
        busyPrev = busy;
        energy += ((busy ? 1 : ph === "speaking" ? 0.5 : ph === "listening" ? 0.3 : 0) - energy) * Math.min(1, dt * 3);
        voice += ((ph === "listening" ? lv : 0) - voice) * Math.min(1, dt * 10);
        dim += ((ph === "offline" ? 1 : 0) - dim) * Math.min(1, dt * 2);
        t += dt;
        if (W < 2 || H < 2) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
        paint({ ctx, W, H, S: Math.min(W, H * 1.6), t, dt, energy, voice, busy, listening: ph === "listening", since: t - answered, colors });
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
        if (dim > 0.01) {
          ctx.fillStyle = `rgba(10,10,12,${dim * 0.55})`;
          ctx.fillRect(0, 0, W, H);
        }
      };
      const frame = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        step(dt);
        raf = requestAnimationFrame(frame);
      };
      if (reduce) {
        // One settled, still picture: run the scene forward quietly, then stop.
        requestAnimationFrame(() => {
          for (let i = 0; i < 120; i++) step(1 / 60);
        });
      } else raf = requestAnimationFrame(frame);
      return () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        obs.disconnect();
      };
    }, []);
    return createElement("canvas", { ref, className: "h-full w-full", "aria-hidden": true });
  }
  return SceneCanvas;
}

// ---- helpers shared by scenes ------------------------------------------------------------------------------------

export const rand = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
export const ease = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;
export const TAU = Math.PI * 2;

export function rgba(hex: string, a: number) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** A soft additive glow. */
export function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, a: number) {
  if (r <= 0 || a <= 0) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(color, a));
  g.addColorStop(1, rgba(color, 0));
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();
}

export type Star = { x: number; y: number; r: number; p: number };
export const makeStars = (n: number, seed = 0): Star[] => Array.from({ length: n }, (_, i) => ({ x: rand(i + seed), y: rand(i + seed + 500), r: 0.4 + rand(i + seed + 900) * 1.1, p: rand(i + seed + 77) * TAU }));
export function drawStars(f: Frame, stars: Star[], color = "#f4efe7", base = 0.25) {
  const { ctx, W, H, t } = f;
  ctx.fillStyle = color;
  for (const s of stars) {
    ctx.globalAlpha = base + 0.5 * (0.5 + 0.5 * Math.sin(t * 1.3 + s.p));
    ctx.beginPath();
    ctx.arc(s.x * W, s.y * H, s.r, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** A four-point sparkle. */
export function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, a: number) {
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
  ctx.restore();
}

/** A jagged bolt between two points (seeded so it can flicker on a schedule). */
export function bolt(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, seed: number, jitter: number, color: string, width: number, a: number) {
  const n = 9, dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.strokeStyle = rgba(color, a);
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  for (let i = 1; i < n; i++) {
    const k = i / n, off = (rand(seed * 13.7 + i) - 0.5) * jitter * Math.sin(Math.PI * k) * 2;
    ctx.lineTo(x1 + dx * k + nx * off, y1 + dy * k + ny * off);
  }
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.lineWidth = width * 0.4;
  ctx.strokeStyle = rgba("#ffffff", a);
  ctx.stroke();
  ctx.restore();
}

// ---- dragons ---------------------------------------------------------------------------------------------------

export type Pt = { x: number; y: number };
export type DragonLook = { light: string; mid: string; dark: string; fin: string; eye: string; glowColor: string };
export type BodyPt = Pt & { z: number };

/**
 * Paint a serpentine dragon along `body` (index 0 is the head). `which` picks the segments to paint, so a scene can
 * paint the part behind something first and the part in front after it.
 */
export function dragon(ctx: CanvasRenderingContext2D, body: BodyPt[], width: number, look: DragonLook, t: number, which: (p: BodyPt) => boolean, energy = 0) {
  const n = body.length;
  const w = (i: number) => {
    const s = i / (n - 1);
    return width * (s < 0.08 ? 0.75 + s * 3 : Math.max(0.12, 1 - (s - 0.08) * 1.0)) * (0.92 + 0.08 * Math.sin(s * 30 - t * 4));
  };
  const nrm = (i: number) => {
    const a = body[Math.max(0, i - 1)], b = body[Math.min(n - 1, i + 1)];
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    return { x: -dy / l, y: dx / l };
  };
  ctx.save();
  ctx.lineCap = "round";
  // halo
  for (let i = n - 1; i >= 1; i -= 2) {
    if (!which(body[i])) continue;
    glow(ctx, body[i].x, body[i].y, w(i) * 2.2, look.glowColor, 0.05 + energy * 0.05);
  }
  for (let i = n - 1; i >= 1; i--) {
    const a = body[i], b = body[i - 1];
    if (!which(a)) continue;
    const k = nrm(i), ww = w(i);
    // fins along the back
    if (i % 3 === 0 && i < n - 3) {
      ctx.fillStyle = look.fin;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.moveTo(a.x + k.x * ww * 0.45, a.y + k.y * ww * 0.45);
      ctx.lineTo(a.x + k.x * ww * (1.25 + 0.15 * Math.sin(t * 3 + i)) - (b.x - a.x) * 1.4, a.y + k.y * ww * (1.25 + 0.15 * Math.sin(t * 3 + i)) - (b.y - a.y) * 1.4);
      ctx.lineTo(b.x + k.x * ww * 0.45, b.y + k.y * ww * 0.45);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    // claws near the front and middle
    if (i === Math.round(n * 0.18) || i === Math.round(n * 0.5)) {
      ctx.strokeStyle = look.mid;
      ctx.lineWidth = ww * 0.22;
      const cx = a.x - k.x * ww * 0.5, cy = a.y - k.y * ww * 0.5;
      const lx = cx - k.x * ww * 0.9 + (b.x - a.x) * 2, ly = cy - k.y * ww * 0.9 + (b.y - a.y) * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(lx, ly);
      ctx.stroke();
      ctx.strokeStyle = look.light;
      ctx.lineWidth = Math.max(0.8, ww * 0.06);
      for (let c = -1; c <= 1; c++) {
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx - k.x * ww * 0.35 + c * k.y * ww * 0.2, ly - k.y * ww * 0.35 - c * k.x * ww * 0.2);
        ctx.stroke();
      }
    }
  }
  // the body: one smooth tapered shape per visible run, with a belly line, a highlight and rows of scales
  const runs: number[][] = [];
  let run: number[] = [];
  for (let i = 0; i < n; i++) {
    if (which(body[i])) run.push(i);
    else if (run.length) (runs.push(run), (run = []));
  }
  if (run.length) runs.push(run);
  for (const r of runs) {
    if (r.length < 2) continue;
    const left: Pt[] = [], right: Pt[] = [];
    for (const i of r) {
      const k = nrm(i), half = w(i) / 2;
      left.push({ x: body[i].x + k.x * half, y: body[i].y + k.y * half });
      right.push({ x: body[i].x - k.x * half, y: body[i].y - k.y * half });
    }
    const first = r[0], lastI = r[r.length - 1];
    const g = ctx.createLinearGradient(body[first].x, body[first].y, body[lastI].x, body[lastI].y);
    g.addColorStop(0, look.mid);
    g.addColorStop(1, look.dark);
    ctx.fillStyle = g;
    ctx.beginPath();
    left.forEach((p, j) => (j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    for (let j = right.length - 1; j >= 0; j--) ctx.lineTo(right[j].x, right[j].y);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = look.dark;
    ctx.lineWidth = Math.max(0.8, width * 0.05);
    ctx.stroke();
    const along = (off: number) => {
      ctx.beginPath();
      r.forEach((i, j) => {
        const k = nrm(i), d = (w(i) / 2) * off;
        const x = body[i].x + k.x * d, y = body[i].y + k.y * d;
        j ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      });
    };
    ctx.lineJoin = "round";
    ctx.strokeStyle = look.light;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = width * 0.16;
    along(0.42);
    ctx.stroke();
    ctx.strokeStyle = look.dark;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = width * 0.1;
    along(-0.55);
    ctx.stroke();
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = Math.max(0.6, width * 0.045);
    for (const i of r) {
      if (i % 2 || i === 0) continue;
      const k = nrm(i), ww = w(i), base = Math.atan2(k.y, k.x);
      for (const off of [-0.18, 0.18]) {
        const sx = body[i].x + k.x * ww * off, sy = body[i].y + k.y * ww * off;
        ctx.beginPath();
        ctx.arc(sx, sy, ww * 0.2, base + Math.PI / 2 - 1.1, base + Math.PI / 2 + 1.1);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }
  // head
  const h = body[0];
  if (which(h)) {
    const nb = body[2], ang = Math.atan2(h.y - nb.y, h.x - nb.x), hw = width * 1.55;
    ctx.translate(h.x, h.y);
    ctx.rotate(ang);
    // whiskers trailing back
    ctx.strokeStyle = look.light;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = Math.max(0.8, hw * 0.05);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(hw * 0.7, side * hw * 0.18);
      ctx.bezierCurveTo(hw * 0.2, side * hw * (0.9 + 0.2 * Math.sin(t * 2)), -hw * 1.2, side * hw * (0.3 + 0.4 * Math.sin(t * 1.6 + side)), -hw * 2.6, side * hw * (0.8 + 0.3 * Math.sin(t * 1.3)));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // horns
    ctx.strokeStyle = look.fin;
    ctx.lineWidth = hw * 0.12;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(-hw * 0.1, side * hw * 0.2);
      ctx.quadraticCurveTo(-hw * 0.7, side * hw * 0.55, -hw * 1.15, side * hw * 0.35);
      ctx.stroke();
    }
    // mane
    ctx.fillStyle = look.fin;
    for (let m = 0; m < 5; m++) {
      const sx = -hw * (0.2 + m * 0.16);
      ctx.beginPath();
      ctx.moveTo(sx, -hw * 0.3);
      ctx.lineTo(sx - hw * 0.45, -hw * (0.55 + 0.1 * Math.sin(t * 3 + m)));
      ctx.lineTo(sx - hw * 0.1, -hw * 0.15);
      ctx.fill();
    }
    // skull and snout, with an open jaw
    const jaw = 0.12 + 0.1 * Math.sin(t * 1.7) ** 2 + energy * 0.12;
    ctx.fillStyle = look.dark;
    ctx.beginPath();
    ctx.moveTo(-hw * 0.3, hw * 0.1);
    ctx.quadraticCurveTo(hw * 0.4, hw * (0.2 + jaw), hw * 1.1, hw * (0.12 + jaw));
    ctx.lineTo(hw * 0.4, hw * 0.05);
    ctx.closePath();
    ctx.fill();
    const head = ctx.createLinearGradient(0, -hw * 0.4, 0, hw * 0.3);
    head.addColorStop(0, look.light);
    head.addColorStop(1, look.mid);
    ctx.fillStyle = head;
    ctx.beginPath();
    ctx.moveTo(-hw * 0.45, -hw * 0.05);
    ctx.quadraticCurveTo(-hw * 0.3, -hw * 0.42, hw * 0.15, -hw * 0.34);
    ctx.quadraticCurveTo(hw * 0.7, -hw * 0.28, hw * 1.2, -hw * 0.06);
    ctx.quadraticCurveTo(hw * 1.25, hw * 0.06, hw * 1.05, hw * 0.08);
    ctx.lineTo(hw * 0.3, hw * 0.06);
    ctx.quadraticCurveTo(-hw * 0.2, hw * 0.28, -hw * 0.45, -hw * 0.05);
    ctx.fill();
    // teeth
    ctx.fillStyle = "#ffffff";
    for (let k = 0; k < 4; k++) {
      const x = hw * (0.45 + k * 0.15);
      ctx.beginPath();
      ctx.moveTo(x, hw * 0.07);
      ctx.lineTo(x + hw * 0.04, hw * 0.16);
      ctx.lineTo(x + hw * 0.08, hw * 0.07);
      ctx.fill();
    }
    // brow ridge and eye
    ctx.strokeStyle = look.dark;
    ctx.lineWidth = hw * 0.06;
    ctx.beginPath();
    ctx.moveTo(hw * 0.05, -hw * 0.3);
    ctx.quadraticCurveTo(hw * 0.3, -hw * 0.38, hw * 0.5, -hw * 0.22);
    ctx.stroke();
    glow(ctx, hw * 0.3, -hw * 0.2, hw * 0.35, look.eye, 0.6 + energy * 0.3);
    ctx.fillStyle = look.eye;
    ctx.beginPath();
    ctx.ellipse(hw * 0.3, -hw * 0.2, hw * 0.08, hw * 0.05, 0, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

/** A straight, ornate sword pointing down (+y) from a guard at y=0; colors set the mood. */
export function sword(ctx: CanvasRenderingContext2D, L: number, edge: string, core: string, metal: string, a: number) {
  const B = L * 0.68, w0 = L * 0.07;
  ctx.save();
  ctx.globalAlpha = a;
  const steel = ctx.createLinearGradient(-w0 / 2, 0, w0 / 2, 0);
  steel.addColorStop(0, edge);
  steel.addColorStop(0.5, "#ffffff");
  steel.addColorStop(1, edge);
  ctx.fillStyle = steel;
  ctx.beginPath();
  ctx.moveTo(-w0 / 2, 0);
  ctx.lineTo(-w0 * 0.38, B * 0.86);
  ctx.lineTo(0, B);
  ctx.lineTo(w0 * 0.38, B * 0.86);
  ctx.lineTo(w0 / 2, 0);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = core;
  ctx.lineWidth = Math.max(0.6, L * 0.012);
  ctx.beginPath();
  ctx.moveTo(0, L * 0.04);
  ctx.lineTo(0, B * 0.8);
  ctx.stroke();
  // winged guard, grip and pommel
  ctx.fillStyle = metal;
  ctx.beginPath();
  ctx.moveTo(0, -L * 0.03);
  ctx.quadraticCurveTo(L * 0.1, -L * 0.06, L * 0.18, -L * 0.1);
  ctx.quadraticCurveTo(L * 0.12, L * 0.02, 0, L * 0.035);
  ctx.quadraticCurveTo(-L * 0.12, L * 0.02, -L * 0.18, -L * 0.1);
  ctx.quadraticCurveTo(-L * 0.1, -L * 0.06, 0, -L * 0.03);
  ctx.fill();
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, L * 0.022, 0, TAU);
  ctx.fill();
  ctx.fillStyle = "#1d2433";
  ctx.fillRect(-L * 0.018, -L * 0.2, L * 0.036, L * 0.17);
  ctx.fillStyle = metal;
  ctx.beginPath();
  ctx.moveTo(0, -L * 0.27);
  ctx.lineTo(L * 0.03, -L * 0.22);
  ctx.lineTo(0, -L * 0.19);
  ctx.lineTo(-L * 0.03, -L * 0.22);
  ctx.fill();
  ctx.restore();
}
