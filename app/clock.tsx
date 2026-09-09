/* oxlint-disable jsx-a11y/prefer-tag-over-role -- Canvas exposes a schedule image; equivalent editing controls are in the day plan. */
'use client';
import { useEffect, useRef } from 'react';
import { type Block, COLORS, hourIST } from '@/lib/planner';

export default function ScheduleClock({
  blocks,
  onSelect,
  live = true,
  example = false,
}: {
  blocks: Block[];
  onSelect: (block: Block) => void;
  live?: boolean;
  example?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const g = canvas.getContext('2d');
    if (!g) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let size = canvas.clientWidth || 560,
      frame = 0,
      lastFrame = 0;
    const resize = () => {
      size = canvas.clientWidth || 560;
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const tau = Math.PI * 2,
      angle = (h: number) => (h / 24) * tau - Math.PI / 2;
    const draw = (stamp: number) => {
      frame = requestAnimationFrame(draw);
      if (stamp - lastFrame < 30) return;
      lastFrame = stamp;
      const now = Date.now(),
        ist = new Date(now + 330 * 60000),
        sec = ist.getUTCSeconds() + ist.getUTCMilliseconds() / 1000,
        min = ist.getUTCMinutes() + sec / 60,
        hour = hourIST(now) + ist.getUTCMilliseconds() / 3600000;
      const cx = size / 2,
        cy = size / 2,
        outer = size * 0.355,
        inner = size * 0.152,
        label = size * 0.258,
        disc = size * 0.447;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      g.beginPath();
      g.arc(cx, cy, disc, 0, tau);
      g.fillStyle = '#171410';
      g.fill();
      g.beginPath();
      g.arc(cx, cy, outer, 0, tau);
      g.fillStyle = '#14110e';
      g.fill();
      for (const block of blocks) {
        g.save();
        g.globalAlpha = example ? 0.55 : 1;
        const color = COLORS[block.color],
          active = live && !example && hour >= block.s && hour < block.e;
        g.beginPath();
        g.arc(cx, cy, outer, angle(block.s), angle(block.e));
        g.arc(cx, cy, inner, angle(block.e), angle(block.s), true);
        g.closePath();
        g.fillStyle = color.fill;
        g.fill();
        if (active) {
          g.save();
          g.globalAlpha = 0.2;
          g.fillStyle = color.line;
          g.fill();
          g.restore();
        }
        g.strokeStyle = active ? '#b99a45' : color.line;
        g.lineWidth = active ? 1.35 : 0.65;
        g.stroke();
        g.restore();
      }
      for (const r of [inner, outer]) {
        g.beginPath();
        g.arc(cx, cy, r, 0, tau);
        g.strokeStyle = '#4a3d20';
        g.lineWidth = 0.65;
        g.stroke();
      }
      for (const block of blocks) {
        const arc = ((block.e - block.s) / 24) * tau * label;
        if (arc < 17) continue;
        const a = angle((block.s + block.e) / 2),
          active = live && !example && hour >= block.s && hour < block.e;
        g.save();
        g.globalAlpha = example ? 0.65 : 1;
        g.translate(cx + label * Math.cos(a), cy + label * Math.sin(a));
        g.rotate(a + (Math.cos(a) < 0 ? Math.PI : 0));
        g.font = `${active ? 600 : 500} ${Math.max(10, Math.min(14, size * 0.019))}px Arial`;
        g.fillStyle = active ? '#e7dcb8' : COLORS[block.color].text;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        let text = block.title;
        const maxWidth = Math.min(
          (outer - inner) * 0.84,
          arc < 44 ? size * 0.075 : size * 0.16,
        );
        if (g.measureText(text).width > maxWidth) {
          while (text.length > 1 && g.measureText(text + '…').width > maxWidth)
            text = text.slice(0, -1);
          text += '…';
        }
        g.fillText(text, 0, 0);
        g.restore();
      }
      if (live && hour > 0) {
        const r = outer + size * 0.026;
        g.beginPath();
        g.arc(cx, cy, r, angle(0), angle(hour));
        g.lineCap = 'round';
        g.lineWidth = 5;
        g.strokeStyle = '#b5964533';
        g.stroke();
        g.beginPath();
        g.arc(cx, cy, r, angle(0), angle(hour));
        g.lineWidth = 1.4;
        g.strokeStyle = '#c6a855';
        g.stroke();
      }
      for (let h = 0; h < 24; h++) {
        const a = angle(h),
          big = h % 6 === 0,
          even = h % 2 === 0,
          r = outer + size * 0.012,
          len = size * (big ? 0.022 : even ? 0.011 : 0.006);
        g.beginPath();
        g.moveTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
        g.lineTo(cx + (r + len) * Math.cos(a), cy + (r + len) * Math.sin(a));
        g.strokeStyle = big ? '#d0b367' : even ? '#76613d' : '#3c3021';
        g.lineWidth = big ? 1.65 : 0.7;
        g.stroke();
        if (even) {
          g.font = `${big ? 600 : 400} ${Math.max(11, size * (big ? 0.024 : 0.019))}px Arial`;
          g.fillStyle = big ? '#c9a94e' : '#8d7b50';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(
            String(h),
            cx + size * 0.41 * Math.cos(a),
            cy + size * 0.41 * Math.sin(a),
          );
        }
      }
      g.beginPath();
      g.arc(cx, cy, inner - size * 0.012, 0, tau);
      g.fillStyle = '#0b0a07';
      g.fill();
      g.strokeStyle = '#433419';
      g.lineWidth = 0.7;
      g.stroke();
      const hand = (a: number, len: number, width: number, color: string) => {
        g.save();
        g.translate(cx, cy);
        g.rotate(a);
        g.beginPath();
        g.moveTo(-width, size * 0.017);
        g.lineTo(0, -len);
        g.lineTo(width, size * 0.017);
        g.closePath();
        g.fillStyle = color;
        g.fill();
        g.restore();
      };
      hand((hour / 24) * tau, inner * 0.76, size * 0.0065, '#d9d4b7');
      hand((min / 60) * tau, inner * 0.92, size * 0.0045, '#b9b392');
      g.save();
      g.translate(cx, cy);
      g.rotate((sec / 60) * tau);
      g.beginPath();
      g.moveTo(0, size * 0.026);
      g.lineTo(0, -inner * 0.91);
      g.strokeStyle = '#d17a22';
      g.lineWidth = Math.max(1, size * 0.003);
      g.lineCap = 'round';
      g.stroke();
      g.restore();
      for (const [r, color] of [
        [0.026, '#3b2b0b'],
        [0.018, '#9d6817'],
        [0.013, '#d99f29'],
        [0.008, '#f0c455'],
        [0.0035, '#fff1bd'],
      ] as [number, string][]) {
        g.beginPath();
        g.arc(cx, cy, size * r, 0, tau);
        g.fillStyle = color;
        g.fill();
      }
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [blocks, live, example]);
  return (
    <canvas
      ref={ref}
      className="schedule-clock"
      role="img"
      aria-label={
        example
          ? 'Example 24-hour day. These blocks are not saved. Choose Use this plan to keep and edit them, or Start empty.'
          : '24-hour IST clock. Edit schedule segments using the day plan.'
      }
      onClick={(e) => {
        if (example) return;
        const rect = e.currentTarget.getBoundingClientRect(),
          x = e.clientX - rect.left - rect.width / 2,
          y = e.clientY - rect.top - rect.height / 2,
          r = Math.hypot(x, y);
        if (r < rect.width * 0.152 || r > rect.width * 0.355) return;
        const h =
          (((Math.atan2(y, x) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2)) /
            (Math.PI * 2)) *
          24;
        const b = blocks.find((b) => h >= b.s && h < b.e);
        if (b) onSelect(b);
      }}
    />
  );
}
