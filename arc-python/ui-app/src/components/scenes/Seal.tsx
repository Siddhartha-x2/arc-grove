import { glow, makeScene, makeStars, drawStars, rand, rgba, sparkle, TAU } from "./engine";

/**
 * Celestial seal: a vast blue-and-gold seal seen from above, its rings turning against each other, four jade discs
 * orbiting a figure of light at the centre, golden spirit-serpents circling the rim and violet silk drifting across.
 * Thinking speeds the rings; your voice pulses the core; an answer lights the discs one after another.
 */
export const SealScene = makeScene(() => {
  const stars = makeStars(110, 31);
  let turn = 0;
  return (f) => {
    const { ctx, W, H, S, t, dt, energy, voice, since } = f;
    turn += dt * (0.08 + energy * 0.5);
    const bg = ctx.createRadialGradient(W / 2, H * 0.5, 0, W / 2, H * 0.5, Math.max(W, H) * 0.8);
    bg.addColorStop(0, "#14215e");
    bg.addColorStop(0.6, "#0a1238");
    bg.addColorStop(1, "#050818");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    drawStars(f, stars, "#dbe6ff", 0.15);
    for (let i = 0; i < 3; i++) glow(ctx, W * (0.2 + i * 0.3), H * (0.25 + (i % 2) * 0.5), S * 0.35, i === 1 ? "#5b3fa8" : "#2b4fa8", 0.12);

    const cx = W / 2, cy = H * 0.5, R = S * 0.36, tilt = 0.58;
    const ring = (r: number, width: number, color: string, a: number, dash?: number[]) => {
      ctx.strokeStyle = rgba(color, a);
      ctx.lineWidth = width;
      ctx.setLineDash(dash || []);
      ctx.beginPath();
      ctx.ellipse(0, 0, r, r, 0, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, tilt);
    // the seal's floor
    const floor = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 1.05);
    floor.addColorStop(0, "rgba(58,98,214,0.55)");
    floor.addColorStop(0.7, "rgba(24,40,120,0.6)");
    floor.addColorStop(1, "rgba(12,20,70,0)");
    ctx.fillStyle = floor;
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.05, 0, TAU);
    ctx.fill();
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ring(R * 1.02, 2.2, "#f2c45a", 0.75);
    ring(R * 0.96, 1, "#f2c45a", 0.5, [S * 0.012, S * 0.008]);
    // outer band: cloud-scroll motifs, turning
    ctx.save();
    ctx.rotate(turn);
    ctx.strokeStyle = rgba("#f2c45a", 0.7);
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 24; i++) {
      ctx.save();
      ctx.rotate((i / 24) * TAU);
      ctx.translate(R * 0.89, 0);
      ctx.beginPath();
      ctx.arc(0, 0, R * 0.035, Math.PI * 0.2, Math.PI * 1.6);
      ctx.arc(R * 0.03, -R * 0.01, R * 0.018, Math.PI, Math.PI * 2.4);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    ring(R * 0.82, 2.4, "#7fa8ff", 0.7);
    // tick ring, turning the other way
    ctx.save();
    ctx.rotate(-turn * 1.6);
    ctx.strokeStyle = rgba("#cfe0ff", 0.6);
    ctx.lineWidth = 1;
    for (let i = 0; i < 96; i++) {
      ctx.save();
      ctx.rotate((i / 96) * TAU);
      ctx.beginPath();
      ctx.moveTo(R * 0.74, 0);
      ctx.lineTo(R * (i % 4 ? 0.77 : 0.8), 0);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    ring(R * 0.42, 1.6, "#f2c45a", 0.6);
    ring(R * 0.26, 1, "#cfe0ff", 0.5, [4, 6]);
    // an eight-point star inside
    ctx.save();
    ctx.rotate(turn * 0.7);
    ctx.strokeStyle = rgba("#f2c45a", 0.45);
    ctx.lineWidth = 1.2;
    for (const off of [0, Math.PI / 4]) {
      ctx.beginPath();
      for (let k = 0; k <= 4; k++) {
        const a = off + (k / 4) * TAU;
        const x = Math.cos(a) * R * 0.4, y = Math.sin(a) * R * 0.4;
        k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
    ctx.restore();
    ctx.restore();

    // violet silk drifting across the seal
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 3; i++) {
      ctx.strokeStyle = `rgba(120,80,200,${0.18 - i * 0.03})`;
      ctx.lineWidth = S * (0.05 - i * 0.01);
      ctx.lineCap = "round";
      ctx.beginPath();
      for (let k = 0; k <= 30; k++) {
        const u = k / 30, x = W * (-0.05 + u * 1.1);
        const y = cy + Math.sin(u * 5 + t * 0.4 + i * 2) * H * 0.18 + (i - 1) * H * 0.12;
        k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // golden spirit-serpents circling the rim
    for (let s = 0; s < 3; s++) {
      const a0 = t * (0.25 + energy * 0.6) + (s / 3) * TAU;
      ctx.save();
      ctx.lineCap = "butt";
      ctx.lineJoin = "round";
      let hx = 0, hy = 0, ha = 0;
      for (let k = 0; k < 34; k++) {
        const a = a0 - k * 0.045, wob = Math.sin(k * 0.6 - t * 3) * R * 0.05;
        const x = cx + Math.cos(a) * (R * 1.12 + wob), y = cy + Math.sin(a) * (R * 1.12 + wob) * tilt;
        const a2 = a - 0.045, x2 = cx + Math.cos(a2) * (R * 1.12 + wob), y2 = cy + Math.sin(a2) * (R * 1.12 + wob) * tilt;
        if (k === 0) [hx, hy, ha] = [x, y, Math.atan2(y - y2, x - x2)];
        ctx.strokeStyle = rgba("#ffd36a", (1 - k / 34) * 0.85);
        ctx.lineWidth = (1 - k / 34) * S * 0.014 + 0.6;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      ctx.translate(hx, hy);
      ctx.rotate(ha);
      ctx.strokeStyle = "rgba(255,226,140,0.95)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(S * 0.025, 0);
      ctx.lineTo(-S * 0.005, -S * 0.012);
      ctx.lineTo(-S * 0.01, 0);
      ctx.lineTo(-S * 0.005, S * 0.012);
      ctx.closePath();
      ctx.stroke();
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(S * 0.015, side * S * 0.005);
        ctx.quadraticCurveTo(-S * 0.01, side * S * 0.04, -S * 0.04, side * S * 0.03);
        ctx.stroke();
      }
      ctx.restore();
    }

    // four jade discs orbiting the core
    for (let d = 0; d < 4; d++) {
      const a = turn * 1.4 + (d / 4) * TAU + Math.PI / 4;
      const x = cx + Math.cos(a) * R * 0.6, y = cy + Math.sin(a) * R * 0.6 * tilt, r = S * 0.055;
      const lit = since < 2 ? Math.max(0, 1 - Math.abs(since * 4 - d - 0.5)) : 0;
      glow(ctx, x, y, r * 2, "#6fa8ff", 0.25 + lit * 0.6 + energy * 0.1);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, tilt * 1.15);
      const disc = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
      disc.addColorStop(0, lit > 0.2 ? "#e8f4ff" : "#7fb0ff");
      disc.addColorStop(1, "#1f3f9a");
      ctx.fillStyle = disc;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = "rgba(242,196,90,0.9)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.98, 0, TAU);
      ctx.clip();
      ctx.strokeStyle = "rgba(220,235,255,0.7)";
      ctx.lineWidth = 1.2;
      for (let w = -2; w <= 2; w++) {
        ctx.beginPath();
        for (let k = 0; k <= 16; k++) {
          const u = k / 16, px = -r + u * 2 * r, py = w * r * 0.32 + Math.sin(u * 8 + t * 1.5 + d + w) * r * 0.1;
          k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // the core: a pillar of light and a small figure standing in it
    const pulse = 1 + voice * 0.6 + Math.sin(t * 2) * 0.05;
    glow(ctx, cx, cy, S * 0.12 * pulse, "#fff2c2", 0.55 + energy * 0.2);
    glow(ctx, cx, cy, S * 0.04 * pulse, "#ffffff", 0.9);
    const pillar = ctx.createLinearGradient(0, cy, 0, 0);
    pillar.addColorStop(0, "rgba(255,242,194,0.35)");
    pillar.addColorStop(1, "rgba(255,242,194,0)");
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = pillar;
    ctx.fillRect(cx - S * 0.015 * pulse, 0, S * 0.03 * pulse, cy);
    ctx.restore();
    ctx.fillStyle = "#6a4a2a";
    ctx.beginPath();
    ctx.ellipse(cx, cy - S * 0.012, S * 0.005, S * 0.013, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy - S * 0.03, S * 0.005, 0, TAU);
    ctx.fill();
    for (let i = 0; i < 8; i++) sparkle(ctx, cx + (rand(i) - 0.5) * W * 0.8, cy + (rand(i + 3) - 0.5) * H * 0.8, S * 0.007 * (0.5 + 0.5 * Math.sin(t * 2 + i * 1.3)), "#fff2c2", 0.8);
  };
});
