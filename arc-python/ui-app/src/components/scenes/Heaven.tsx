import { glow, makeScene, rand, rgba, sparkle, TAU } from "./engine";

/**
 * Heaven-splitting sword: a painted storm of blue cloud with ember streaks, parted down the middle by a column of
 * light that holds a sword. A small figure rises in the light with long teal ribbons. The clouds are painted by
 * brush particles flowing outward from the split, leaving trails like oil paint. Thinking makes the storm flow
 * faster; your voice lifts the ribbons; an answer floods the split with light.
 */
export const HeavenScene = makeScene(() => {
  let paint: HTMLCanvasElement | null = null, pctx: CanvasRenderingContext2D | null = null, pw = 0, ph = 0, clock = 0;
  const brushes = Array.from({ length: 700 }, (_, i) => ({ x: rand(i + 1), y: rand(i + 2), c: rand(i + 3), w: 1.5 + rand(i + 4) * 6, life: rand(i + 5) * 6 }));
  const tone = (c: number) => (c < 0.22 ? "#e4f1ff" : c < 0.45 ? "#8fbde8" : c < 0.66 ? "#4f86c6" : c < 0.84 ? "#28508f" : c < 0.93 ? "#16305e" : c < 0.975 ? "#e8834a" : "#c93a4a");
  const reset = (b: (typeof brushes)[number], i: number) => {
    // new strokes start near the split and are carried outward
    const side = rand(i + clock) < 0.5 ? -1 : 1;
    b.x = 0.5 + side * (0.005 + rand(i * 3 + clock) ** 2 * 0.3);
    b.y = rand(i * 7 + clock * 1.3);
    b.life = 3 + rand(i + clock * 2) * 6;
  };
  // A flow that pours out of the split and curls into billows, stronger near the centre.
  const flow = (x: number, y: number, tt: number) => {
    const dx = x - 0.5, dy = y - 0.56, side = Math.sign(dx) || 1;
    const out = Math.atan2(dy * 0.8, dx);
    const curl = Math.sin(x * 6.3 + tt * 0.15) * Math.cos(y * 5.1 - tt * 0.12) * 1.6 + Math.sin((x + y) * 11 + tt * 0.2) * 0.5;
    const ang = out + curl * (0.35 + Math.min(1, Math.abs(dx) * 3) * 0.65) * side;
    const sp = 0.03 + 0.07 * Math.exp(-Math.abs(dx) * 4);
    return { vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 0.006 };
  };
  const advance = (dt: number, speed: number, scale: number) => {
    if (!pctx) return;
    clock += dt;
    pctx.globalAlpha = 0.012;
    pctx.fillStyle = "#0f2246";
    pctx.fillRect(0, 0, pw, ph);
    pctx.globalAlpha = 1;
    pctx.lineCap = "round";
    brushes.forEach((b, i) => {
      const v = flow(b.x, b.y, clock);
      const x0 = b.x * pw, y0 = b.y * ph;
      b.x += v.vx * speed * dt;
      b.y += v.vy * speed * dt;
      b.life -= dt;
      const fade = Math.min(1, b.life, 1);
      pctx!.strokeStyle = rgba(tone(b.c), 0.22 * Math.max(0, fade));
      pctx!.lineWidth = b.w * scale;
      pctx!.beginPath();
      pctx!.moveTo(x0, y0);
      pctx!.lineTo(b.x * pw, b.y * ph);
      pctx!.stroke();
      if (b.life < 0 || b.x < -0.05 || b.x > 1.05 || b.y < -0.05 || b.y > 1.05) reset(b, i);
    });
  };
  return (f) => {
    const { ctx, W, H, S, t, dt, energy, voice, since } = f;
    if (!paint || pw !== Math.round(W) || ph !== Math.round(H)) {
      paint = document.createElement("canvas");
      pw = Math.round(W);
      ph = Math.round(H);
      paint.width = pw;
      paint.height = ph;
      pctx = paint.getContext("2d");
      if (pctx) {
        const g = pctx.createLinearGradient(0, 0, 0, ph);
        g.addColorStop(0, "#1a3566");
        g.addColorStop(1, "#0d1b3a");
        pctx.fillStyle = g;
        pctx.fillRect(0, 0, pw, ph);
        for (let k = 0; k < 360; k++) advance(1 / 30, 1, S / 900); // paint the sky before it is first seen
      }
    }
    if (!pctx) return;
    // the storm keeps painting itself, faster while ARC thinks
    advance(dt, 1 + energy * 1.8, S / 900);
    ctx.drawImage(paint, 0, 0, W, H);

    // the split: a column of light with a sword held in it
    const cx = W * 0.5, flood = since < 1.8 ? Math.sin(Math.min(1, since / 1.8) * Math.PI) : 0;
    const bw = S * (0.012 + energy * 0.006 + flood * 0.05);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const [k, a] of [
      [8, 0.08],
      [3, 0.22],
      [1, 0.9],
    ] as const) {
      const g = ctx.createLinearGradient(cx - bw * k, 0, cx + bw * k, 0);
      g.addColorStop(0, "rgba(200,240,255,0)");
      g.addColorStop(0.5, `rgba(230,250,255,${a + flood * 0.2})`);
      g.addColorStop(1, "rgba(200,240,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(cx - bw * k, 0, bw * k * 2, H * 0.62);
    }
    ctx.restore();
    glow(ctx, cx, H * 0.56, S * (0.18 + flood * 0.4), "#e8fbff", 0.45 + energy * 0.15 + flood * 0.3);
    // horizon flare
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const hz = ctx.createLinearGradient(0, 0, W, 0);
    hz.addColorStop(0, "rgba(220,248,255,0)");
    hz.addColorStop(0.5, `rgba(240,252,255,${0.6 + flood * 0.3})`);
    hz.addColorStop(1, "rgba(220,248,255,0)");
    ctx.fillStyle = hz;
    ctx.fillRect(0, H * 0.555, W, 1.5);
    ctx.restore();
    // the sword, point down, high in the beam
    const sy = H * 0.12, L = S * 0.2;
    ctx.fillStyle = "#1c2a44";
    ctx.beginPath();
    ctx.moveTo(cx - L * 0.03, sy);
    ctx.lineTo(cx + L * 0.03, sy);
    ctx.lineTo(cx + L * 0.025, sy + L * 0.62);
    ctx.lineTo(cx, sy + L * 0.72);
    ctx.lineTo(cx - L * 0.025, sy + L * 0.62);
    ctx.fill();
    ctx.fillRect(cx - L * 0.12, sy - L * 0.025, L * 0.24, L * 0.035);
    ctx.fillRect(cx - L * 0.015, sy - L * 0.2, L * 0.03, L * 0.18);

    // the figure rising in the light, ribbons streaming
    const fy = H * 0.56 + Math.sin(t * 0.8) * S * 0.006, u = S * 0.028;
    const lift = 0.6 + voice * 1.4 + energy * 0.3;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.lineCap = "round";
      for (let k = 0; k < 60; k++) {
        const s0 = k / 60, s1 = (k + 1) / 60;
        const p = (s: number) => ({
          x: cx + side * (u * 0.3 + s * W * 0.36),
          y: fy - u * 0.2 + Math.sin(s * 9 - t * 2.2 + side) * H * 0.05 * s * lift - s * H * 0.06 * lift + Math.sin(s * 3 + t * 0.7) * H * 0.03,
        });
        const a = p(s0), b = p(s1);
        ctx.strokeStyle = rgba("#3cd6d6", 0.85 * (1 - s0 * 0.7));
        ctx.lineWidth = Math.max(1, S * 0.009 * (1 - s0 * 0.5));
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.fillStyle = "#e6f6ff";
    ctx.beginPath();
    ctx.moveTo(cx - u * 0.25, fy - u * 0.4);
    ctx.lineTo(cx + u * 0.25, fy - u * 0.4);
    ctx.quadraticCurveTo(cx + u * 0.6, fy + u * 0.6, cx + u * 0.5 + Math.sin(t * 3) * u * 0.1, fy + u * 1.1);
    ctx.lineTo(cx - u * 0.5, fy + u * 1.1);
    ctx.quadraticCurveTo(cx - u * 0.6, fy + u * 0.6, cx - u * 0.25, fy - u * 0.4);
    ctx.fill();
    ctx.fillStyle = "#16202e";
    ctx.beginPath();
    ctx.arc(cx, fy - u * 0.62, u * 0.22, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#16202e";
    ctx.lineWidth = u * 0.08;
    ctx.beginPath();
    ctx.moveTo(cx, fy - u * 0.7);
    ctx.quadraticCurveTo(cx - u * 0.5, fy - u * 0.4, cx - u * 0.7, fy + u * 0.1);
    ctx.stroke();

    // red ribbon fragments and sparkles around the split
    ctx.strokeStyle = "rgba(201,58,74,0.8)";
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      const x = cx + (rand(i + 30) - 0.5) * W * 0.4 + Math.sin(t * 0.5 + i) * 10, y = H * (0.15 + rand(i + 31) * 0.35) + ((t * 8 + i * 40) % (H * 0.2));
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 8, y - 6, x + 16, y + Math.sin(t * 3 + i) * 5);
      ctx.stroke();
    }
    for (let i = 0; i < 12; i++) {
      const x = cx + (rand(i + 60) - 0.5) * S * 0.5, y = H * (0.25 + rand(i + 61) * 0.45);
      sparkle(ctx, x, y, S * (0.006 + flood * 0.01) * (0.4 + 0.6 * Math.abs(Math.sin(t * 2 + i))), "#ffffff", 0.9);
    }
  };
});
