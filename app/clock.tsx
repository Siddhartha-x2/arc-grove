/* oxlint-disable jsx-a11y/prefer-tag-over-role -- Canvas has equivalent keyboard-accessible controls in the day plan. */
'use client';
import { useEffect, useRef, useState } from 'react';
import {
  type Block,
  COLORS,
  hourIST,
  clockTimeLabel,
  minutesLabel,
} from '@/lib/planner';
import type { Theme } from '@/lib/theme';
const TAU = Math.PI * 2,
  OUTER = 0.355,
  INNER = 0.152;
const angle = (h: number) => (h / 24) * TAU - Math.PI / 2;

export default function ScheduleClock({
  blocks,
  onSelect,
  live = true,
  example = false,
  theme = 'grove',
}: {
  blocks: Block[];
  onSelect: (block: Block) => void;
  live?: boolean;
  example?: boolean;
  theme?: Theme;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [detail, setDetail] = useState<Block | null>(null);
  const visibleDetail = blocks.find((block) => block.id === detail?.id);
  useEffect(() => {
    const canvas = ref.current,
      g = canvas?.getContext('2d');
    if (!canvas || !g) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let size = canvas.clientWidth || 560,
      frame = 0,
      lastFrame = 0;
    // Resolve CSS tokens (including color-mix) to colors Canvas understands.
    const probe = document.createElement('span');
    probe.hidden = true;
    canvas.parentElement!.appendChild(probe);
    const color = (token: string) => {
      probe.style.color = `var(--${token})`;
      return getComputedStyle(probe).color;
    };
    const palette = {
      disc: color('clock-background'),
      face: color('clock-face'),
      center: color('clock-center'),
      border: color('clock-border'),
      ticks: color('clock-ticks'),
      labels: color('clock-labels'),
      text: color('text-primary'),
      muted: color('text-secondary'),
      now: color('current-time-indicator'),
      blocks: COLORS.map((_, i) => ({
        fill: color(`block-${i}-fill`),
        line: color(`block-${i}-line`),
        text: color(`block-${i}-text`),
      })),
    };
    probe.remove();
    const resize = () => {
      size = canvas.clientWidth || 560;
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
      lastFrame = 0;
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const draw = (stamp: number) => {
      frame = requestAnimationFrame(draw);
      if (lastFrame && stamp - lastFrame < 1000) return;
      lastFrame = stamp;
      const hour = hourIST(Date.now()),
        cx = size / 2,
        cy = size / 2;
      const outer = size * OUTER,
        inner = size * INNER,
        label = size * 0.254;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      g.beginPath();
      g.arc(cx, cy, size * 0.485, 0, TAU);
      g.fillStyle = palette.disc;
      g.fill();
      g.beginPath();
      g.arc(cx, cy, outer, 0, TAU);
      g.fillStyle = palette.face;
      g.fill();
      for (const block of blocks) {
        const colors = palette.blocks[block.color],
          active = live && !example && hour >= block.s && hour < block.e;
        g.save();
        g.globalAlpha = example ? 0.58 : 1;
        g.beginPath();
        g.arc(cx, cy, outer, angle(block.s), angle(block.e));
        g.arc(cx, cy, inner, angle(block.e), angle(block.s), true);
        g.closePath();
        g.fillStyle = colors.fill;
        g.fill();
        g.strokeStyle = active ? palette.now : colors.line;
        g.lineWidth = active ? 1.8 : 1;
        g.stroke();
        g.restore();
      }
      for (const r of [inner, outer]) {
        g.beginPath();
        g.arc(cx, cy, r, 0, TAU);
        g.strokeStyle = palette.border;
        g.lineWidth = 0.8;
        g.stroke();
      }
      for (const block of blocks) {
        const arc = ((block.e - block.s) / 24) * TAU * label;
        if (arc < 14) continue;
        const a = angle((block.s + block.e) / 2),
          font = Math.max(10, Math.min(14, size * 0.023));
        const maxWidth = (outer - inner) * 0.87;
        g.save();
        g.translate(cx + label * Math.cos(a), cy + label * Math.sin(a));
        g.rotate(a + (Math.cos(a) < 0 ? Math.PI : 0));
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.font = `500 ${font}px Arial`;
        const fit = (text: string) => {
          if (g.measureText(text).width <= maxWidth) return text;
          while (text.length > 1 && g.measureText(text + '…').width > maxWidth)
            text = text.slice(0, -1);
          return text + '…';
        };
        const roomy = arc > font * 4,
          words = block.title.split(' '),
          lines: string[] = [];
        let line = '';
        for (const word of words) {
          if (
            line &&
            g.measureText(`${line} ${word}`).width > maxWidth &&
            roomy &&
            !lines.length
          ) {
            lines.push(line);
            line = word;
          } else line += `${line ? ' ' : ''}${word}`;
        }
        lines.push(fit(line));
        g.fillStyle = palette.blocks[block.color].text;
        // Fade the segment more than its text, keeping examples readable.
        g.globalAlpha = example ? 0.95 : 1;
        const range = `${clockTimeLabel(block.s)} – ${clockTimeLabel(block.e)}`,
          smallFont = Math.max(9, font - 2);
        const hasTime = arc > (lines.length + 2) * font && size >= 420;
        const top =
          (-(lines.length - 1) * font) / 2 - (hasTime ? smallFont : 0);
        lines.forEach((text, i) => g.fillText(text, 0, top + i * font * 1.2));
        if (hasTime) {
          g.font = `400 ${smallFont}px Arial`;
          const y = top + lines.length * font * 1.2 + 2;
          if (g.measureText(range).width <= maxWidth) g.fillText(range, 0, y);
          else {
            g.fillText(`${clockTimeLabel(block.s)} –`, 0, y);
            g.fillText(clockTimeLabel(block.e), 0, y + smallFont * 1.2);
          }
        }
        g.restore();
      }
      for (let h = 0; h < 24; h++) {
        const a = angle(h),
          major = h % 3 === 0,
          r = outer + size * 0.014,
          len = size * (major ? 0.018 : 0.008);
        g.beginPath();
        g.moveTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
        g.lineTo(cx + (r + len) * Math.cos(a), cy + (r + len) * Math.sin(a));
        g.strokeStyle = major ? palette.labels : palette.ticks;
        g.lineWidth = major ? 1.4 : 0.8;
        g.stroke();
        if (major) {
          g.font = `500 ${Math.max(11, Math.min(15, size * 0.025))}px Arial`;
          g.fillStyle = palette.labels;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(
            `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`,
            cx + size * 0.432 * Math.cos(a),
            cy + size * 0.432 * Math.sin(a),
          );
        }
      }
      g.beginPath();
      g.arc(cx, cy, inner - size * 0.012, 0, TAU);
      g.fillStyle = palette.center;
      g.fill();
      g.strokeStyle = palette.border;
      g.lineWidth = 0.7;
      g.stroke();
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = palette.muted;
      g.font = `500 ${Math.max(8, size * 0.017)}px Arial`;
      g.fillText(live ? 'RIGHT NOW' : 'DAY PREVIEW', cx, cy - size * 0.036);
      g.fillStyle = palette.text;
      g.font = `500 ${Math.max(13, size * 0.033)}px Arial`;
      g.fillText(
        live ? clockTimeLabel(Math.floor(hour * 60) / 60) : '24 hours',
        cx,
        cy,
      );
      g.fillStyle = palette.muted;
      g.font = `400 ${Math.max(8, size * 0.017)}px Arial`;
      g.fillText('IST', cx, cy + size * 0.034);
      if (live) {
        const a = angle(hour),
          r = outer + size * 0.004;
        g.save();
        g.strokeStyle = palette.now;
        g.fillStyle = palette.now;
        g.globalAlpha = 0.65;
        g.lineWidth = 1.3;
        g.beginPath();
        g.moveTo(cx + inner * Math.cos(a), cy + inner * Math.sin(a));
        g.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
        g.stroke();
        g.globalAlpha = 1;
        g.beginPath();
        g.arc(
          cx + r * Math.cos(a),
          cy + r * Math.sin(a),
          Math.max(3, size * 0.007),
          0,
          TAU,
        );
        g.fill();
        g.restore();
      }
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [blocks, live, example, theme]);
  const hit = (
    e:
      | React.PointerEvent<HTMLCanvasElement>
      | React.MouseEvent<HTMLCanvasElement>,
  ) => {
    const rect = e.currentTarget.getBoundingClientRect(),
      x = e.clientX - rect.left - rect.width / 2,
      y = e.clientY - rect.top - rect.height / 2;
    const r = Math.hypot(x, y);
    if (r < rect.width * INNER || r > rect.width * OUTER) return null;
    const h = (((Math.atan2(y, x) + Math.PI / 2 + TAU) % TAU) / TAU) * 24;
    return blocks.find((b) => h >= b.s && h < b.e) || null;
  };
  return (
    <>
      <canvas
        ref={ref}
        className="schedule-clock"
        role="img"
        aria-label={`${example ? 'Unsaved example' : 'Planner'}: 24 hours clockwise, midnight at the top, noon at the bottom. AM on the right, PM on the left. ${live ? 'A line and dot mark the current IST time.' : 'Preview: no current-time marker.'} ${blocks.map((b) => `${b.title}, ${clockTimeLabel(b.s)} to ${clockTimeLabel(b.e)}`).join('; ')}. Use the day plan for keyboard controls.`}
        onPointerMove={(e) => setDetail(hit(e))}
        onPointerLeave={() => setDetail(null)}
        onClick={(e) => {
          const block = hit(e);
          setDetail(block);
          if (block && !example) onSelect(block);
        }}
      />
      {visibleDetail && (
        <div className="clock-detail" role="status">
          <strong>
            {visibleDetail.title}
            {example && <small>Example</small>}
          </strong>
          <span>
            {clockTimeLabel(visibleDetail.s)} –{' '}
            {clockTimeLabel(visibleDetail.e)} ·{' '}
            {minutesLabel((visibleDetail.e - visibleDetail.s) * 60)}
          </span>
        </div>
      )}
    </>
  );
}
