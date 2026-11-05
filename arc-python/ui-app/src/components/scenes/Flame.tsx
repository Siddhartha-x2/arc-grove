import { dragon, glow, makeScene, rand, rgba, sparkle, TAU, type BodyPt, type DragonLook } from "./engine";

/**
 * Silver dragon, golden flame: a silver dragon coils around a dark moon while golden flame climbs from the moon's
 * eclipse edge. Bokeh drifts in the dark. Thinking feeds the flame and quickens the dragon; an answer makes them
 * clash in a burst of sparks.
 */
const SILVER: DragonLook = { light: "#ffffff", mid: "#d7e1ef", dark: "#7f8fa8", fin: "#eef4ff", eye: "#8fe3ff", glowColor: "#cfe0ff" };

export const FlameScene = makeScene(() => {
  const bokeh = Array.from({ length: 40 }, (_, i) => ({ x: rand(i + 3), y: rand(i + 5), r: 2 + rand(i + 7) * 7, c: rand(i + 9), p: rand(i + 11) * TAU }));
  const sparks: { x: number; y: number; vx: number; vy: number; life: number }[] = [];
  let travel = 0, prevSince = Infinity;
  return (f) => {
    const { ctx, W, H, S, t, dt, energy, voice, since } = f;
    travel += dt * (0.35 + energy * 0.7 + voice * 0.6);
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.45, 0, W * 0.5, H * 0.45, Math.max(W, H) * 0.8);
    bg.addColorStop(0, "#2a1838");
    bg.addColorStop(0.6, "#120a1c");
    bg.addColorStop(1, "#07040b");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const b of bokeh) {
      b.y -= dt * 0.006;
      if (b.y < -0.05) b.y = 1.05;
      const a = 0.06 + 0.06 * Math.sin(t + b.p);
      glow(ctx, b.x * W, b.y * H, b.r * 2.2, b.c < 0.5 ? "#ff9fbf" : b.c < 0.8 ? "#ffffff" : "#ffd36a", a);
    }
    ctx.restore();

    const cx = W * 0.5, cy = H * 0.5, R = S * 0.17;
    // the dragon's path: a tilted loop around the moon
    const body: BodyPt[] = [];
    for (let i = 0; i < 70; i++) {
      const a = travel - i * 0.075;
      const rx = R * 2.1 * (1 + 0.08 * Math.sin(a * 3)), ry = R * 0.9;
      const x0 = Math.cos(a) * rx, y0 = Math.sin(a) * ry + Math.sin(a * 2 + t) * R * 0.15;
      const rot = -0.35;
      body.push({ x: cx + x0 * Math.cos(rot) - y0 * Math.sin(rot), y: cy + x0 * Math.sin(rot) + y0 * Math.cos(rot), z: Math.sin(a) });
    }
    dragon(ctx, body, S * 0.054, SILVER, t, (p) => p.z < 0, energy);

    // the dark moon with a golden eclipse edge
    glow(ctx, cx, cy, R * 2.2, "#ffd36a", 0.16 + energy * 0.12);
    ctx.fillStyle = "#05040a";
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,233,168,0.95)";
    ctx.lineWidth = S * 0.006;
    ctx.beginPath();
    ctx.arc(cx, cy, R, -1.9, 0.4);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,233,168,0.25)";
    ctx.lineWidth = S * 0.003;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.stroke();

    // golden flame from the moon's upper-right edge
    const fx = cx + Math.cos(-0.75) * R, fy = cy + Math.sin(-0.75) * R, power = 1 + energy * 0.8 + (since < 1 ? (1 - since) * 1.2 : 0);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let k = 0; k < 22; k++) {
      // tongues rooted along the moon's rim, leaning outward and up
      const ra = -0.75 + (k - 10.5) * 0.045, bx = cx + Math.cos(ra) * R, by = cy + Math.sin(ra) * R;
      const ph = t * (3 + rand(k) * 2) + k, h = S * (0.13 + rand(k + 1) * 0.2) * power * (0.8 + 0.2 * Math.sin(ph)) * (1 - Math.abs(k - 10.5) / 16);
      const ox = Math.cos(ra) * 0.45, oy = Math.sin(ra) * 0.45 - 0.9, ol = Math.hypot(ox, oy);
      const tx = bx + (ox / ol) * h + Math.sin(ph * 0.7) * S * 0.015, ty = by + (oy / ol) * h;
      const g = ctx.createLinearGradient(bx, by, tx, ty);
      g.addColorStop(0, "rgba(255,246,210,0.32)");
      g.addColorStop(0.35, "rgba(255,190,80,0.26)");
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
    glow(ctx, fx, fy, S * 0.1 * power, "#fff2c2", 0.3);

    dragon(ctx, body, S * 0.054, SILVER, t, (p) => p.z >= 0, energy);

    // the clash: sparks where the dragon's head meets the flame
    const fresh = since < prevSince; // a new answer just arrived
    prevSince = since;
    if (fresh && since < 0.2) {
      for (let i = 0; i < 60; i++) {
        const a = rand(t + i) * TAU, v = S * (0.2 + rand(t + i * 2) * 0.6);
        sparks.push({ x: fx, y: fy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0 });
      }
    }
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.life += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.96;
      s.vy = s.vy * 0.96 + S * 0.15 * dt;
      if (s.life > 1.2) {
        sparks.splice(i, 1);
        continue;
      }
      ctx.fillStyle = rgba(i % 3 ? "#ffd36a" : "#ffffff", 1 - s.life / 1.2);
      ctx.fillRect(s.x, s.y, 2, 2);
    }
    ctx.restore();
    if (since < 0.6) glow(ctx, fx, fy, S * 0.4, "#ffffff", (1 - since / 0.6) * 0.4);
    for (let i = 0; i < 5; i++) sparkle(ctx, W * rand(i + 40), H * rand(i + 50), S * 0.006 * (0.5 + 0.5 * Math.sin(t * 2 + i)), "#ffffff", 0.7);
  };
});
