import { glow, makeScene, rand, rgba, sparkle, sword, TAU } from "./engine";

/**
 * Ten thousand swords: under a storm-blue vortex, a summoning circle holds a great sword over a cloaked figure who
 * floats above the clouds, ringed by a host of blades. Thinking turns the host and aims every blade at the centre;
 * an answer drops the great sword in a column of light, and it rises back into the circle.
 */
export const SwordsScene = makeScene(() => {
  const host = Array.from({ length: 46 }, (_, i) => ({ a: rand(i + 1) * TAU, r: 0.35 + rand(i + 2) * 0.75, h: rand(i + 3), s: 0.55 + rand(i + 4) * 0.6, p: rand(i + 5) * TAU }));
  const clouds = Array.from({ length: 14 }, (_, i) => ({ x: rand(i + 70), y: 0.82 + rand(i + 71) * 0.2, r: 0.08 + rand(i + 72) * 0.12, v: 0.004 + rand(i + 73) * 0.008 }));
  let orbit = 0, aim = 0;
  return (f) => {
    const { ctx, W, H, S, t, dt, energy, voice, since } = f;
    orbit += dt * (0.04 + energy * 0.35);
    aim += ((f.busy ? 1 : since < 1.6 ? 1 : 0) - aim) * Math.min(1, dt * 2.5);
    const cx = W * 0.5, top = H * 0.16;
    // the vortex sky
    const bg = ctx.createRadialGradient(cx, top, 0, cx, top, Math.max(W, H) * 0.95);
    bg.addColorStop(0, "#3d6aa8");
    bg.addColorStop(0.35, "#1d3766");
    bg.addColorStop(1, "#08111f");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (let i = 0; i < 26; i++) {
      const r = S * (0.12 + i * 0.035), a = t * 0.05 * (1 + energy) + i * 0.9;
      ctx.strokeStyle = `rgba(160,200,255,${0.05 + (i % 3) * 0.02})`;
      ctx.lineWidth = S * 0.012;
      ctx.beginPath();
      ctx.ellipse(cx, top, r * 1.6, r * 0.55, 0, a, a + 1.1 + (i % 4) * 0.3);
      ctx.stroke();
    }
    ctx.restore();

    // the summoning circle
    const cr = S * 0.26;
    ctx.save();
    ctx.translate(cx, top);
    ctx.scale(1, 0.3);
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = rgba("#8fe3ff", 0.75 + energy * 0.2);
    ctx.lineWidth = 2;
    for (const k of [1, 0.88, 0.55]) {
      ctx.beginPath();
      ctx.arc(0, 0, cr * k, 0, TAU);
      ctx.stroke();
    }
    ctx.rotate(t * 0.2 * (1 + energy * 2));
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * cr * 0.88, Math.sin(a) * cr * 0.88);
      ctx.lineTo(Math.cos(a + (TAU * 2) / 6) * cr * 0.88, Math.sin(a + (TAU * 2) / 6) * cr * 0.88);
      ctx.stroke();
    }
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * TAU;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * cr * 0.9, Math.sin(a) * cr * 0.9);
      ctx.lineTo(Math.cos(a) * cr * 0.98, Math.sin(a) * cr * 0.98);
      ctx.stroke();
    }
    ctx.restore();
    glow(ctx, cx, top, cr * 1.3, "#8fe3ff", 0.18 + energy * 0.15);

    // the figure and the point every blade aims at
    const fy = H * 0.64 + Math.sin(t * 0.9) * S * 0.008, fx = cx;
    // the host of blades, drawn far to near
    const blades = host
      .map((b) => {
        const a = b.a + orbit, depth = Math.sin(a);
        const x = cx + Math.cos(a) * W * 0.46 * b.r, y = H * (0.22 + b.h * 0.55) + depth * H * 0.05 + Math.sin(t * 1.2 + b.p) * S * 0.008;
        return { b, x, y, depth };
      })
      .sort((p, q) => p.depth - q.depth);
    for (const { b, x, y, depth } of blades) {
      const toward = Math.atan2(fx - x, fy - y), idle = 0.12 * Math.sin(b.p);
      const ang = -(idle + (toward - idle) * aim * 0.85);
      const L = S * 0.16 * b.s * (0.75 + (depth + 1) * 0.15);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang);
      glow(ctx, 0, L * 0.3, L * 0.45, "#8fe3ff", 0.08 + energy * 0.08);
      sword(ctx, L, "#9fc3ff", "#5fd2ff", "#b9d6ff", 0.45 + (depth + 1) * 0.25);
      ctx.restore();
    }

    // the great sword: hanging from the circle, falling on an answer
    const drop = since < 0.35 ? since / 0.35 : since < 1.4 ? 1 : since < 2.6 ? 1 - (since - 1.4) / 1.2 : 0;
    const GL = S * 0.42, gy = top + S * 0.02 + drop * (fy - top - GL * 0.75);
    if (drop > 0) {
      const beam = ctx.createLinearGradient(0, gy, 0, H);
      beam.addColorStop(0, "rgba(220,248,255,0.55)");
      beam.addColorStop(1, "rgba(220,248,255,0.05)");
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = beam;
      ctx.fillRect(cx - S * 0.03 * drop, gy, S * 0.06 * drop, H - gy);
      ctx.restore();
    }
    glow(ctx, cx, gy + GL * 0.35, GL * 0.6, "#8fe3ff", 0.25 + energy * 0.15);
    ctx.save();
    ctx.translate(cx, gy);
    sword(ctx, GL, "#a9d2ff", "#5fe0ff", "#d6e6ff", 0.98);
    ctx.restore();

    // clouds below
    for (const c of clouds) {
      c.x += c.v * dt * (1 + energy);
      if (c.x > 1.2) c.x = -0.2;
      const g = ctx.createRadialGradient(c.x * W, c.y * H, 0, c.x * W, c.y * H, c.r * W);
      g.addColorStop(0, "rgba(225,236,250,0.5)");
      g.addColorStop(1, "rgba(225,236,250,0)");
      ctx.fillStyle = g;
      ctx.fillRect(c.x * W - c.r * W, c.y * H - c.r * W, c.r * W * 2, c.r * W * 2);
    }

    // the figure: cloak streaming, hair loose
    const flap = Math.sin(t * 3) * 0.3 + voice * 0.6;
    ctx.save();
    ctx.translate(fx, fy);
    const u = S * 0.032;
    ctx.fillStyle = "#1a2030";
    ctx.beginPath();
    ctx.moveTo(-u * 0.25, -u * 0.6);
    ctx.quadraticCurveTo(-u * (1.6 + flap), -u * 0.5, -u * (2.2 + flap), u * (0.3 + flap * 0.3));
    ctx.quadraticCurveTo(-u * 1.1, u * 0.2, -u * 0.3, u * 0.7);
    ctx.lineTo(u * 0.3, u * 0.7);
    ctx.quadraticCurveTo(u * 1.1, u * 0.2, u * (2.0 + flap * 0.8), u * (0.1 + flap * 0.3));
    ctx.quadraticCurveTo(u * 1.4, -u * 0.5, u * 0.25, -u * 0.6);
    ctx.fill();
    ctx.fillStyle = "#e9f2ff";
    ctx.beginPath();
    ctx.moveTo(-u * 0.22, -u * 0.55);
    ctx.lineTo(u * 0.22, -u * 0.55);
    ctx.lineTo(u * 0.3, u * 0.75);
    ctx.lineTo(-u * 0.3, u * 0.75);
    ctx.fill();
    ctx.fillStyle = "#141821";
    ctx.beginPath();
    ctx.arc(0, -u * 0.78, u * 0.2, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#141821";
    ctx.lineWidth = u * 0.06;
    for (let k = 0; k < 4; k++) {
      ctx.beginPath();
      ctx.moveTo(-u * 0.05, -u * 0.85);
      ctx.quadraticCurveTo(-u * (0.6 + k * 0.15), -u * (0.9 - flap * 0.1), -u * (1 + k * 0.2), -u * (0.6 + k * 0.08));
      ctx.stroke();
    }
    ctx.restore();
    if (since < 0.8) glow(ctx, fx, fy, S * 0.5, "#e8fbff", (1 - since / 0.8) * 0.45);
    for (let i = 0; i < 8; i++) sparkle(ctx, W * rand(i + 90), H * (0.1 + rand(i + 91) * 0.7), S * 0.006 * (0.5 + 0.5 * Math.sin(t * 2 + i)), "#e8fbff", 0.8);
  };
});
