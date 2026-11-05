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

// ---- painted clouds -----------------------------------------------------------------------------------------

const noiseCache = new Map<string, HTMLCanvasElement>();
/**
 * A tileable cloud texture: white with fractal-noise alpha, made once and reused. `bias` thins it into wisps.
 * Drawn scaled up, drifting and layered, it reads as painted mist, nebula or cloud.
 */
export function cloudTexture(seed = 1, size = 256, bias = 0.45): HTMLCanvasElement {
  const key = `${seed}:${size}:${bias}`;
  const hit = noiseCache.get(key);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const x = c.getContext("2d")!;
  const img = x.createImageData(size, size);
  const octave = (cells: number, s: number) => {
    const g = Array.from({ length: cells * cells }, (_, i) => rand(i * 1.7 + s * 101.3));
    const at = (i: number, j: number) => g[((j % cells) + cells) % cells * cells + (((i % cells) + cells) % cells)];
    return (u: number, v: number) => {
      const fx = u * cells, fy = v * cells, i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const a = at(i, j) + (at(i + 1, j) - at(i, j)) * sx, b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sx;
      return a + (b - a) * sy;
    };
  };
  const os = [4, 8, 16, 32, 64].map((n, k) => ({ f: octave(n, seed * 7 + k), w: 0.5 ** k }));
  const total = os.reduce((a, o) => a + o.w, 0);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      let v = 0;
      for (const o of os) v += o.f(i / size, j / size) * o.w;
      v /= total;
      const a = Math.max(0, Math.min(1, (v - bias) / (1 - bias)));
      const k = (j * size + i) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = 255;
      img.data[k + 3] = Math.round(a ** 1.4 * 255);
    }
  x.putImageData(img, 0, 0);
  noiseCache.set(key, c);
  return c;
}

/** Draw a tinted, drifting, tiled cloud layer over the whole canvas. */
export function cloudLayer(f: Frame, tex: HTMLCanvasElement, opts: { scale: number; dx: number; dy: number; color: string; alpha: number; blend?: GlobalCompositeOperation; y0?: number; y1?: number }) {
  const { ctx, W, H } = f;
  const tile = tex.width * opts.scale;
  const ox = ((opts.dx % tile) + tile) % tile, oy = ((opts.dy % tile) + tile) % tile;
  const y0 = (opts.y0 ?? 0) * H, y1 = (opts.y1 ?? 1) * H;
  const tinted = tintTexture(tex, opts.color);
  // a band set by y0/y1 fades in softly over its top quarter instead of starting at a hard edge
  const soft = opts.y0 ? 10 : 1, ramp = (y1 - y0) * 0.35;
  for (let b = 0; b < soft; b++) {
    const top = soft > 1 ? y0 + (ramp * b) / soft : y0, bottom = soft > 1 && b < soft - 1 ? y0 + (ramp * (b + 1)) / soft : y1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, W, bottom - top);
    ctx.clip();
    ctx.globalAlpha = opts.alpha * (soft > 1 ? Math.min(1, (b + 1) / soft) : 1);
    ctx.globalCompositeOperation = opts.blend ?? "screen";
    for (let y = -oy; y < H; y += tile) for (let x = -ox; x < W; x += tile) ctx.drawImage(tinted, x, y, tile + 1, tile + 1);
    ctx.restore();
  }
}

const tints = new WeakMap<HTMLCanvasElement, Map<string, HTMLCanvasElement>>();
/** A coloured copy of a white texture (cached). */
export function tintTexture(tex: HTMLCanvasElement, color: string): HTMLCanvasElement {
  let m = tints.get(tex);
  if (!m) tints.set(tex, (m = new Map()));
  const hit = m.get(color);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = tex.width;
  c.height = tex.height;
  const x = c.getContext("2d")!;
  x.drawImage(tex, 0, 0);
  x.globalCompositeOperation = "source-in";
  x.fillStyle = color;
  x.fillRect(0, 0, c.width, c.height);
  m.set(color, c);
  return c;
}
