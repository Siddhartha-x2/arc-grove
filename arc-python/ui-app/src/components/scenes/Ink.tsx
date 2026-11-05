import { useEffect, useRef } from "react";
import type { Phase } from "../../store";

/**
 * "Ink and steel": a lone swordsman on a cliff under a copper moon, painted in ink wash. Layered mountains, drifting
 * mist, an old pine and falling leaves, with ARC's seal in the corner. All drawn from code, no images.
 *
 * It reacts to ARC:
 * - Ready: calm wind, slow mist, leaves drifting.
 * - Listening: the wind rises with your voice, so the coat, sash and leaves move more.
 * - Thinking or working: brush strokes paint themselves across the sky and the mist flows faster.
 * - Answer arrives: the swordsman draws, and one bright brush slash cuts across the scene and scatters the leaves.
 * - Offline: the scene dims.
 */

type Colors = { accent: string; soft: string; deep: string };
const readColors = (): Colors => {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => s.getPropertyValue(n).trim() || d;
  return { accent: v("--accent", "#e6a774"), soft: v("--accent-soft", "#f2c9a0"), deep: v("--accent-deep", "#b4552e") };
};

const rand = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const ease = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;

type Pt = { x: number; y: number };
type Stroke = { pts: Pt[]; born: number; draw: number; life: number; width: number };
type Leaf = { x: number; y: number; vx: number; vy: number; rot: number; vr: number; size: number; tone: number; flutter: number };

export function InkScene({ phase, level }: { phase: Phase; level: number }) {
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
    const ridges: Pt[][] = [];
    const ridgeOf = (seed: number, base: number, amp: number, rough: number) => {
      const pts: Pt[] = [];
      for (let i = 0; i <= 120; i++) {
        const u = i / 120, x = u * W;
        const n = 0.55 * Math.sin(u * 5.1 + seed) + 0.3 * Math.sin(u * 11.3 + seed * 2.1) + 0.15 * Math.sin(u * 23.7 + seed * 3.7) + rough * (rand(i + seed * 99) - 0.5);
        const peak = Math.exp(-(((u - (0.55 + 0.25 * Math.sin(seed))) * 3.2) ** 2)); // one tall peak per layer
        pts.push({ x, y: H * (base - amp * (n * 0.5 + peak * 0.9)) });
      }
      return pts;
    };
    const size = () => {
      const r = canvas.getBoundingClientRect();
      dpr = Math.min(2, devicePixelRatio || 1);
      W = r.width;
      H = r.height;
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
      ridges.length = 0;
      ridges.push(ridgeOf(1.3, 0.62, 0.2, 0.03), ridgeOf(4.1, 0.72, 0.16, 0.04), ridgeOf(7.7, 0.83, 0.11, 0.05));
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(canvas);

    const leaves: Leaf[] = Array.from({ length: 26 }, (_, i) => ({
      x: rand(i) * 1.2, y: rand(i + 40), vx: 0, vy: 0, rot: rand(i + 80) * 6.28, vr: (rand(i + 120) - 0.5) * 2, size: 3 + rand(i + 160) * 4, tone: rand(i + 200), flutter: rand(i + 240) * 6.28,
    }));
    const strokes: Stroke[] = [];
    let slash = -10, lastStroke = -10, t = 0, last = performance.now(), raf = 0, wind = 0, busyPrev = false, dim = 0, nextSeed = 1;

    // A tapered brush stroke along a smooth path, drawn up to `p` (0..1) of its length.
    const brush = (pts: Pt[], width: number, p: number, color: string, alpha: number) => {
      if (pts.length < 2 || p <= 0) return;
      const path: Pt[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(pts.length - 1, i + 2)];
        for (let k = 0; k < 12; k++) {
          const s = k / 12, s2 = s * s, s3 = s2 * s; // Catmull-Rom
          path.push({
            x: 0.5 * (2 * b.x + (-a.x + c.x) * s + (2 * a.x - 5 * b.x + 4 * c.x - d.x) * s2 + (-a.x + 3 * b.x - 3 * c.x + d.x) * s3),
            y: 0.5 * (2 * b.y + (-a.y + c.y) * s + (2 * a.y - 5 * b.y + 4 * c.y - d.y) * s2 + (-a.y + 3 * b.y - 3 * c.y + d.y) * s3),
          });
        }
      }
      path.push(pts[pts.length - 1]);
      const n = Math.max(2, Math.floor(path.length * Math.min(1, p)));
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineCap = "round";
      for (let i = 1; i < n; i++) {
        const u = i / (path.length - 1);
        const taper = Math.sin(Math.PI * Math.min(1, u * 1.08)) ** 0.7; // thin start, full belly, flicked end
        ctx.globalAlpha = alpha * (0.75 + 0.25 * rand(i * 7.3));
        ctx.lineWidth = Math.max(0.4, width * taper * (0.85 + 0.3 * rand(i * 3.1)));
        ctx.beginPath();
        ctx.moveTo(path[i - 1].x, path[i - 1].y);
        ctx.lineTo(path[i].x, path[i].y);
        ctx.stroke();
      }
      ctx.restore();
    };

    const newSkyStroke = () => {
      const s = nextSeed++;
      const x0 = W * (0.08 + rand(s) * 0.5), y0 = H * (0.12 + rand(s + 1) * 0.25);
      const len = W * (0.18 + rand(s + 2) * 0.22);
      const pts: Pt[] = [];
      for (let i = 0; i < 5; i++) pts.push({ x: x0 + (len * i) / 4, y: y0 + Math.sin(i * 1.3 + s) * H * 0.035 + (i / 4) * H * (rand(s + 3) - 0.5) * 0.12 });
      strokes.push({ pts, born: t, draw: 1.6, life: 5, width: 3 + rand(s + 4) * 5 });
      if (strokes.length > 4) strokes.shift();
    };

    const leafShape = (l: Leaf, x: number, y: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(l.rot);
      ctx.scale(1, 0.55 + 0.45 * Math.abs(Math.sin(l.flutter)));
      ctx.fillStyle = l.tone < 0.45 ? colors.accent : l.tone < 0.8 ? colors.deep : colors.soft;
      ctx.beginPath();
      ctx.moveTo(-l.size, 0);
      ctx.quadraticCurveTo(0, -l.size * 0.7, l.size, 0);
      ctx.quadraticCurveTo(0, l.size * 0.7, -l.size, 0);
      ctx.fill();
      ctx.restore();
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      const { phase: ph, level: lv } = live.current;
      const busy = ph === "thinking" || ph === "working";
      if (busyPrev && !busy && ph !== "offline") slash = t; // the answer arrived
      busyPrev = busy;
      const targetWind = 1 + (ph === "listening" ? lv * 4 : 0) + (busy ? 0.8 : 0) + 0.4 * Math.sin(t * 0.37) * Math.sin(t * 0.11);
      wind += (targetWind - wind) * Math.min(1, dt * 2);
      dim += ((ph === "offline" ? 1 : 0) - dim) * Math.min(1, dt * 2);
      if (busy && t - lastStroke > 1.1) {
        newSkyStroke();
        lastStroke = t;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // sky
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, "#0c0c0e");
      sky.addColorStop(1, "#141316");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);

      // copper moon with a brushed ring: ARC's planet, painted
      const S = Math.min(W, H * 1.6);
      const mx = W * 0.72, my = H * 0.3, mr = S * 0.11;
      const halo = ctx.createRadialGradient(mx, my, mr * 0.6, mx, my, mr * 3);
      halo.addColorStop(0, "rgba(230,167,116,0.16)");
      halo.addColorStop(1, "rgba(230,167,116,0)");
      ctx.fillStyle = halo;
      ctx.fillRect(mx - mr * 3, my - mr * 3, mr * 6, mr * 6);
      const moon = ctx.createRadialGradient(mx - mr * 0.3, my - mr * 0.35, mr * 0.1, mx, my, mr);
      moon.addColorStop(0, colors.soft);
      moon.addColorStop(0.7, colors.accent);
      moon.addColorStop(1, colors.deep);
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = moon;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      const ring: Pt[] = [];
      for (let i = 0; i <= 8; i++) {
        const a = Math.PI * 0.92 + (i / 8) * Math.PI * 1.25;
        ring.push({ x: mx + Math.cos(a) * mr * 1.75, y: my + Math.sin(a) * mr * 0.48 + Math.cos(a) * mr * 0.35 });
      }
      brush(ring, mr * 0.07, 1, "#f6ecdf", 0.55);
      // mist bands across the moon
      for (let i = 0; i < 2; i++) {
        const y = my + mr * (0.05 + i * 0.4), span = mr * 3.2;
        const x = mx - span + (((t * (5 + i * 3) * wind + i * span) % (span * 2)) + span * 2) % (span * 2);
        const g = ctx.createRadialGradient(x, y, 0, x, y, mr * 1.4);
        g.addColorStop(0, "rgba(12,12,14,0.6)");
        g.addColorStop(1, "rgba(12,12,14,0)");
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1, 0.12);
        ctx.translate(-x, -y);
        ctx.fillStyle = g;
        ctx.fillRect(x - mr * 1.4, y - mr * 1.4, mr * 2.8, mr * 2.8);
        ctx.restore();
      }

      // calligraphy painted across the sky while ARC thinks
      for (let i = strokes.length - 1; i >= 0; i--) {
        const s = strokes[i], age = t - s.born;
        if (age > s.draw + s.life) {
          strokes.splice(i, 1);
          continue;
        }
        const fade = age < s.draw ? 1 : 1 - (age - s.draw) / s.life;
        brush(s.pts, s.width, ease(age / s.draw), "#8b857c", 0.32 * fade);
      }

      // mountains, far to near, each fading into mist at its foot
      const inks = [
        ["rgba(70,68,76,0.55)", 0.62],
        ["rgba(44,43,49,0.8)", 0.72],
        ["rgba(26,26,30,0.95)", 0.83],
      ] as const;
      ridges.forEach((pts, li) => {
        const [ink, base] = inks[li];
        const top = Math.min(...pts.map((p) => p.y));
        const g = ctx.createLinearGradient(0, top, 0, H * (base + 0.12));
        g.addColorStop(0, ink);
        g.addColorStop(1, "rgba(20,19,22,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, H);
        pts.forEach((p) => ctx.lineTo(p.x, p.y));
        ctx.lineTo(W, H);
        ctx.closePath();
        ctx.fill();
        // dry-brush highlight on the ridge line
        ctx.strokeStyle = `rgba(207,199,186,${0.05 + li * 0.025})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.stroke();
        // drifting mist in front of this layer
        for (let k = 0; k < 2; k++) {
          const y = H * (base + 0.02 + k * 0.04);
          const x = ((t * (8 + li * 5 + k * 3) * wind * (busy ? 1.8 : 1) + li * 300 + k * 650) % (W + 800)) - 400;
          const mist = ctx.createRadialGradient(x, y, 0, x, y, W * 0.32);
          mist.addColorStop(0, "rgba(169,162,151,0.07)");
          mist.addColorStop(1, "rgba(169,162,151,0)");
          ctx.save();
          ctx.translate(0, y);
          ctx.scale(1, 0.14);
          ctx.translate(0, -y);
          ctx.fillStyle = mist;
          ctx.fillRect(x - W * 0.32, y - W * 0.32, W * 0.64, W * 0.64);
          ctx.restore();
        }
      });

      // the cliff, rising from the lower left to a ledge
      const lx = W * 0.36, ly = H * 0.74;
      ctx.fillStyle = "#08080a";
      ctx.beginPath();
      ctx.moveTo(0, H);
      ctx.lineTo(0, H * 0.6);
      ctx.bezierCurveTo(W * 0.08, H * 0.58, W * 0.14, H * 0.66, W * 0.22, H * 0.68);
      ctx.bezierCurveTo(W * 0.28, H * 0.7, W * 0.32, H * 0.73, lx, ly);
      ctx.lineTo(lx + W * 0.03, ly + H * 0.02);
      ctx.bezierCurveTo(lx + W * 0.04, H * 0.86, lx + W * 0.02, H * 0.94, lx + W * 0.06, H);
      ctx.closePath();
      ctx.fill();
      brush([{ x: 0, y: H * 0.6 }, { x: W * 0.1, y: H * 0.6 }, { x: W * 0.22, y: H * 0.68 }, { x: lx, y: ly }], 2.2, 1, "#3a3a40", 0.7);

      // an old pine leaning out from the cliff
      // (rim-lit on the moon side so the ink reads against the dark)
      const u = Math.min(W, H * 1.6) / 1000, px = W * 0.17, py = H * 0.675, sway = Math.sin(t * 0.9) * 0.006 * wind;
      const trunk: Pt[] = [{ x: px, y: py }, { x: px - 20 * u, y: py - 70 * u }, { x: px + 10 * u, y: py - 140 * u }, { x: px + 55 * u, y: py - 190 * u }];
      brush(trunk, 14 * u, 1, "#050506", 1);
      brush(trunk.map((p) => ({ x: p.x + 4 * u, y: p.y })), 2.2 * u, 1, colors.accent, 0.35);
      const pads: [number, number, number, number][] = [
        // [point on trunk, reach (+ toward the moon), width, height]
        [1, -70, 120, 26],
        [2, 85, 140, 28],
        [3, 60, 170, 32],
        [2.6, -40, 100, 22],
      ];
      for (const [k, reach, pw, ph] of pads) {
        const i = Math.min(trunk.length - 2, Math.floor(k)), f = k - Math.floor(k);
        const b = { x: trunk[i].x + (trunk[i + 1].x - trunk[i].x) * f, y: trunk[i].y + (trunk[i + 1].y - trunk[i].y) * f };
        const tip = { x: b.x + reach * u + sway * W, y: b.y - 14 * u };
        brush([b, { x: (b.x + tip.x) / 2, y: b.y - 4 * u }, tip], 5 * u, 1, "#050506", 1);
        for (let n = 0; n < 4; n++) {
          const ex = tip.x + (n - 1.5) * pw * 0.22 * u, ey = tip.y - Math.abs(n - 1.5) * ph * 0.1 * u, rx = pw * 0.3 * u, ry = ph * 0.5 * u;
          ctx.fillStyle = "#070708";
          ctx.beginPath();
          ctx.ellipse(ex, ey, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = colors.accent;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 1.2 * u + 0.5;
          ctx.beginPath();
          ctx.ellipse(ex, ey, rx, ry, 0, -Math.PI * 0.55, Math.PI * 0.05);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }

      // the swordsman, back to us, facing the moon
      const hF = H * 0.21, fx = lx - W * 0.035, fy = ly - 1;
      const since = t - slash, drawn = since >= 0 && since < 1.1;
      const gust = Math.sin(t * 2.2) * 0.5 + Math.sin(t * 3.7) * 0.3;
      const flow = (0.05 + 0.035 * wind) * (1 + 0.25 * gust);
      ctx.save();
      ctx.translate(fx, fy);
      ctx.scale(hF, hF);
      ctx.fillStyle = "#040405";
      // coat, its hem streaming with the wind
      ctx.beginPath();
      ctx.moveTo(-0.09, -0.76);
      ctx.quadraticCurveTo(-0.15, -0.4, -0.13, -0.02);
      ctx.lineTo(0.02, 0);
      ctx.quadraticCurveTo(0.12 + flow, -0.02, 0.17 + flow * 1.6, -0.08 + gust * 0.02);
      ctx.quadraticCurveTo(0.12, -0.4, 0.09, -0.76);
      ctx.closePath();
      ctx.fill();
      // moonlight along the right edge of the coat and the hat brim
      ctx.strokeStyle = colors.accent;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 0.014;
      ctx.beginPath();
      ctx.moveTo(0.09, -0.76);
      ctx.quadraticCurveTo(0.12, -0.4, 0.17 + flow * 1.6, -0.08 + gust * 0.02);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0.02, -0.95);
      ctx.quadraticCurveTo(0.14, -0.9, 0.24, -0.84);
      ctx.stroke();
      ctx.globalAlpha = 1;
      // feet
      ctx.fillRect(-0.08, -0.03, 0.06, 0.03);
      ctx.fillRect(0.01, -0.03, 0.06, 0.03);
      // head and the wide straw hat
      ctx.beginPath();
      ctx.arc(0, -0.81, 0.055, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-0.24, -0.84);
      ctx.quadraticCurveTo(0, -1.02, 0.24, -0.84);
      ctx.quadraticCurveTo(0, -0.88, -0.24, -0.84);
      ctx.fill();
      // katana at the hip: scabbard trailing behind, copper-wrapped hilt forward
      ctx.lineCap = "round";
      ctx.strokeStyle = "#040405";
      ctx.lineWidth = 0.035;
      ctx.beginPath();
      ctx.moveTo(0.06, -0.47);
      ctx.lineTo(-0.36, -0.3);
      ctx.stroke();
      ctx.strokeStyle = "rgba(139,133,124,0.6)";
      ctx.lineWidth = 0.008;
      ctx.beginPath();
      ctx.moveTo(0.02, -0.465);
      ctx.lineTo(-0.34, -0.315);
      ctx.stroke();
      if (drawn) {
        // the draw: a bright blade held out toward the moon
        const k = ease(since / 0.18) * (1 - Math.max(0, (since - 0.8) / 0.3));
        ctx.strokeStyle = `rgba(255,246,235,${k})`;
        ctx.lineWidth = 0.022;
        ctx.beginPath();
        ctx.moveTo(0.1, -0.55);
        ctx.lineTo(0.1 + 0.55 * k, -0.55 - 0.32 * k);
        ctx.stroke();
      }
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 0.03;
      ctx.beginPath();
      ctx.moveTo(0.06, -0.47);
      ctx.lineTo(0.17, -0.52);
      ctx.stroke();
      ctx.restore();
      // the copper sash, fluttering
      const sx = fx + hF * 0.07, sy = fy - hF * 0.52;
      const sash: Pt[] = [{ x: sx, y: sy }];
      for (let i = 1; i <= 4; i++) sash.push({ x: sx + hF * (0.09 * i + flow * i * 0.5), y: sy + hF * (0.03 * i + Math.sin(t * 5 + i * 0.9) * 0.025 * i * (0.6 + wind * 0.3)) });
      brush(sash, hF * 0.035, 1, colors.accent, 0.95);

      // falling leaves, carried by the wind (scattered by the slash)
      const burst = since >= 0 && since < 0.6 ? (1 - since / 0.6) * 260 : 0;
      for (const l of leaves) {
        l.flutter += dt * (2 + wind);
        l.vx = 16 * wind + Math.sin(l.flutter) * 12 + burst * (0.6 + l.tone);
        l.vy = 14 + Math.cos(l.flutter * 0.7) * 8 - burst * 0.3 * (l.tone - 0.4);
        l.rot += l.vr * dt * (1 + wind * 0.3);
        l.x += (l.vx * dt) / W;
        l.y += (l.vy * dt) / H;
        if (l.x > 1.05 || l.y > 1.05) {
          l.x = -0.05 + rand(t * 10 + l.size) * 0.4;
          l.y = -0.05 - rand(t * 7 + l.size) * 0.1;
        }
        leafShape(l, l.x * W, l.y * H);
      }

      // the slash: one decisive copper brush stroke across the scene
      if (since >= 0 && since < 1.4) {
        const p = ease(since / 0.22), fade = since < 0.5 ? 1 : 1 - (since - 0.5) / 0.9;
        const arc: Pt[] = [{ x: W * 0.12, y: H * 0.18 }, { x: W * 0.4, y: H * 0.3 }, { x: W * 0.68, y: H * 0.5 }, { x: W * 0.94, y: H * 0.62 }];
        ctx.save();
        ctx.shadowColor = colors.accent;
        ctx.shadowBlur = 18;
        brush(arc, 9, p, colors.accent, 0.85 * fade);
        ctx.restore();
        brush(arc, 2.5, p, "#fff6eb", 0.9 * fade);
      }

      // the artist's seal: ARC, in a red stamp, top left
      const seal = Math.max(34, Math.min(W, H) * 0.075), sxl = W * 0.035, syl = H * 0.07;
      ctx.save();
      ctx.globalAlpha = 0.88;
      ctx.fillStyle = "#a8382a";
      ctx.beginPath();
      ctx.roundRect(sxl, syl, seal, seal, seal * 0.12);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "rgba(244,239,231,0.85)";
      ctx.lineWidth = 1;
      ctx.strokeRect(sxl + seal * 0.1, syl + seal * 0.1, seal * 0.8, seal * 0.8);
      ctx.fillStyle = "#f4efe7";
      ctx.font = `${Math.round(seal * 0.36)}px "Instrument Serif", Georgia, serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("ARC", sxl + seal / 2, syl + seal / 2 + 1);
      ctx.restore();

      // paper grain and vignette
      const vig = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.3, W / 2, H * 0.45, Math.max(W, H) * 0.75);
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(1, "rgba(0,0,0,0.5)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, W, H);
      if (dim > 0.01) {
        ctx.fillStyle = `rgba(10,10,12,${dim * 0.55})`;
        ctx.fillRect(0, 0, W, H);
      }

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
