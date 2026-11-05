import { useEffect, useMemo, useRef, useState } from "react";
import { artUrl, type ArtScene } from "../../api";
import type { Phase } from "../../store";
import { bolt, cloudLayer, cloudTexture, glow, makeScene, rand, rgba, sparkle, TAU, type Painter } from "./engine";

/**
 * Your art, brought to life: a painting or video loop from ARC's scenes folder, with slow depth and drift, and a
 * layer of living effects on top (mist, motes, embers, petals, snow, light rays, lightning, a glow at the focus).
 * Listening makes the glow follow your voice and calls lightning; thinking brightens the light and quickens the
 * air; an answer sends a flash and a ring of light out from the focus.
 */

type Opts = { effects: string[]; focus: [number, number]; tone: string };

function effectsPainter({ effects, focus, tone }: Opts): Painter {
  const has = (e: string) => effects.includes(e);
  const mistA = cloudTexture(3, 256, 0.42), mistB = cloudTexture(9, 256, 0.5);
  const motes = Array.from({ length: 70 }, (_, i) => ({ x: rand(i + 1), y: rand(i + 2), r: 0.6 + rand(i + 3) * 1.8, v: 0.004 + rand(i + 4) * 0.01, p: rand(i + 5) * TAU }));
  const embers = Array.from({ length: 110 }, (_, i) => ({ x: rand(i + 11), y: rand(i + 12), r: 0.7 + rand(i + 13) * 2, v: 0.03 + rand(i + 14) * 0.07, p: rand(i + 15) * TAU }));
  const petals = Array.from({ length: 36 }, (_, i) => ({ x: rand(i + 21), y: rand(i + 22), s: 3 + rand(i + 23) * 4, v: 0.02 + rand(i + 24) * 0.03, rot: rand(i + 25) * TAU, p: rand(i + 26) * TAU }));
  const snow = Array.from({ length: 160 }, (_, i) => ({ x: rand(i + 31), y: rand(i + 32), r: 0.6 + rand(i + 33) * 2, v: 0.015 + rand(i + 34) * 0.04, p: rand(i + 35) * TAU }));
  let air = 0, lastBolt = -10, boltSeed = 1, boltLife = 0;
  return (f) => {
    const { ctx, W, H, S, t, dt, energy, voice, since } = f;
    air += dt * (1 + energy * 1.5 + voice * 2);
    const fx = focus[0] * W, fy = focus[1] * H;
    ctx.clearRect(0, 0, W, H);

    if (has("rays")) {
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(t * 0.02 * (1 + energy * 2));
      ctx.globalCompositeOperation = "screen";
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * TAU + Math.sin(t * 0.1 + i) * 0.1, len = Math.max(W, H) * 1.2, wid = 0.05 + 0.04 * Math.sin(t * 0.3 + i * 2);
        const g = ctx.createLinearGradient(0, 0, Math.cos(a) * len, Math.sin(a) * len);
        g.addColorStop(0, rgba(tone, 0.16 + energy * 0.1));
        g.addColorStop(1, rgba(tone, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a - wid) * len, Math.sin(a - wid) * len);
        ctx.lineTo(Math.cos(a + wid) * len, Math.sin(a + wid) * len);
        ctx.fill();
      }
      ctx.restore();
    }

    if (has("mist")) {
      cloudLayer(f, mistA, { scale: S / 260, dx: air * 9, dy: Math.sin(t * 0.05) * 20, color: "#dfe8f5", alpha: 0.16, y0: 0.35 });
      cloudLayer(f, mistB, { scale: S / 180, dx: -air * 15, dy: 10, color: "#ffffff", alpha: 0.12, y0: 0.55 });
      const fog = ctx.createLinearGradient(0, H * 0.7, 0, H);
      fog.addColorStop(0, "rgba(220,230,245,0)");
      fog.addColorStop(1, "rgba(220,230,245,0.12)");
      ctx.fillStyle = fog;
      ctx.fillRect(0, H * 0.7, W, H * 0.3);
    }

    if (has("glow")) {
      const pulse = 1 + 0.06 * Math.sin(t * 1.6) + voice * 0.5 + energy * 0.25;
      glow(ctx, fx, fy, S * 0.35 * pulse, tone, 0.14 + energy * 0.12 + voice * 0.2);
      glow(ctx, fx, fy, S * 0.1 * pulse, "#ffffff", 0.1 + energy * 0.1);
    }

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    if (has("motes"))
      for (const m of motes) {
        m.y -= m.v * dt * (1 + energy);
        m.x += Math.sin(t * 0.4 + m.p) * 0.0006;
        if (m.y < -0.02) (m.y = 1.02), (m.x = rand(m.p + t));
        glow(ctx, m.x * W, m.y * H, m.r * 3, tone, 0.25 * (0.5 + 0.5 * Math.sin(t * 2 + m.p)));
      }
    if (has("embers"))
      for (const e of embers) {
        e.y -= e.v * dt * (1 + energy * 1.5 + (since < 1 ? (1 - since) * 3 : 0));
        e.x += (Math.sin(t * 1.3 + e.p) * 0.02 + 0.01) * dt;
        if (e.y < -0.02) (e.y = 1.02), (e.x = rand(e.p + t * 3));
        const fl = 0.55 + 0.45 * Math.sin(t * 9 + e.p * 5);
        ctx.fillStyle = rgba(e.p < 3 ? "#ffb347" : "#ff7a2f", 0.85 * fl);
        ctx.beginPath();
        ctx.arc(e.x * W, e.y * H, e.r * 0.8, 0, TAU);
        ctx.fill();
        glow(ctx, e.x * W, e.y * H, e.r * 4, "#ff9a3a", 0.2 * fl);
      }
    ctx.restore();

    if (has("snow")) {
      ctx.fillStyle = "rgba(255,255,255,0.8)";
      for (const s of snow) {
        s.y += s.v * dt;
        s.x += Math.sin(t * 0.8 + s.p) * 0.0004 + 0.0003;
        if (s.y > 1.02) (s.y = -0.02), (s.x = rand(s.p + t));
        ctx.globalAlpha = 0.5 + 0.5 * Math.sin(s.p);
        ctx.beginPath();
        ctx.arc(s.x * W, s.y * H, s.r, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    if (has("petals"))
      for (const p of petals) {
        p.y += p.v * dt;
        p.x += (0.02 + Math.sin(t + p.p) * 0.02) * dt;
        p.rot += dt * 1.5;
        if (p.y > 1.03 || p.x > 1.03) (p.y = -0.03), (p.x = rand(p.p + t) * 0.9);
        ctx.save();
        ctx.translate(p.x * W, p.y * H);
        ctx.rotate(p.rot);
        ctx.scale(1, 0.5 + 0.5 * Math.abs(Math.sin(t * 2 + p.p)));
        ctx.fillStyle = "rgba(255,183,205,0.85)";
        ctx.beginPath();
        ctx.moveTo(-p.s, 0);
        ctx.quadraticCurveTo(0, -p.s * 0.8, p.s, 0);
        ctx.quadraticCurveTo(0, p.s * 0.8, -p.s, 0);
        ctx.fill();
        ctx.restore();
      }

    if (has("lightning")) {
      const rate = 0.15 + energy * 1.2 + voice * 3;
      if (t - lastBolt > 1 / rate && rand(t * 31) < 0.5) {
        lastBolt = t;
        boltSeed = Math.floor(t * 97);
        boltLife = 0.18;
      }
      if (boltLife > 0) {
        boltLife -= dt;
        for (let k = 0; k < 3; k++) {
          const a = rand(boltSeed + k) * TAU, r = S * (0.12 + rand(boltSeed + k + 5) * 0.25);
          bolt(ctx, fx + Math.cos(a) * S * 0.04, fy + Math.sin(a) * S * 0.04, fx + Math.cos(a) * r, fy + Math.sin(a) * r, boltSeed + k, S * 0.05, tone, 2, Math.min(1, boltLife * 8));
        }
        glow(ctx, fx, fy, S * 0.3, "#ffffff", boltLife * 0.8);
      }
    }

    // the answer: a flash and a ring of light from the focus
    if (since < 1.6) {
      const k = since / 1.6, rr = S * (0.05 + k * 0.9);
      glow(ctx, fx, fy, S * (0.25 + k * 0.5), "#ffffff", (1 - k) ** 2 * 0.5);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = rgba(tone, (1 - k) * 0.8);
      ctx.lineWidth = S * 0.012 * (1 - k) + 0.5;
      ctx.beginPath();
      ctx.ellipse(fx, fy, rr, rr * 0.75, 0, 0, TAU);
      ctx.stroke();
      ctx.restore();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * TAU + 0.3, d = rr * (0.8 + rand(i) * 0.4);
        sparkle(ctx, fx + Math.cos(a) * d, fy + Math.sin(a) * d * 0.75, S * 0.012 * (1 - k), "#ffffff", 1 - k);
      }
    }
    // a soft vignette keeps the conversation readable
    const vig = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.35, W / 2, H * 0.45, Math.max(W, H) * 0.8);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, "rgba(0,0,0,0.45)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  };
}

/** The brightest colour in a picture, used to tint the effects when the art doesn't set one. */
function sampleTone(el: HTMLImageElement | HTMLVideoElement): string {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 40;
    const x = c.getContext("2d", { willReadFrequently: true })!;
    x.drawImage(el, 0, 0, 40, 40);
    const d = x.getImageData(0, 0, 40, 40).data;
    const px: [number, number, number, number][] = [];
    for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2], d[i] + d[i + 1] + d[i + 2]]);
    px.sort((a, b) => b[3] - a[3]);
    const top = px.slice(0, Math.max(8, px.length * 0.12));
    const avg = [0, 1, 2].map((k) => Math.round(top.reduce((s, p) => s + p[k], 0) / top.length));
    return "#" + avg.map((v) => v.toString(16).padStart(2, "0")).join("");
  } catch {
    return "#e6a774";
  }
}

export function ArtSceneView({ art, phase, level }: { art: ArtScene; phase: Phase; level: number }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [tone, setTone] = useState<string | null>(art.tone);
  const media = useRef<HTMLImageElement & HTMLVideoElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true, made: string | null = null;
    setUrl(null);
    setFailed(false);
    artUrl(art.id).then(
      (u) => (live ? setUrl((made = u)) : URL.revokeObjectURL(u)),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [art.id]);
  // slow drift and depth: a gentle zoom, plus a little parallax with the pointer
  useEffect(() => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    let raf = 0, px = 0, py = 0, tx = 0, ty = 0;
    const move = (e: PointerEvent) => {
      tx = (e.clientX / innerWidth - 0.5) * 2;
      ty = (e.clientY / innerHeight - 0.5) * 2;
    };
    addEventListener("pointermove", move);
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = (now - t0) / 1000;
      px += (tx - px) * 0.04;
      py += (ty - py) * 0.04;
      const el = media.current;
      if (el) el.style.transform = `scale(${1.08 + 0.025 * Math.sin(t * 0.04)}) translate(${-px * 0.9 + Math.sin(t * 0.03) * 0.6}%, ${-py * 0.6 + Math.cos(t * 0.025) * 0.4}%)`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("pointermove", move);
    };
  }, []);
  const Effects = useMemo(() => (tone ? makeScene(() => effectsPainter({ effects: art.effects, focus: art.focus, tone })) : null), [art.effects, art.focus, tone]);
  const ready = () => {
    if (!tone && media.current) setTone(sampleTone(media.current));
  };
  return (
    <div ref={wrap} className="absolute inset-0 overflow-hidden bg-noir-950">
      {failed && <p className="absolute inset-0 grid place-items-center text-[0.8rem] text-bone-400">This scene couldn't be opened.</p>}
      {url &&
        (art.kind === "video" ? (
          <video ref={media} src={url} autoPlay loop muted playsInline onLoadedData={ready} className="absolute inset-0 h-full w-full object-cover will-change-transform" />
        ) : (
          <img ref={media} src={url} alt="" onLoad={ready} className="absolute inset-0 h-full w-full object-cover will-change-transform" />
        ))}
      {Effects && url && (
        <div className="absolute inset-0">
          <Effects phase={phase} level={level} />
        </div>
      )}
    </div>
  );
}
