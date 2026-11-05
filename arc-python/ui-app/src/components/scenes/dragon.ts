import { glow, rand, rgba, sparkle, TAU } from "./engine";

/**
 * ARC's dragon painter.
 *
 * The body is a textured, cylinder-shaded strip mapped along a spine: rows of overlapping scales on the back,
 * plated belly scales underneath, a rim of light along the back edge and travelling specular glints. A continuous
 * dorsal fin, four legs with talons, a tail frond and a detailed head (antler horns, flowing whiskers and mane, an
 * opening jaw with teeth, a glowing slit-pupil eye) complete it. Scenes pass a spine (index 0 is the head) and a
 * `which` filter so the part behind the moon or pearl can be painted before it and the rest after.
 */

export type Pt = { x: number; y: number };
export type BodyPt = Pt & { z: number };
export type DragonLook = {
  light: string;
  mid: string;
  dark: string;
  fin: string;
  eye: string;
  glowColor: string;
  belly?: string;
  rim?: string;
  mouth?: string;
};

const TEX_W = 256, TEX_H = 96;
const textures = new Map<string, HTMLCanvasElement>();

/** The body texture for a look: y=0 is the belly edge, y=TEX_H the back edge; it tiles along x (head to tail). */
function bodyTexture(look: DragonLook): HTMLCanvasElement {
  const key = JSON.stringify(look);
  const hit = textures.get(key);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = TEX_W;
  c.height = TEX_H;
  const x = c.getContext("2d")!;
  const belly = look.belly ?? look.light;
  // cylinder shading
  const base = x.createLinearGradient(0, 0, 0, TEX_H);
  base.addColorStop(0, look.dark);
  base.addColorStop(0.08, belly);
  base.addColorStop(0.3, belly);
  base.addColorStop(0.36, look.dark);
  base.addColorStop(0.5, look.mid);
  base.addColorStop(0.74, look.light);
  base.addColorStop(0.9, look.mid);
  base.addColorStop(1, look.dark);
  x.fillStyle = base;
  x.fillRect(0, 0, TEX_W, TEX_H);
  // belly plates
  for (let px = 0; px < TEX_W; px += 16) {
    x.strokeStyle = rgba("#000000", 0.28);
    x.lineWidth = 1.6;
    x.beginPath();
    x.moveTo(px, TEX_H * 0.04);
    x.quadraticCurveTo(px + 5, TEX_H * 0.18, px, TEX_H * 0.33);
    x.stroke();
    x.strokeStyle = rgba("#ffffff", 0.35);
    x.lineWidth = 1;
    x.beginPath();
    x.moveTo(px + 2, TEX_H * 0.06);
    x.quadraticCurveTo(px + 7, TEX_H * 0.18, px + 2, TEX_H * 0.31);
    x.stroke();
  }
  // overlapping scales over the back, rounded edge toward the tail (+x)
  const sw = 16, sh = 11;
  for (let row = 0; row < 7; row++) {
    const y = TEX_H * 0.38 + row * sh * 0.82;
    const shift = row % 2 ? sw / 2 : 0;
    for (let col = -1; col <= TEX_W / sw + 1; col++) {
      for (const wrap of [0, -TEX_W, TEX_W]) {
        const cx0 = col * sw + shift + wrap;
        if (cx0 < -sw || cx0 > TEX_W + sw) continue;
        const g = x.createRadialGradient(cx0 + sw * 0.35, y + sh * 0.35, 1, cx0 + sw * 0.5, y + sh * 0.5, sw * 0.75);
        g.addColorStop(0, rgba("#ffffff", 0.32));
        g.addColorStop(0.5, rgba("#ffffff", 0.06));
        g.addColorStop(1, rgba("#000000", 0.18));
        x.fillStyle = g;
        x.beginPath();
        x.moveTo(cx0, y);
        x.quadraticCurveTo(cx0 + sw * 1.05, y, cx0 + sw * 1.05, y + sh * 0.5);
        x.quadraticCurveTo(cx0 + sw * 1.05, y + sh, cx0, y + sh);
        x.closePath();
        x.fill();
        x.strokeStyle = rgba("#000000", 0.35);
        x.lineWidth = 1.2;
        x.beginPath();
        x.moveTo(cx0 + sw * 0.15, y + 0.5);
        x.quadraticCurveTo(cx0 + sw * 1.05, y, cx0 + sw * 1.05, y + sh * 0.5);
        x.quadraticCurveTo(cx0 + sw * 1.05, y + sh, cx0 + sw * 0.15, y + sh - 0.5);
        x.stroke();
        x.strokeStyle = rgba("#ffffff", 0.4);
        x.lineWidth = 0.8;
        x.beginPath();
        x.moveTo(cx0 + sw * 0.55, y + sh * 0.2);
        x.quadraticCurveTo(cx0 + sw * 0.85, y + sh * 0.3, cx0 + sw * 0.9, y + sh * 0.5);
        x.stroke();
      }
    }
  }
  // keep the round form over the scales
  const form = x.createLinearGradient(0, 0, 0, TEX_H);
  form.addColorStop(0, rgba("#000000", 0.55));
  form.addColorStop(0.18, rgba("#000000", 0));
  form.addColorStop(0.7, rgba("#ffffff", 0.12));
  form.addColorStop(0.85, rgba("#000000", 0));
  form.addColorStop(1, rgba("#000000", 0.5));
  x.fillStyle = form;
  x.fillRect(0, 0, TEX_W, TEX_H);
  textures.set(key, c);
  return c;
}

/** Body thickness along the spine (0 = head, 1 = tail tip). */
const thickness = (s: number) => (s < 0.06 ? 0.72 + s * 4.5 : s < 0.3 ? 1 : Math.max(0.06, 1 - ((s - 0.3) / 0.7) ** 1.25 * 0.95));

export function dragon(ctx: CanvasRenderingContext2D, body: BodyPt[], width: number, look: DragonLook, t: number, which: (p: BodyPt) => boolean, energy = 0) {
  const n = body.length;
  if (n < 4) return;
  const tex = bodyTexture(look);
  const w = (i: number) => width * thickness(i / (n - 1)) * (0.96 + 0.04 * Math.sin((i / n) * 30 - t * 4));
  const nrm = (i: number) => {
    const a = body[Math.max(0, i - 1)], b = body[Math.min(n - 1, i + 1)];
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    return { x: -dy / l, y: dx / l };
  };
  const edge = (i: number, off: number) => {
    const k = nrm(i), d = (w(i) / 2) * off;
    return { x: body[i].x + k.x * d, y: body[i].y + k.y * d };
  };
  const runs: number[][] = [];
  let run: number[] = [];
  for (let i = 0; i < n; i++) {
    if (which(body[i])) run.push(i);
    else if (run.length) (runs.push(run), (run = []));
  }
  if (run.length) runs.push(run);
  const rim = look.rim ?? look.light;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // aura
  for (let i = 0; i < n; i += 3) if (which(body[i])) glow(ctx, body[i].x, body[i].y, w(i) * 2.4, look.glowColor, 0.045 + energy * 0.06);

  for (const r of runs) {
    if (r.length < 2) continue;
    // dorsal fin: a translucent sawtooth membrane along the back
    const fin = ctx.createLinearGradient(body[r[0]].x, body[r[0]].y, body[r[r.length - 1]].x, body[r[r.length - 1]].y);
    fin.addColorStop(0, rgba(look.fin, 0.9));
    fin.addColorStop(1, rgba(look.fin, 0.35));
    ctx.fillStyle = fin;
    ctx.beginPath();
    let started = false;
    for (const i of r) {
      if (i < 3 || i > n - 4) continue;
      const base = edge(i, 0.8), k = nrm(i), tall = w(i) * (0.55 + 0.25 * Math.sin(i * 0.9 - t * 3)) * (i % 2 ? 0.55 : 1);
      const back = { x: (body[Math.min(n - 1, i + 1)].x - body[i].x) * 1.6, y: (body[Math.min(n - 1, i + 1)].y - body[i].y) * 1.6 };
      const tip = { x: base.x + k.x * tall + back.x, y: base.y + k.y * tall + back.y };
      if (!started) (ctx.moveTo(base.x, base.y), (started = true));
      ctx.lineTo(tip.x, tip.y);
      ctx.lineTo(edge(Math.min(n - 1, i + 1), 0.8).x, edge(Math.min(n - 1, i + 1), 0.8).y);
    }
    for (let j = r.length - 1; j >= 0; j--) {
      const i = r[j];
      if (i < 3 || i > n - 4) continue;
      const p = edge(i, 0.6);
      ctx.lineTo(p.x, p.y);
    }
    ctx.fill();

    // legs hang from the belly side
    for (const at of [0.2, 0.25, 0.56, 0.61]) {
      const i = Math.round(at * (n - 1));
      if (!r.includes(i)) continue;
      const k = nrm(i), ww = w(i), front = at < 0.4, sway = Math.sin(t * 2.2 + at * 20) * 0.35;
      const hip = edge(i, -0.4);
      const dir = { x: body[Math.min(n - 1, i + 2)].x - body[i].x, y: body[Math.min(n - 1, i + 2)].y - body[i].y };
      const dl = Math.hypot(dir.x, dir.y) || 1;
      const ax = dir.x / dl, ay = dir.y / dl;
      const knee = { x: hip.x - k.x * ww * 0.9 + ax * ww * (front ? -0.5 : 0.6) + ax * ww * sway, y: hip.y - k.y * ww * 0.9 + ay * ww * (front ? -0.5 : 0.6) + ay * ww * sway };
      const foot = { x: knee.x - k.x * ww * 0.55 + ax * ww * (front ? 0.5 : -0.3), y: knee.y - k.y * ww * 0.55 + ay * ww * (front ? 0.5 : -0.3) };
      ctx.strokeStyle = look.dark;
      ctx.lineWidth = ww * 0.62;
      ctx.beginPath();
      ctx.moveTo(hip.x, hip.y);
      ctx.lineTo(knee.x, knee.y);
      ctx.stroke();
      ctx.strokeStyle = look.mid;
      ctx.lineWidth = ww * 0.46;
      ctx.stroke();
      ctx.strokeStyle = look.dark;
      ctx.lineWidth = ww * 0.42;
      ctx.beginPath();
      ctx.moveTo(knee.x, knee.y);
      ctx.lineTo(foot.x, foot.y);
      ctx.stroke();
      ctx.strokeStyle = look.mid;
      ctx.lineWidth = ww * 0.3;
      ctx.stroke();
      // elbow spur and talons
      ctx.fillStyle = look.fin;
      ctx.beginPath();
      ctx.moveTo(knee.x, knee.y);
      ctx.lineTo(knee.x + ax * ww * 0.6 + k.x * ww * 0.1, knee.y + ay * ww * 0.6 + k.y * ww * 0.1);
      ctx.lineTo(knee.x - k.x * ww * 0.15, knee.y - k.y * ww * 0.15);
      ctx.fill();
      ctx.strokeStyle = look.light;
      ctx.lineWidth = Math.max(1.2, ww * 0.11);
      for (let c = -1; c <= 1; c++) {
        const tx = foot.x - k.x * ww * 0.35 + (ax * c) * ww * 0.28, ty = foot.y - k.y * ww * 0.35 + (ay * c) * ww * 0.28;
        ctx.beginPath();
        ctx.moveTo(foot.x, foot.y);
        ctx.quadraticCurveTo(tx - k.x * ww * 0.05, ty - k.y * ww * 0.05, tx + ax * ww * 0.12, ty + ay * ww * 0.12);
        ctx.stroke();
      }
    }

    // base silhouette (fills any hairline gaps between texture slices)
    ctx.fillStyle = look.mid;
    ctx.beginPath();
    r.forEach((i, j) => {
      const p = edge(i, 1);
      j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
    });
    for (let j = r.length - 1; j >= 0; j--) {
      const p = edge(r[j], -1);
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fill();

    // the textured body, slice by slice
    let u = 0;
    for (let j = 0; j < r.length - 1; j++) {
      const i = r[j], a = body[i], b = body[i + 1];
      if (r[j + 1] !== i + 1) continue;
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
      if (len < 0.01) continue;
      const ww = (w(i) + w(i + 1)) / 2;
      const per = TEX_H / ww; // texture pixels per screen pixel
      const sx = (((u + i * 0.0) * per) % TEX_W + TEX_W) % TEX_W, swp = Math.min(TEX_W - 1, len * per + 1.5);
      u += len;
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(Math.atan2(dy, dx));
      if (sx + swp <= TEX_W) ctx.drawImage(tex, sx, 0, swp, TEX_H, -0.6, -ww / 2, len + 1.2, ww);
      else {
        const first = TEX_W - sx, frac = first / swp;
        ctx.drawImage(tex, sx, 0, first, TEX_H, -0.6, -ww / 2, (len + 1.2) * frac, ww);
        ctx.drawImage(tex, 0, 0, swp - first, TEX_H, -0.6 + (len + 1.2) * frac - 0.3, -ww / 2, (len + 1.2) * (1 - frac) + 0.3, ww);
      }
      ctx.restore();
    }

    // crisp silhouette and a rim of light along the back
    ctx.strokeStyle = rgba("#000000", 0.45);
    ctx.lineWidth = Math.max(0.8, width * 0.035);
    for (const off of [1, -1]) {
      ctx.beginPath();
      r.forEach((i, j) => {
        const p = edge(i, off);
        j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
      });
      ctx.stroke();
    }
    ctx.strokeStyle = rgba(rim, 0.75);
    ctx.lineWidth = Math.max(1, width * 0.06);
    ctx.beginPath();
    r.forEach((i, j) => {
      const p = edge(i, 0.86);
      j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
    });
    ctx.stroke();

    // specular glints travelling down the scales
    for (let g = 0; g < 4; g++) {
      const i = Math.floor((t * 14 + g * (n / 4)) % (n - 6)) + 3;
      if (!r.includes(i)) continue;
      const p = edge(i, 0.5);
      sparkle(ctx, p.x, p.y, w(i) * 0.32, "#ffffff", 0.85);
      glow(ctx, p.x, p.y, w(i) * 0.6, "#ffffff", 0.25);
    }
  }

  // tail frond
  const tail = body[n - 1];
  if (which(tail)) {
    const pre = body[n - 3], ang = Math.atan2(tail.y - pre.y, tail.x - pre.x);
    ctx.save();
    ctx.translate(tail.x, tail.y);
    ctx.rotate(ang);
    for (let s = -2; s <= 2; s++) {
      ctx.strokeStyle = rgba(look.fin, 0.75 - Math.abs(s) * 0.12);
      ctx.lineWidth = Math.max(0.8, width * (0.1 - Math.abs(s) * 0.015));
      ctx.beginPath();
      ctx.moveTo(-width * 0.2, 0);
      ctx.quadraticCurveTo(width * 0.6, s * width * 0.25 + Math.sin(t * 3 + s) * width * 0.15, width * (1.3 - Math.abs(s) * 0.15), s * width * 0.45 + Math.sin(t * 2.4 + s) * width * 0.25);
      ctx.stroke();
    }
    ctx.restore();
  }

  // head
  const h = body[0];
  if (which(h)) head(ctx, h, body[3], width * 1.5, look, t, energy);
  ctx.restore();
}

/** A tapered strand from points, thick at the start. */
function strand(ctx: CanvasRenderingContext2D, pts: Pt[], w0: number, color: string, alpha: number) {
  ctx.strokeStyle = color;
  for (let i = 1; i < pts.length; i++) {
    ctx.globalAlpha = alpha * (1 - (i / pts.length) * 0.7);
    ctx.lineWidth = Math.max(0.5, w0 * (1 - i / pts.length));
    ctx.beginPath();
    ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
    ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function head(ctx: CanvasRenderingContext2D, h: Pt, neck: Pt, hw: number, look: DragonLook, t: number, energy: number) {
  const ang = Math.atan2(h.y - neck.y, h.x - neck.x);
  ctx.save();
  ctx.translate(h.x, h.y);
  ctx.rotate(ang);
  // local frame: +x toward the snout, +y toward the jaw (belly side), -y toward the mane (back)
  const wave = (k: number, f: number) => Math.sin(t * f + k);
  // mane: flowing strands behind the head
  for (let m = 0; m < 9; m++) {
    const pts: Pt[] = [];
    const y0 = -hw * (0.1 + m * 0.05), len = hw * (1.4 + (m % 3) * 0.4);
    for (let k = 0; k <= 12; k++) {
      const s = k / 12;
      pts.push({ x: -hw * 0.2 - s * len, y: y0 - s * hw * (0.5 + m * 0.06) + wave(s * 4 + m, 2.2) * hw * 0.18 * s });
    }
    strand(ctx, pts, hw * 0.12, look.fin, 0.85);
  }
  // horns: two branching antlers sweeping back
  for (const side of [0, 1]) {
    const yb = -hw * (0.32 + side * 0.06), lift = side ? 0.15 : 0;
    const main: Pt[] = [];
    for (let k = 0; k <= 10; k++) {
      const s = k / 10;
      main.push({ x: -hw * (0.05 + s * 1.25), y: yb - hw * (s * 0.55 + lift) + Math.sin(s * 3) * hw * 0.12 });
    }
    const hg = ctx.createLinearGradient(main[0].x, main[0].y, main[10].x, main[10].y);
    hg.addColorStop(0, look.light);
    hg.addColorStop(1, look.fin);
    strand(ctx, main, hw * 0.16, look.dark, side ? 0.7 : 1);
    ctx.save();
    ctx.strokeStyle = hg;
    strand(ctx, main, hw * 0.11, look.light, side ? 0.7 : 1);
    ctx.restore();
    const b = main[5], tip = { x: b.x - hw * 0.15, y: b.y - hw * 0.4 };
    strand(ctx, [b, { x: (b.x + tip.x) / 2 + hw * 0.05, y: (b.y + tip.y) / 2 }, tip], hw * 0.08, look.light, side ? 0.7 : 1);
  }
  // lower jaw, opening with energy
  const open = 0.1 + 0.08 * Math.sin(t * 1.5) ** 2 + energy * 0.18;
  ctx.save();
  ctx.rotate(open);
  const jg = ctx.createLinearGradient(0, 0, 0, hw * 0.35);
  jg.addColorStop(0, look.mid);
  jg.addColorStop(1, look.dark);
  ctx.fillStyle = look.mouth ?? "#5a1a22";
  ctx.beginPath();
  ctx.moveTo(-hw * 0.1, hw * 0.04);
  ctx.quadraticCurveTo(hw * 0.5, hw * 0.12, hw * 1.05, hw * 0.08);
  ctx.lineTo(hw * 1.05, hw * 0.12);
  ctx.quadraticCurveTo(hw * 0.4, hw * 0.3, -hw * 0.2, hw * 0.22);
  ctx.fill();
  ctx.fillStyle = jg;
  ctx.beginPath();
  ctx.moveTo(-hw * 0.25, hw * 0.16);
  ctx.quadraticCurveTo(hw * 0.4, hw * 0.24, hw * 1.0, hw * 0.12);
  ctx.quadraticCurveTo(hw * 1.08, hw * 0.16, hw * 0.98, hw * 0.22);
  ctx.quadraticCurveTo(hw * 0.4, hw * 0.4, -hw * 0.3, hw * 0.3);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  for (let k = 0; k < 5; k++) {
    const x = hw * (0.3 + k * 0.14);
    ctx.beginPath();
    ctx.moveTo(x, hw * 0.15);
    ctx.lineTo(x + hw * 0.035, hw * (k === 0 ? 0.02 : 0.07));
    ctx.lineTo(x + hw * 0.07, hw * 0.15);
    ctx.fill();
  }
  // beard
  for (let m = 0; m < 4; m++) {
    const pts: Pt[] = [];
    for (let k = 0; k <= 8; k++) {
      const s = k / 8;
      pts.push({ x: hw * (0.2 - m * 0.1) - s * hw * 0.5, y: hw * 0.3 + s * hw * (0.5 + m * 0.1) + wave(s * 5 + m, 2.6) * hw * 0.08 * s });
    }
    strand(ctx, pts, hw * 0.07, look.fin, 0.75);
  }
  ctx.restore();
  // skull and snout
  const sg = ctx.createLinearGradient(0, -hw * 0.45, 0, hw * 0.18);
  sg.addColorStop(0, look.light);
  sg.addColorStop(0.55, look.mid);
  sg.addColorStop(1, look.dark);
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.moveTo(-hw * 0.5, hw * 0.05);
  ctx.quadraticCurveTo(-hw * 0.55, -hw * 0.38, -hw * 0.05, -hw * 0.42);
  ctx.quadraticCurveTo(hw * 0.3, -hw * 0.45, hw * 0.55, -hw * 0.26);
  ctx.quadraticCurveTo(hw * 0.9, -hw * 0.2, hw * 1.18, -hw * 0.12);
  ctx.quadraticCurveTo(hw * 1.3, -hw * 0.04, hw * 1.16, hw * 0.08);
  ctx.quadraticCurveTo(hw * 0.6, hw * 0.12, hw * 0.1, hw * 0.12);
  ctx.quadraticCurveTo(-hw * 0.3, hw * 0.18, -hw * 0.5, hw * 0.05);
  ctx.fill();
  ctx.strokeStyle = rgba("#000000", 0.4);
  ctx.lineWidth = Math.max(0.8, hw * 0.025);
  ctx.stroke();
  // snout ridges, nostril, cheek plates
  ctx.strokeStyle = rgba(look.dark, 0.8);
  ctx.lineWidth = Math.max(0.8, hw * 0.03);
  for (let k = 0; k < 4; k++) {
    ctx.beginPath();
    ctx.moveTo(hw * (0.6 + k * 0.12), -hw * (0.22 - k * 0.025));
    ctx.quadraticCurveTo(hw * (0.65 + k * 0.12), -hw * (0.14 - k * 0.02), hw * (0.62 + k * 0.12), -hw * (0.06 - k * 0.015));
    ctx.stroke();
  }
  ctx.fillStyle = look.dark;
  ctx.beginPath();
  ctx.ellipse(hw * 1.12, -hw * 0.06, hw * 0.05, hw * 0.025, -0.4, 0, TAU);
  ctx.fill();
  if (energy > 0.3) glow(ctx, hw * 1.2, -hw * 0.05, hw * 0.35, "#ffffff", (energy - 0.3) * 0.25);
  ctx.fillStyle = rgba(look.light, 0.5);
  for (let k = 0; k < 3; k++) {
    ctx.beginPath();
    ctx.ellipse(-hw * (0.05 + k * 0.14), hw * 0.02, hw * 0.08, hw * 0.05, 0.3, 0, TAU);
    ctx.fill();
  }
  // brow and eye
  ctx.fillStyle = look.dark;
  ctx.beginPath();
  ctx.moveTo(hw * 0.05, -hw * 0.38);
  ctx.quadraticCurveTo(hw * 0.35, -hw * 0.46, hw * 0.55, -hw * 0.27);
  ctx.quadraticCurveTo(hw * 0.32, -hw * 0.33, hw * 0.05, -hw * 0.3);
  ctx.fill();
  glow(ctx, hw * 0.34, -hw * 0.24, hw * 0.45, look.eye, 0.55 + energy * 0.35);
  ctx.fillStyle = look.eye;
  ctx.beginPath();
  ctx.ellipse(hw * 0.34, -hw * 0.24, hw * 0.1, hw * 0.055, -0.15, 0, TAU);
  ctx.fill();
  ctx.fillStyle = "#0a0608";
  ctx.beginPath();
  ctx.ellipse(hw * 0.35, -hw * 0.24, hw * 0.018, hw * 0.05, -0.15, 0, TAU);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(hw * 0.31, -hw * 0.26, hw * 0.015, 0, TAU);
  ctx.fill();
  // whiskers: long tendrils flowing back
  for (const side of [-1, 1]) {
    const pts: Pt[] = [];
    for (let k = 0; k <= 22; k++) {
      const s = k / 22;
      pts.push({ x: hw * 1.05 - s * hw * 3.6, y: hw * (side < 0 ? -0.08 : 0.06) + side * s * hw * 0.6 + wave(s * 6 + side, 1.8) * hw * 0.3 * s });
    }
    strand(ctx, pts, hw * 0.06, look.light, 0.9);
  }
  ctx.restore();
}

/** A drifting mist trail shed from a dragon's body. */
export function makeTrail(max = 90) {
  const parts: { x: number; y: number; vx: number; vy: number; life: number; r: number }[] = [];
  let acc = 0;
  return {
    update(body: BodyPt[], width: number, dt: number, rate = 30) {
      acc += dt * rate;
      while (acc > 1 && parts.length < max) {
        acc -= 1;
        const i = Math.floor(body.length * (0.3 + rand(parts.length + acc * 7 + body[0].x) * 0.7));
        const p = body[Math.min(body.length - 1, i)];
        parts.push({ x: p.x, y: p.y, vx: (rand(i + p.y) - 0.5) * width, vy: -width * (0.2 + rand(i * 3 + p.x) * 0.4), life: 0, r: width * (0.4 + rand(i + 9) * 0.6) });
      }
      for (let k = parts.length - 1; k >= 0; k--) {
        const q = parts[k];
        q.life += dt;
        q.x += q.vx * dt;
        q.y += q.vy * dt;
        q.r += width * 0.6 * dt;
        if (q.life > 2.4) parts.splice(k, 1);
      }
    },
    draw(ctx: CanvasRenderingContext2D, color: string) {
      for (const q of parts) glow(ctx, q.x, q.y, q.r, color, 0.09 * (1 - q.life / 2.4));
    },
  };
}
