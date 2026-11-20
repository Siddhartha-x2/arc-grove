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
  OUTER = 0.378,
  INNER = 0.19;
const angle = (h: number) => (h / 24) * TAU - Math.PI / 2;

// Find room for upright text, keeping its whole box inside this segment.
function labelWidth(
  x: number,
  y: number,
  height: number,
  start: number,
  end: number,
  inner: number,
  outer: number,
) {
  const fits = (width: number) => {
    if (
      Math.hypot(
        Math.max(0, Math.abs(x) - width / 2),
        Math.max(0, Math.abs(y) - height / 2),
      ) < inner
    )
      return false;
    return [-1, 0, 1].every((dx) =>
      [-1, 0, 1].every((dy) => {
        const px = x + (dx * width) / 2,
          py = y + (dy * height) / 2;
        const h = (((Math.atan2(py, px) + Math.PI / 2 + TAU) % TAU) / TAU) * 24;
        return Math.hypot(px, py) <= outer && h >= start && h <= end;
      }),
    );
  };
  let low = 0,
    high = outer * 2;
  for (let i = 0; i < 12; i++) {
    const mid = (low + high) / 2;
    if (fits(mid)) low = mid;
    else high = mid;
  }
  return low;
}

const compactTime = (hour: number) => clockTimeLabel(hour).replace(':00', '');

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
    const fontFamily = getComputedStyle(canvas).fontFamily;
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
        inner = size * INNER;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      g.beginPath();
      g.arc(cx, cy, size * 0.404, 0, TAU);
      g.fillStyle = palette.disc;
      g.fill();
      g.strokeStyle = palette.border;
      g.lineWidth = 0.6;
      g.stroke();
      // Bring back the lit rim: the brighter arc follows today's elapsed time.
      if (live) {
        const rim = size * 0.404;
        const shine = g.createLinearGradient(
          cx - rim,
          cy - rim,
          cx + rim,
          cy + rim,
        );
        shine.addColorStop(0, palette.now);
        shine.addColorStop(0.45, palette.text);
        shine.addColorStop(0.7, palette.now);
        shine.addColorStop(1, palette.border);
        g.save();
        g.beginPath();
        g.arc(cx, cy, rim, angle(0), angle(hour));
        g.lineCap = 'round';
        g.strokeStyle = palette.now;
        g.lineWidth = 5;
        g.globalAlpha = 0.2;
        g.shadowColor = palette.now;
        g.shadowBlur = 12;
        g.stroke();
        g.strokeStyle = shine;
        g.lineWidth = 1.5;
        g.globalAlpha = 0.85;
        g.shadowBlur = 5;
        g.stroke();
        g.restore();
      }
      g.beginPath();
      g.arc(cx, cy, outer, 0, TAU);
      g.fillStyle = palette.face;
      g.fill();
      for (const block of blocks) {
        const colors = palette.blocks[block.color],
          active = live && !example && hour >= block.s && hour < block.e,
          gap = Math.min(0.008, (angle(block.e) - angle(block.s)) / 5);
        g.save();
        g.globalAlpha = example ? 0.58 : 1;
        g.beginPath();
        g.arc(cx, cy, outer, angle(block.s) + gap, angle(block.e) - gap);
        g.arc(cx, cy, inner, angle(block.e) - gap, angle(block.s) + gap, true);
        g.closePath();
        g.fillStyle = colors.fill;
        g.fill();
        if (active) {
          g.strokeStyle = palette.now;
          g.lineWidth = 1;
          g.globalAlpha = 0.65;
          g.shadowColor = palette.now;
          g.shadowBlur = 8;
          g.stroke();
        }
        // A fine outer edge gives color definition without boxing in every block.
        g.beginPath();
        g.arc(cx, cy, outer - 0.6, angle(block.s) + gap, angle(block.e) - gap);
        g.globalAlpha = active ? 0.9 : example ? 0.25 : 0.4;
        g.strokeStyle = active ? palette.now : colors.text;
        g.lineWidth = active ? 2 : 1;
        g.lineCap = 'round';
        g.stroke();
        g.restore();
      }
      for (const r of [inner, outer]) {
        g.beginPath();
        g.arc(cx, cy, r, 0, TAU);
        g.strokeStyle = palette.border;
        g.lineWidth = 0.5;
        g.stroke();
      }
      // Keep the indicator behind labels so it never cuts through their text.
      if (live) {
        const a = angle(hour),
          r = outer + size * 0.009;
        g.save();
        g.strokeStyle = palette.now;
        g.fillStyle = palette.now;
        g.globalAlpha = 0.6;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(
          cx + (inner + 3) * Math.cos(a),
          cy + (inner + 3) * Math.sin(a),
        );
        g.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
        g.stroke();
        g.globalAlpha = 1;
        g.shadowColor = palette.now;
        g.shadowBlur = 12;
        g.beginPath();
        g.arc(
          cx + r * Math.cos(a),
          cy + r * Math.sin(a),
          Math.max(2.8, size * 0.0055),
          0,
          TAU,
        );
        g.fill();
        g.strokeStyle = palette.disc;
        g.lineWidth = 1.5;
        g.stroke();
        g.restore();
      }
      for (const block of blocks) {
        const duration = block.e - block.s;
        if (duration < 0.7) continue;
        const a = angle((block.s + block.e) / 2),
          font = Math.max(10.5, Math.min(13, size * 0.025)),
          lineHeight = font * 1.3;
        // A little radial adjustment gives narrow wedges room without rotating text.
        const anchor = [0.27, 0.285, 0.3, 0.315]
          .map((radius) => {
            const x = size * radius * Math.cos(a),
              y = size * radius * Math.sin(a);
            return {
              x,
              y,
              width: labelWidth(
                x,
                y,
                lineHeight * (duration >= 1.4 ? 2 : 1),
                block.s + 0.045,
                block.e - 0.045,
                inner + 6,
                outer - 7,
              ),
            };
          })
          .reduce((best, candidate) =>
            candidate.width > best.width ? candidate : best,
          );
        const { x, y } = anchor;
        g.save();
        g.translate(cx + x, cy + y);
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.font = `500 ${font}px ${fontFamily}`;
        const widthFor = (lines: number) =>
          labelWidth(
            x,
            y,
            lines * lineHeight,
            block.s + 0.045,
            block.e - 0.045,
            inner + 6,
            outer - 7,
          );
        const fit = (text: string, width: number) => {
          if (g.measureText(text).width <= width) return text;
          while (text.length > 0 && g.measureText(text + '…').width > width)
            text = text.slice(0, -1);
          return text.length >= 3 ? text.trimEnd() + '…' : '';
        };
        let lines = [fit(block.title, widthFor(1))];
        // Medium blocks may wrap once. Narrow blocks get a short, single label.
        const twoLineWidth = widthFor(2);
        if (
          duration >= 1.4 &&
          twoLineWidth >= 32 &&
          g.measureText(block.title).width > twoLineWidth
        ) {
          const words = block.title.trim().split(/\s+/);
          for (let i = 1; i < words.length; i++) {
            const first = words.slice(0, i).join(' '),
              second = words.slice(i).join(' ');
            if (
              g.measureText(first).width <= twoLineWidth &&
              g.measureText(second).width <= twoLineWidth
            ) {
              lines = [first, second];
              break;
            }
          }
        }
        let range = '';
        if (duration >= 3 && lines[0]) {
          const start = compactTime(block.s),
            end = compactTime(block.e);
          const samePeriod = start.slice(-2) === end.slice(-2);
          const candidate = `${samePeriod ? start.slice(0, -3) : start}–${end}`;
          const width = widthFor(lines.length + 1);
          if (lines.every((line) => g.measureText(line).width <= width)) {
            g.font = `400 ${Math.max(9, font - 2)}px ${fontFamily}`;
            if (g.measureText(candidate).width <= width) range = candidate;
          }
        }
        g.font = `500 ${font}px ${fontFamily}`;
        g.fillStyle = palette.blocks[block.color].text;
        // Fade the segment more than its text, keeping examples readable.
        g.globalAlpha = example ? 0.95 : 1;
        const top = (-(lines.length - (range ? 0 : 1)) * lineHeight) / 2;
        lines.forEach((text, i) => g.fillText(text, 0, top + i * lineHeight));
        if (range) {
          g.font = `400 ${Math.max(9, font - 2)}px ${fontFamily}`;
          g.fillText(range, 0, top + lines.length * lineHeight);
        }
        g.restore();
      }
      for (let h = 0; h < 24; h++) {
        const a = angle(h),
          major = h % 3 === 0,
          r = outer + size * 0.014,
          len = size * (major ? 0.017 : 0.007);
        g.beginPath();
        g.moveTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
        g.lineTo(cx + (r + len) * Math.cos(a), cy + (r + len) * Math.sin(a));
        g.strokeStyle = major ? palette.labels : palette.ticks;
        g.lineWidth = major ? 1 : 0.7;
        g.stroke();
        if (major) {
          g.font = `400 ${Math.max(10, Math.min(12, size * 0.024))}px ${fontFamily}`;
          g.fillStyle = palette.labels;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(
            `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`,
            cx + size * 0.45 * Math.cos(a),
            cy + size * 0.45 * Math.sin(a),
          );
        }
      }
      g.beginPath();
      g.arc(cx, cy, inner - size * 0.017, 0, TAU);
      g.fillStyle = palette.center;
      g.fill();
      g.strokeStyle = palette.border;
      g.lineWidth = 0.6;
      g.stroke();
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = palette.muted;
      g.font = `500 ${Math.max(8, Math.min(10, size * 0.019))}px ${fontFamily}`;
      g.letterSpacing = '1.6px';
      g.fillText(live ? 'RIGHT NOW' : 'YOUR DAY', cx, cy - size * 0.064);
      g.letterSpacing = '0px';
      g.fillStyle = palette.text;
      g.font = `300 ${size * 0.103}px ${fontFamily}`;
      const time = clockTimeLabel(Math.floor(hour * 60) / 60).split(' ');
      g.fillText(live ? time[0] : '24', cx, cy);
      g.fillStyle = palette.muted;
      g.font = `400 ${Math.max(9, Math.min(11, size * 0.02))}px ${fontFamily}`;
      g.fillText(
        live ? `${time[1]} · IST` : 'hours · IST',
        cx,
        cy + size * 0.064,
      );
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
        style={{ cursor: visibleDetail && !example ? 'pointer' : 'default' }}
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
          <span className="clock-detail-category">
            <i style={{ background: COLORS[visibleDetail.color].text }} />
            {COLORS[visibleDetail.color].name}
          </span>
        </div>
      )}
    </>
  );
}
