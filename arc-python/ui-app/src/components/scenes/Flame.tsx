import { dragon, makeTrail, type BodyPt, type DragonLook } from "./dragon";
import { cloudLayer, cloudTexture, glow, makeScene, rand, rgba, sparkle, TAU, tintTexture } from "./engine";

/**
 * Silver dragon, golden flame: a silver dragon coils around an eclipsed moon while golden fire climbs from its
 * corona, under a violet nebula. Thinking feeds the fire and quickens the dragon; your voice stirs it; an answer
 * makes dragon and flame clash in a burst of sparks.
 */
const SILVER: DragonLook = { light: "#ffffff", mid: "#c9d4e6", dark: "#56637c", belly: "#eef3fb", fin: "#e3ecff", eye: "#7fe6ff", glowColor: "#cfe0ff", rim: "#ffe2a0", mouth: "#3a1830" };

export const FlameScene = makeScene(() => {
  const nebA = cloudTexture(21, 256, 0.38), nebB = cloudTexture(27, 256, 0.5), fire = cloudTexture(33, 256, 0.52);
  const fires = ["#ff6a1f", "#ffc24a", "#fff1c2"].map((c) => tintTexture(fire, c));
  const bokeh = Array.from({ length: 34 }, (_, i) => ({ x: rand(i + 3), y: rand(i + 5), r: 2 + rand(i + 7) * 8, c: rand(i + 9), p: rand(i + 11) * TAU }));
  const sparks: { x: number; y: number; vx: number; vy: number; life: number }[] = [];
  const trail = makeTrail(100);
  let travel = 0, burn = 0, prevSince = Infinity;
  let fc: HTMLCanvasElement | null = null, fcx: CanvasRenderingContext2D | null = null;
  return (f) => {
    const { ctx, W, H, S, t, dt, energy, voice, since } = f;
    travel += dt * (0.3 + energy * 0.6 + voice * 0.5);
    burn += dt * (1 + energy * 1.5);
    const bg = ctx.createRadialGradient(W * 0.55, H * 0.42, 0, W * 0.55, H * 0.42, Math.max(W, H) * 0.85);
    bg.addColorStop(0, "#2c1a40");
    bg.addColorStop(0.55, "#120a1e");
    bg.addColorStop(1, "#05030a");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    cloudLayer(f, nebA, { scale: S / 150, dx: t * 4, dy: t * 1.5, color: "#7a3d9e", alpha: 0.35 });
    cloudLayer(f, nebB, { scale: S / 110, dx: -t * 7, dy: 0, color: "#d07ab8", alpha: 0.16 });
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const b of bokeh) {
      b.y -= dt * 0.006;
      if (b.y < -0.05) b.y = 1.05;
      glow(ctx, b.x * W, b.y * H, b.r * 2.4, b.c < 0.5 ? "#ff9fbf" : b.c < 0.8 ? "#ffffff" : "#ffd36a", 0.05 + 0.05 * Math.sin(t + b.p));
    }
    ctx.restore();

    const cx = W * 0.5, cy = H * 0.5, R = S * 0.16;
    const body: BodyPt[] = [];
    for (let i = 0; i < 90; i++) {
      const a = travel - i * 0.062;
      const rx = R * 2.25 * (1 + 0.07 * Math.sin(a * 3)), ry = R * 0.95;
      const x0 = Math.cos(a) * rx, y0 = Math.sin(a) * ry + Math.sin(a * 2 + t * 0.8) * R * 0.18;
      const rot = -0.32;
      body.push({ x: cx + x0 * Math.cos(rot) - y0 * Math.sin(rot), y: cy + x0 * Math.sin(rot) + y0 * Math.cos(rot), z: Math.sin(a) });
    }
    const width = S * 0.06;
    trail.update(body, width, dt, 24 + energy * 30);
    trail.draw(ctx, "#cfe0ff");
    dragon(ctx, body, width, SILVER, t, (p) => p.z < 0, energy);

    // the eclipsed moon: corona, dark disc, a burning golden edge
    const fireA = -0.75, power = 1 + energy * 0.9 + voice * 0.6 + (since < 1 ? (1 - since) * 1.3 : 0);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.translate(cx, cy);
    ctx.rotate(t * 0.03);
    ctx.lineWidth = R * 0.05;
    for (let k = 0; k < 40; k++) {
      const a = (k / 40) * TAU, len = R * (0.25 + rand(k) * 0.5) * (1 + 0.15 * Math.sin(t * 1.3 + k));
      const g = ctx.createLinearGradient(Math.cos(a) * R, Math.sin(a) * R, Math.cos(a) * (R + len), Math.sin(a) * (R + len));
      g.addColorStop(0, "rgba(255,214,140,0.22)");
      g.addColorStop(1, "rgba(255,214,140,0)");
      ctx.strokeStyle = g;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * R, Math.sin(a) * R);
      ctx.lineTo(Math.cos(a) * (R + len), Math.sin(a) * (R + len));
      ctx.stroke();
    }
    ctx.restore();
    glow(ctx, cx, cy, R * 2.3, "#ffcf7a", 0.2 + energy * 0.12);
    const disc = ctx.createRadialGradient(cx + R * 0.25, cy - R * 0.25, R * 0.2, cx, cy, R);
    disc.addColorStop(0, "#14101e");
    disc.addColorStop(1, "#030207");
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.fill();
    const edgeG = ctx.createLinearGradient(cx + Math.cos(fireA) * R, cy + Math.sin(fireA) * R, cx - Math.cos(fireA) * R, cy - Math.sin(fireA) * R);
    edgeG.addColorStop(0, "rgba(255,240,190,1)");
    edgeG.addColorStop(0.5, "rgba(255,190,90,0.35)");
    edgeG.addColorStop(1, "rgba(255,190,90,0.08)");
    ctx.strokeStyle = edgeG;
    ctx.lineWidth = S * 0.007;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.stroke();

    // golden fire: three layers of noise rising at different speeds inside a flame-shaped mask, plus tongues
    const fx = cx + Math.cos(fireA) * R, fy = cy + Math.sin(fireA) * R;
    const fw = Math.ceil(S * 0.8), fh = Math.ceil(S * 0.95), ox0 = fx - S * 0.4, oy0 = fy - S * 0.85;
    if (!fc || fc.width !== fw || fc.height !== fh) {
      fc = document.createElement("canvas");
      fc.width = fw;
      fc.height = fh;
      fcx = fc.getContext("2d");
    }
    if (fcx) {
      const lx = fx - ox0, ly = fy - oy0;
      fcx.globalCompositeOperation = "source-over";
      fcx.clearRect(0, 0, fw, fh);
      fcx.save();
      fcx.globalCompositeOperation = "lighter";
      const tile = fire.width * (S / 360);
      fires.forEach((tex, li) => {
        const rise = (burn * 80 * (1 + li * 0.7)) % tile; // the texture scrolls upward
        fcx!.globalAlpha = [0.7, 0.55, 0.4][li];
        for (let y = -rise; y < fh; y += tile)
          for (let x = -li * tile * 0.37; x < fw; x += tile) fcx!.drawImage(tex, x + Math.sin(burn * 0.7 + li) * tile * 0.05, y, tile + 1, tile + 1);
      });
      fcx.globalAlpha = 1;
      // shape it: a soft teardrop rising from the bright edge, leaning with the flame
      fcx.globalCompositeOperation = "destination-in";
      fcx.translate(lx + S * 0.02, ly - S * 0.17 * power);
      fcx.rotate(0.28);
      fcx.scale(1, 2.1 * Math.min(1.6, power));
      const r0 = S * 0.14;
      const shape = fcx.createRadialGradient(0, r0 * 0.25, 0, 0, 0, r0);
      shape.addColorStop(0, "rgba(0,0,0,1)");
      shape.addColorStop(0.55, "rgba(0,0,0,0.75)");
      shape.addColorStop(1, "rgba(0,0,0,0)");
      fcx.fillStyle = shape;
      fcx.fillRect(-r0 * 2, -r0 * 2, r0 * 4, r0 * 4);
      fcx.restore();
      fcx.globalCompositeOperation = "destination-in";
      fcx.fillStyle = "rgba(0,0,0,0)";
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.drawImage(fc, ox0, oy0);
      ctx.restore();
    }
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let k = 0; k < 22; k++) {
      const ra = fireA + (k - 10.5) * 0.045, bx = cx + Math.cos(ra) * R, by = cy + Math.sin(ra) * R;
      const ph = t * (3 + rand(k) * 2) + k, h = S * (0.12 + rand(k + 1) * 0.18) * power * (0.8 + 0.2 * Math.sin(ph)) * (1 - Math.abs(k - 10.5) / 16);
      const ox = Math.cos(ra) * 0.45, oy = Math.sin(ra) * 0.45 - 0.9, ol = Math.hypot(ox, oy);
      const tx = bx + (ox / ol) * h + Math.sin(ph * 0.7) * S * 0.015, ty = by + (oy / ol) * h;
      const g = ctx.createLinearGradient(bx, by, tx, ty);
      g.addColorStop(0, "rgba(255,246,210,0.26)");
      g.addColorStop(0.35, "rgba(255,190,80,0.2)");
      g.addColorStop(1, "rgba(255,120,40,0)");
      ctx.fillStyle = g;
      const nx = -oy / ol, ny = ox / ol, bw = S * 0.011;
      ctx.beginPath();
      ctx.moveTo(bx - nx * bw, by - ny * bw);
      ctx.quadraticCurveTo((bx + tx) / 2 - nx * bw * 1.4, (by + ty) / 2 - ny * bw * 1.4, tx, ty);
      ctx.quadraticCurveTo((bx + tx) / 2 + nx * bw * 1.4, (by + ty) / 2 + ny * bw * 1.4, bx + nx * bw, by + ny * bw);
      ctx.fill();
    }
    ctx.restore();
    glow(ctx, fx, fy, S * 0.12 * power, "#fff2c2", 0.32);

    dragon(ctx, body, width, SILVER, t, (p) => p.z >= 0, energy);

    // the clash
    const fresh = since < prevSince;
    prevSince = since;
    if (fresh && since < 0.2)
      for (let i = 0; i < 90; i++) {
        const a = rand(t + i) * TAU, v = S * (0.2 + rand(t + i * 2) * 0.8);
        sparks.push({ x: fx, y: fy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0 });
      }
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineWidth = 1.6;
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.life += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.95;
      s.vy = s.vy * 0.95 + S * 0.2 * dt;
      if (s.life > 1.3) {
        sparks.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = rgba(i % 3 ? "#ffd36a" : "#ffffff", 1 - s.life / 1.3);
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x - s.vx * 0.03, s.y - s.vy * 0.03);
      ctx.stroke();
    }
    ctx.restore();
    if (since < 0.7) glow(ctx, fx, fy, S * 0.5, "#ffffff", (1 - since / 0.7) * 0.45);
    for (let i = 0; i < 6; i++) sparkle(ctx, W * rand(i + 40), H * rand(i + 50), S * 0.006 * (0.5 + 0.5 * Math.sin(t * 2 + i)), "#ffffff", 0.7);
    const vig = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, "rgba(0,0,0,0.5)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  };
});
