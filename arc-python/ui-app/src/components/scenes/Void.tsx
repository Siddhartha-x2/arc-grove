import { bolt, glow, makeScene, makeStars, drawStars, rand, rgba, sparkle, TAU } from "./engine";

/**
 * Void orb: a dark orb holding a turning galaxy, wrapped in ribbons of gold, rose and cyan light, with lightning at
 * its rim and light pouring in from a high window. Thinking spins the galaxy and draws debris inward; your voice
 * makes the lightning crackle; an answer releases a shockwave.
 */
export const VoidScene = makeScene(() => {
  const stars = makeStars(70, 11);
  const galaxy = Array.from({ length: 420 }, (_, i) => {
    const arm = i % 3, d = Math.pow(rand(i + 3), 0.6);
    return { arm, d, off: (rand(i + 7) - 0.5) * 0.5, r: 0.4 + rand(i + 9) * 1.1, hue: rand(i + 13) };
  });
  const debris = Array.from({ length: 70 }, (_, i) => ({ a: rand(i + 21) * TAU, d: 1.3 + rand(i + 23) * 1.6, s: 0.5 + rand(i + 25), c: rand(i + 27) }));
  let spin = 0, ribbonSpin = 0;
  return (f) => {
    const { ctx, W, H, S, t, dt, energy, voice, since } = f;
    spin += dt * (0.15 + energy * 0.9);
    ribbonSpin += dt * (0.35 + energy * 1.2 + voice * 1.5);
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#1b1430");
    bg.addColorStop(0.55, "#0d0b18");
    bg.addColorStop(1, "#07060c");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // light from a high window: beams, a faint arched frame, motes
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 4; i++) {
      const x = W * (0.62 + i * 0.09), sway = Math.sin(t * 0.2 + i) * W * 0.01;
      const g = ctx.createLinearGradient(x, 0, x - W * 0.35, H);
      g.addColorStop(0, `rgba(255,238,214,${0.1 - i * 0.015})`);
      g.addColorStop(1, "rgba(255,238,214,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x + sway, 0);
      ctx.lineTo(x + W * 0.06 + sway, 0);
      ctx.lineTo(x - W * 0.3, H);
      ctx.lineTo(x - W * 0.42, H);
      ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = "rgba(242,196,90,0.12)";
    ctx.lineWidth = 2;
    for (const ax of [0.12, 0.88]) {
      const x = W * ax, w = S * 0.09;
      ctx.beginPath();
      ctx.moveTo(x - w, H * 0.75);
      ctx.lineTo(x - w, H * 0.25);
      ctx.quadraticCurveTo(x - w, H * 0.08, x, H * 0.03);
      ctx.quadraticCurveTo(x + w, H * 0.08, x + w, H * 0.25);
      ctx.lineTo(x + w, H * 0.75);
      ctx.stroke();
      for (let k = 1; k < 4; k++) {
        ctx.beginPath();
        ctx.moveTo(x - w, H * (0.25 + k * 0.125));
        ctx.lineTo(x + w, H * (0.25 + k * 0.125));
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(x, H * 0.05);
      ctx.lineTo(x, H * 0.75);
      ctx.stroke();
    }
    drawStars(f, stars, "#efe6ff", 0.15);

    const cx = W * 0.5, cy = H * 0.47 + Math.sin(t * 0.7) * S * 0.006, R = S * (0.15 + voice * 0.01);
    // debris drawn inward while thinking, thrown out by an answer
    const push = since < 1.2 ? (1 - since / 1.2) * 1.5 : 0;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const d of debris) {
      d.a += dt * (0.2 + energy * 0.8) / d.d;
      d.d += dt * (push * 2 - energy * 0.25);
      if (d.d < 1.05) d.d = 2.9;
      if (d.d > 3.2) d.d = 1.3;
      const x = cx + Math.cos(d.a) * R * d.d, y = cy + Math.sin(d.a) * R * d.d * 0.55;
      ctx.fillStyle = d.c < 0.5 ? "rgba(201,184,255,0.7)" : d.c < 0.8 ? "rgba(255,143,214,0.6)" : "rgba(255,224,138,0.7)";
      ctx.fillRect(x, y, d.s * 1.6, d.s * 1.6);
    }
    ctx.restore();

    // ribbons orbiting behind
    const ribbons = [
      ["#ffd36a", 1.0, 0.2],
      ["#ff8fd6", 1.25, 2.3],
      ["#8fe3ff", 1.45, 4.1],
    ] as const;
    const ribbon = (front: boolean) => {
      for (const [c, k, ph] of ribbons) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-0.5 + ph * 0.3);
        const a0 = ribbonSpin * (1 + k * 0.2) + ph;
        ctx.lineCap = "round";
        for (let s = 0; s < 90; s++) {
          const a = a0 + s * 0.032, z = Math.sin(a);
          if (front !== z > 0) continue;
          const x1 = Math.cos(a) * R * k * 1.25, y1 = Math.sin(a) * R * k * 0.38;
          const x2 = Math.cos(a + 0.036) * R * k * 1.25, y2 = Math.sin(a + 0.036) * R * k * 0.38;
          ctx.strokeStyle = rgba(c, (s / 90) * 0.8);
          ctx.lineWidth = (s / 90) * S * 0.012 + 0.5;
          ctx.lineCap = "butt";
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
        ctx.restore();
      }
    };
    ribbon(false);

    // the orb: halo, dark body, galaxy, bright rim
    glow(ctx, cx, cy, R * 2.4, "#b9a6ff", 0.22 + energy * 0.15 + voice * 0.2);
    const body = ctx.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.1, cx, cy, R);
    body.addColorStop(0, "#1a2558");
    body.addColorStop(0.7, "#0a0f2c");
    body.addColorStop(1, "#04050f");
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.98, 0, TAU);
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    glow(ctx, cx, cy, R * 0.5, "#c9b8ff", 0.35 + energy * 0.3);
    for (const g of galaxy) {
      const a = spin * (1.6 - g.d) + g.arm * (TAU / 3) + g.d * 4.2 + g.off;
      const x = cx + Math.cos(a) * g.d * R * 0.95, y = cy + Math.sin(a) * g.d * R * 0.62;
      ctx.fillStyle = g.hue < 0.6 ? "rgba(235,230,255,0.75)" : g.hue < 0.85 ? "rgba(143,227,255,0.6)" : "rgba(255,170,220,0.6)";
      ctx.fillRect(x, y, g.r, g.r);
    }
    ctx.restore();
    ctx.strokeStyle = "rgba(220,210,255,0.95)";
    ctx.lineWidth = S * 0.006;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = S * 0.005;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.025, -2.3, -0.7);
    ctx.stroke();

    ribbon(true);

    // lightning on the rim: more with your voice and while working
    const count = 2 + Math.round(energy * 3 + voice * 6);
    const tick = Math.floor(t * 12);
    for (let i = 0; i < count; i++) {
      const a = rand(tick * 7 + i) * TAU, r2 = R * (1.35 + rand(tick + i * 3) * 0.6);
      bolt(ctx, cx + Math.cos(a) * R, cy + Math.sin(a) * R, cx + Math.cos(a + 0.3) * r2, cy + Math.sin(a + 0.3) * r2, tick + i, S * 0.03, i % 2 ? "#8fe3ff" : "#ff8fd6", 1.4, 0.7);
    }

    // the answer: a shockwave ring and a flash
    if (since < 1.4) {
      const k = since / 1.4, rr = R * (1 + k * 4);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = `rgba(230,220,255,${(1 - k) * 0.8})`;
      ctx.lineWidth = S * 0.02 * (1 - k) + 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rr, rr * 0.8, 0, 0, TAU);
      ctx.stroke();
      ctx.restore();
      glow(ctx, cx, cy, R * 3, "#ffffff", (1 - k) * 0.35);
    }
    for (let i = 0; i < 6; i++) sparkle(ctx, cx + Math.cos(i * 1.7 + t * 0.2) * R * 1.8, cy + Math.sin(i * 2.3) * R * 1.3, S * 0.008 * (0.6 + 0.4 * Math.sin(t * 3 + i)), "#ffffff", 0.8);
  };
});
