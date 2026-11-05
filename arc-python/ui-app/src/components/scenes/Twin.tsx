import { dragon, makeTrail, type BodyPt, type DragonLook } from "./dragon";
import { cloudLayer, cloudTexture, glow, makeScene, makeStars, drawStars, rand, rgba, sparkle, TAU } from "./engine";

/**
 * Twin dragons: a silver dragon and a golden dragon chase a flaming pearl through the night, circling it as one
 * figure, over drifting auspicious clouds. Thinking speeds the chase and brightens the pearl; your voice makes the
 * pearl pulse; an answer brings both dragons to the pearl in a burst of light.
 */
const SILVER: DragonLook = { light: "#ffffff", mid: "#c9d4e6", dark: "#56637c", belly: "#eef3fb", fin: "#e3ecff", eye: "#7fe6ff", glowColor: "#cfe0ff", rim: "#dff3ff", mouth: "#2a1a3a" };
const GOLD: DragonLook = { light: "#fff0b0", mid: "#e9b545", dark: "#8a5418", belly: "#ffe7a3", fin: "#ffcf5a", eye: "#ff5a2a", glowColor: "#ffd36a", rim: "#fff6d8", mouth: "#4a1410" };

export const TwinScene = makeScene(() => {
  const stars = makeStars(90, 61);
  const nebA = cloudTexture(41, 256, 0.4), nebB = cloudTexture(47, 256, 0.52), low = cloudTexture(53, 256, 0.35);
  const trailS = makeTrail(80), trailG = makeTrail(80);
  let chase = 0;
  return (f) => {
    const { ctx, W, H, S, t, dt, energy, voice, since } = f;
    chase += dt * (0.32 + energy * 0.6);
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#0b0d24");
    bg.addColorStop(0.6, "#14112e");
    bg.addColorStop(1, "#1d1330");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    cloudLayer(f, nebA, { scale: S / 140, dx: t * 5, dy: t * 1.2, color: "#3a4fb0", alpha: 0.32 });
    cloudLayer(f, nebB, { scale: S / 100, dx: -t * 8, dy: 0, color: "#8a5ad0", alpha: 0.14 });
    drawStars(f, stars, "#e9ecff", 0.15);
    glow(ctx, W * 0.5, H * 0.48, S * 0.6, "#3b3a8a", 0.18);
    cloudLayer(f, low, { scale: S / 120, dx: t * 14, dy: 0, color: "#c8c0ff", alpha: 0.12, y0: 0.72 });

    // auspicious clouds drifting along the bottom and corners
    const cloud = (x: number, y: number, s: number, a: number) => {
      // filled puffs with only their outer edge outlined in gold, and a spiral curl in each
      const puffs = [
        [0, 0, 1],
        [0.95, 0.1, 0.72],
        [-0.9, 0.12, 0.68],
        [0.45, -0.5, 0.62],
        [-0.4, -0.42, 0.55],
      ];
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = rgba("#f2c45a", a);
      for (const [px, py, pr] of puffs) {
        ctx.beginPath();
        ctx.arc(px * s, py * s, pr * s + 1.6, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = "#1a1636";
      for (const [px, py, pr] of puffs) {
        ctx.beginPath();
        ctx.arc(px * s, py * s, pr * s, 0, TAU);
        ctx.fill();
      }
      ctx.fillRect(-s * 1.7, s * 0.25, s * 3.4, s * 0.9);
      ctx.strokeStyle = rgba("#f2c45a", a * 0.9);
      ctx.lineWidth = 1.3;
      for (const [px, py, pr] of puffs) {
        ctx.beginPath();
        for (let k = 0; k <= 26; k++) {
          const u = k / 26, ang = Math.PI * 1.1 + u * Math.PI * 2.2, rr = pr * s * 0.55 * (1 - u * 0.75);
          const qx = px * s + Math.cos(ang) * rr, qy = py * s + Math.sin(ang) * rr;
          k ? ctx.lineTo(qx, qy) : ctx.moveTo(qx, qy);
        }
        ctx.stroke();
      }
      ctx.restore();
    };
    const drift = (t * 6) % (W + 400);
    cloud(((drift + W * 0.1) % (W + 400)) - 200, H * 0.9, S * 0.045, 0.55);
    cloud(((drift + W * 0.55) % (W + 400)) - 200, H * 0.95, S * 0.06, 0.5);
    cloud(((drift + W * 0.85) % (W + 400)) - 200, H * 0.86, S * 0.035, 0.45);

    const cx = W * 0.5, cy = H * 0.46, R = S * 0.2;
    const come = since < 1.6 ? Math.sin(Math.min(1, since / 1.6) * Math.PI) : 0; // both dragons close in on an answer
    const path = (phase: number): BodyPt[] => {
      const out: BodyPt[] = [];
      for (let i = 0; i < 84; i++) {
        const a = chase + phase - i * 0.055;
        const r = R * (1.55 - come * 0.6) * (1 + 0.12 * Math.sin(a * 2 + phase));
        out.push({ x: cx + Math.cos(a) * r * 1.35, y: cy + Math.sin(a) * r * 0.62 + Math.sin(a * 3 + t) * R * 0.08, z: Math.sin(a) });
      }
      return out;
    };
    const silver = path(0), gold = path(Math.PI);
    const w = S * 0.052;
    trailS.update(silver, w, dt, 18 + energy * 24);
    trailG.update(gold, w, dt, 18 + energy * 24);
    trailS.draw(ctx, "#cfe0ff");
    trailG.draw(ctx, "#ffd36a");
    dragon(ctx, silver, w, SILVER, t, (p) => p.z < 0, energy);
    dragon(ctx, gold, w, GOLD, t + 1.3, (p) => p.z < 0, energy);

    // the flaming pearl
    const pulse = 1 + voice * 0.5 + Math.sin(t * 2.4) * 0.04 + come * 0.3;
    glow(ctx, cx, cy, R * 1.6 * pulse, "#bfe3ff", 0.25 + energy * 0.2);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    // flames licking upward around the pearl
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * TAU, ph = t * (4 + rand(k) * 3) + k;
      const bx = cx + Math.cos(a) * R * 0.28 * pulse, by = cy + Math.sin(a) * R * 0.28 * pulse;
      const h = R * (0.22 + 0.18 * rand(k + 2) + 0.08 * Math.sin(ph)) * pulse * (0.6 + 0.4 * (1 - Math.sin(a)));
      const tipx = bx + Math.cos(a) * h * 0.35 + Math.sin(ph * 0.7) * R * 0.04, tipy = by - h + Math.sin(a) * h * 0.2;
      const g = ctx.createLinearGradient(bx, by, tipx, tipy);
      g.addColorStop(0, "rgba(255,240,200,0.55)");
      g.addColorStop(0.5, k % 2 ? "rgba(255,190,80,0.4)" : "rgba(255,140,60,0.35)");
      g.addColorStop(1, "rgba(255,110,40,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(bx - R * 0.05, by);
      ctx.quadraticCurveTo(bx - R * 0.06, (by + tipy) / 2, tipx, tipy);
      ctx.quadraticCurveTo(bx + R * 0.06, (by + tipy) / 2, bx + R * 0.05, by);
      ctx.fill();
    }
    ctx.restore();
    const pearl = ctx.createRadialGradient(cx - R * 0.08, cy - R * 0.1, R * 0.02, cx, cy, R * 0.3 * pulse);
    pearl.addColorStop(0, "#ffffff");
    pearl.addColorStop(0.6, "#d8ecff");
    pearl.addColorStop(1, "#7fa8e8");
    ctx.fillStyle = pearl;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.3 * pulse, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.3 * pulse, 0, Math.PI);
    ctx.stroke();

    dragon(ctx, silver, w, SILVER, t, (p) => p.z >= 0, energy);
    dragon(ctx, gold, w, GOLD, t + 1.3, (p) => p.z >= 0, energy);

    if (since < 1) {
      const k = since;
      glow(ctx, cx, cy, S * (0.2 + k * 0.6), "#ffffff", (1 - k) * 0.5);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = `rgba(255,236,180,${1 - k})`;
      ctx.lineWidth = 2;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU + rand(i) * 0.3, r1 = R * (0.4 + k * 1.5), r2 = R * (0.6 + k * 2.6);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
        ctx.stroke();
      }
      ctx.restore();
    }
    for (let i = 0; i < 7; i++) sparkle(ctx, cx + Math.cos(i * 0.9 + t * 0.3) * R * (1.2 + (i % 3) * 0.5), cy + Math.sin(i * 1.4 + t * 0.2) * R * 0.9, S * 0.007 * (0.5 + 0.5 * Math.sin(t * 2.5 + i)), i % 2 ? "#ffe9a8" : "#ffffff", 0.8);
  };
});
