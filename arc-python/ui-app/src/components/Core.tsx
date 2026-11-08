import { useEffect, useRef } from "react";
import type { Presence } from "../store";

/**
 * ARC's presence: a glass core of slow, warm light.
 *
 * Drawn by a small WebGL fragment shader (no libraries): a sphere whose interior carries domain-warped filaments
 * of light, a fresnel rim, fine orbital rings with travelling nodes, and a soft halo. Every state has its own
 * motion, eased in and out so changes feel continuous:
 *   ready      slow breathing, quiet filaments
 *   listening  the rim ripples with your voice, the core brightens
 *   thinking   the filaments quicken and the orbits carry nodes
 *   speaking   soft waves leave the rim
 *   pending    a dashed amber ring waits for your approval
 *   executing  a bright arc sweeps around the core
 *   success    a single ring of light expands and fades
 *   error / offline  colour drains, a faint red rim
 * It renders at a capped resolution, pauses when hidden or off-screen, and honours reduced motion.
 */

const VERT = `attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

const FRAG = `precision highp float;
uniform vec2 uRes; uniform float uTime, uEnergy, uVoice, uSpeak, uPending, uExec, uSuccess, uError, uScale;
uniform vec3 uAccent;
float hash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; } return s; }
float line(float d, float w, float px){ return 1.0 - smoothstep(w, w + px * 1.6, abs(d)); }
void main(){
  float m = min(uRes.x, uRes.y);
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / m / uScale;
  float px = 1.0 / m / uScale;
  float t = uTime;
  float R = 0.2;
  float ang = atan(p.y, p.x);
  float r = length(p);
  vec3 gold = uAccent;
  vec3 warm = mix(gold, vec3(1.0, 0.96, 0.88), 0.4);
  float Rr = R + 0.004 * sin(t * 1.1) + uVoice * (0.02 * sin(ang * 7.0 + t * 6.0) + 0.012 * sin(ang * 13.0 - t * 9.0));
  vec3 col = vec3(0.0);
  float cover = 0.0;
  float halo = exp(-pow(max(r - Rr, 0.0) * 5.5, 1.25)) * (0.16 + 0.22 * uEnergy + 0.25 * uVoice + 0.12 * uSpeak);
  col += gold * halo * 0.55;
  if (r < Rr + px * 2.0) {
    vec2 q = p / Rr;
    float z = sqrt(max(0.0, 1.0 - dot(q, q)));
    vec3 n = vec3(q, z);
    float spd = 0.12 + 0.55 * uEnergy + 0.2 * uVoice;
    float ra = t * (0.08 + 0.25 * uEnergy);
    vec3 sp = n * 1.7;
    sp.xz = mat2(cos(ra), -sin(ra), sin(ra), cos(ra)) * sp.xz;
    vec3 w = vec3(fbm(sp + vec3(0.0, t * spd, 0.0)), fbm(sp + vec3(5.2, 1.3, t * spd)), fbm(sp + vec3(2.1, t * spd, 7.7)));
    float f = fbm(sp + 2.4 * w + vec3(0.0, 0.0, t * spd * 0.6));
    float fil = smoothstep(0.5, 0.82, f);
    vec3 inner = mix(vec3(0.05, 0.04, 0.032), gold * 0.62, fil) + warm * pow(fil, 2.4) * (0.7 + 0.9 * uEnergy + 0.5 * uVoice);
    inner += warm * pow(z, 3.0) * (0.06 + 0.22 * uEnergy + 0.3 * uVoice + 0.12 * uSpeak);
    float fres = pow(1.0 - z, 2.6);
    inner += warm * fres * (0.75 + 0.5 * uEnergy);
    inner += vec3(1.0) * pow(max(0.0, dot(n, normalize(vec3(-0.45, 0.55, 0.7)))), 28.0) * 0.35; /* a glassy highlight */
    float edge = 1.0 - smoothstep(Rr - px * 1.5, Rr + px * 0.5, r);
    col = mix(col, inner, edge);
    cover = edge;
  }
  col += warm * line(r - Rr, 0.0012, px) * 0.7;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float rot = t * (0.04 + 0.025 * fi) * (1.0 + uEnergy * 3.0) + fi * 2.2;
    vec2 e = vec2(cos(rot) * p.x - sin(rot) * p.y, sin(rot) * p.x + cos(rot) * p.y);
    float sq = 0.26 + 0.11 * fi;
    float er = length(vec2(e.x, e.y / sq));
    float rr = R * (1.5 + fi * 0.3);
    float d = (er - rr) * sq;
    float hidden = step(0.0, e.y) * (1.0 - smoothstep(Rr * 0.92, Rr, r));
    float a = line(d, 0.0007, px) * (0.16 + 0.22 * uEnergy) * (1.0 - hidden);
    float ea = atan(e.y / sq, e.x);
    float lead = mod(ea - t * (0.35 + 0.2 * fi) * (0.6 + uEnergy * 2.4) + 3.14159, 6.28318) - 3.14159;
    float node = exp(-lead * lead * 70.0) * line(d, 0.0024, px) * (0.25 + 0.9 * uEnergy) * (1.0 - hidden);
    float trail = exp(-max(lead, 0.0) * 3.0) * step(0.0, lead) * line(d, 0.0009, px) * 0.35 * uEnergy * (1.0 - hidden);
    col += warm * (a + node + trail);
  }
  for (int k = 0; k < 3; k++) {
    float ph = fract(t * 0.5 + float(k) / 3.0);
    col += warm * line(r - (Rr + ph * 0.3), 0.001, px) * (1.0 - ph) * 0.45 * uSpeak;
  }
  vec3 amber = vec3(1.0, 0.74, 0.36);
  float dash = smoothstep(0.35, 0.5, fract(ang / 6.28318 * 36.0 + t * 0.08)) * smoothstep(0.95, 0.8, fract(ang / 6.28318 * 36.0 + t * 0.08));
  col += amber * line(r - R * 1.3, 0.0015, px) * (0.3 + 0.35 * (0.5 + 0.5 * sin(t * 2.0))) * uPending * (0.3 + 0.7 * dash);
  float sweep = mod(ang + t * 3.2, 6.28318);
  col += warm * line(r - R * 1.2, 0.0018, px) * smoothstep(2.4, 0.0, sweep) * uExec * 1.3;
  float k2 = clamp(uSuccess / 1.4, 0.0, 1.0);
  col += mix(vec3(0.6, 0.95, 0.72), warm, 0.35) * line(r - (Rr + k2 * 0.38), 0.0018 + 0.004 * (1.0 - k2), px) * (1.0 - k2) * step(uSuccess, 1.4);
  float g = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(g) * 0.5 + vec3(0.55, 0.12, 0.08) * line(r - Rr, 0.0016, px) * 0.6, uError);
  col += (hash(vec3(gl_FragCoord.xy, fract(t))) - 0.5) / 255.0;
  /* light only adds (premultiplied colour with no alpha); only the glass body covers what's behind it */
  vec2 sq = gl_FragCoord.xy / uRes - 0.5;
  col *= smoothstep(0.5, 0.36, max(abs(sq.x), abs(sq.y)));
  gl_FragColor = vec4(max(col, 0.0), cover);
}`;

type Live = { presence: Presence; level: number };
const TARGET: Record<Presence, Partial<Record<"energy" | "voice" | "speak" | "pending" | "exec" | "error", number>>> = {
  ready: {},
  listening: { voice: 1 },
  thinking: { energy: 1 },
  speaking: { speak: 1, energy: 0.25 },
  pending: { pending: 1 },
  executing: { exec: 1, energy: 0.7 },
  success: {},
  error: { error: 0.85 },
  offline: { error: 1 },
};

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  return Number.isNaN(n) ? [0.9, 0.65, 0.45] : [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function cssColor(name: string, fallback: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export function Core({ presence, level, scale = 1, bg = "#121214", className = "" }: { presence: Presence; level: number; scale?: number; bg?: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef<Live>({ presence, level });
  live.current = { presence, level };

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const gl = canvas.getContext("webgl", { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: "low-power" });
    let accent = hexToRgb(cssColor("--accent", "#e6a774"));
    const obs = new MutationObserver(() => (accent = hexToRgb(cssColor("--accent", "#e6a774"))));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-accent"] });
    let visible = true;
    const io = new IntersectionObserver((e) => (visible = e.some((x) => x.isIntersecting)));
    io.observe(canvas);
    const size = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(1.5, devicePixelRatio || 1);
      canvas.width = Math.max(2, Math.round(r.width * dpr));
      canvas.height = Math.max(2, Math.round(r.height * dpr));
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(canvas);
    const eased = { energy: 0, voice: 0, speak: 0, pending: 0, exec: 0, error: 0 };
    let successAt = -10, lastPresence: Presence = live.current.presence;
    let raf = 0, t0 = performance.now(), last = t0;

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const { presence: pr, level: lv } = live.current;
      if (pr === "success" && lastPresence !== "success") successAt = (now - t0) / 1000;
      lastPresence = pr;
      const goal = TARGET[pr];
      (Object.keys(eased) as (keyof typeof eased)[]).forEach((k) => {
        let g = goal[k] ?? 0;
        if (k === "voice") g *= 0.35 + Math.min(1, lv * 1.6);
        eased[k] += (g - eased[k]) * Math.min(1, dt * (k === "voice" ? 9 : 3));
      });
      return (now - t0) / 1000;
    };

    if (gl) {
      const sh = (type: number, src: string) => {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return s;
      };
      const prog = gl.createProgram()!;
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.warn("ARC core shader failed", gl.getProgramInfoLog(prog));
      }
      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, "a");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const u = (n: string) => gl.getUniformLocation(prog, n);
      const U = { res: u("uRes"), time: u("uTime"), energy: u("uEnergy"), voice: u("uVoice"), speak: u("uSpeak"), pending: u("uPending"), exec: u("uExec"),
        success: u("uSuccess"), error: u("uError"), scale: u("uScale"), accent: u("uAccent") };
      const draw = (now: number) => {
        const t = step(now);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(U.res, canvas.width, canvas.height);
        gl.uniform1f(U.time, t);
        gl.uniform1f(U.energy, eased.energy);
        gl.uniform1f(U.voice, eased.voice);
        gl.uniform1f(U.speak, eased.speak);
        gl.uniform1f(U.pending, eased.pending);
        gl.uniform1f(U.exec, eased.exec);
        gl.uniform1f(U.success, t - successAt);
        gl.uniform1f(U.error, eased.error);
        gl.uniform1f(U.scale, scale);
        gl.uniform3f(U.accent, accent[0], accent[1], accent[2]);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      const frame = (now: number) => {
        if (visible && !document.hidden) draw(now);
        raf = requestAnimationFrame(frame);
      };
      if (reduce) requestAnimationFrame((n) => draw(n + 4000));
      else raf = requestAnimationFrame(frame);
    } else {
      // Without WebGL: the same idea, drawn simply.
      const ctx = canvas.getContext("2d");
      const frame = (now: number) => {
        const t = step(now);
        if (ctx && visible && !document.hidden) {
          const W = canvas.width, H = canvas.height, m = Math.min(W, H) * scale, R = m * 0.2, cx = W / 2, cy = H / 2;
          const [r, g, b] = accent;
          const c = (a: number) => `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;
          ctx.fillStyle = bg;
          ctx.fillRect(0, 0, W, H);
          const halo = ctx.createRadialGradient(cx, cy, R * 0.8, cx, cy, R * 2.4);
          halo.addColorStop(0, c(0.18 + eased.energy * 0.15));
          halo.addColorStop(1, c(0));
          ctx.fillStyle = halo;
          ctx.fillRect(0, 0, W, H);
          const body = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R);
          body.addColorStop(0, c(0.35 + eased.energy * 0.3));
          body.addColorStop(0.7, "rgba(20,18,16,1)");
          body.addColorStop(1, c(0.8));
          ctx.fillStyle = body;
          ctx.beginPath();
          ctx.arc(cx, cy, R * (1 + 0.02 * Math.sin(t * 1.1) + eased.voice * 0.04), 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = c(0.25);
          ctx.lineWidth = 1;
          for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.ellipse(cx, cy, R * (1.5 + i * 0.3), R * (1.5 + i * 0.3) * (0.26 + 0.11 * i), t * 0.05 * (1 + i) + i * 2, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    }
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      obs.disconnect();
    };
  }, [scale, bg]);

  return <canvas ref={ref} className={className} aria-hidden />;
}

export const PRESENCE_TEXT: Record<Presence, { title: string; sub: string }> = {
  ready: { title: "Ready", sub: "Ask, or hold Space to talk" },
  listening: { title: "Listening", sub: "Release to send" },
  thinking: { title: "Thinking", sub: "Working out the best answer" },
  speaking: { title: "Speaking", sub: "Esc to stop" },
  pending: { title: "Waiting for your approval", sub: "Nothing changes until you decide" },
  executing: { title: "Working on it", sub: "Carrying out what you approved" },
  success: { title: "Done", sub: "You can undo it" },
  error: { title: "That didn't work", sub: "Nothing was changed" },
  offline: { title: "Offline", sub: "Reconnecting to ARC" },
};
