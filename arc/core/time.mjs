// Time-zone helpers for ARC. Ported from Grove's tested lib/arc-contract.ts so
// ARC owns them: wall-clock minutes in a given IANA zone, DST-safe day windows
// and event clipping, and free-window search.
const formats = new Map();
function parts(ms, timeZone) {
  let f = formats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formats.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minute: Number(p.hour) * 60 + Number(p.minute),
    utc: Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second),
  };
}
export const validZone = (timeZone) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
};
export const zoned = (ms, timeZone) => {
  const { date, minute } = parts(ms, timeZone);
  return { date, minute };
};
export const nextDate = (date, n = 1) =>
  new Date(Date.parse(date + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
// Instant of a local wall-clock minute; a time skipped by DST moves forward by the gap.
export function zoneInstant(date, minute, timeZone) {
  const guess = Date.parse(date + 'T00:00:00Z') + minute * 60000;
  let t = guess - (parts(guess, timeZone).utc - guess);
  t = guess - (parts(t, timeZone).utc - t);
  const local = parts(t, timeZone);
  return local.date === date && local.minute >= minute ? t : t + 3600000;
}
export const dayWindow = (date, timeZone) => [
  zoneInstant(date, 0, timeZone),
  zoneInstant(nextDate(date), 0, timeZone),
];
// Event: { start, end, allDay } with RFC3339 instants or all-day dates (end exclusive).
export const eventBounds = (e, timeZone) =>
  e.allDay
    ? [zoneInstant(e.start, 0, timeZone), zoneInstant(e.end, 0, timeZone)]
    : [Date.parse(e.start), Date.parse(e.end)];
export function eventMinutes(e, date, timeZone) {
  const [w0, w1] = dayWindow(date, timeZone),
    [s, t] = eventBounds(e, timeZone);
  if (t <= w0 || s >= w1) return null;
  const start = s <= w0 ? 0 : parts(s, timeZone).minute;
  let end = t >= w1 ? 1440 : parts(t, timeZone).minute;
  if (end <= start) end = start + Math.ceil((Math.min(t, w1) - Math.max(s, w0)) / 60000);
  return [start, Math.min(1440, end)];
}
// Free windows inside [from, to) after removing busy intervals (all minutes).
export function freeWindows(from, to, busy) {
  let segments = from < to ? [[from, to]] : [];
  for (const [s, e] of busy)
    segments = segments.flatMap(([x, y]) =>
      e <= x || s >= y
        ? [[x, y]]
        : [...(x < s ? [[x, s]] : []), ...(e < y ? [[e, y]] : [])],
    );
  return segments;
}
export const clock = (m) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const zoneLabel = (timeZone) => (timeZone === 'Asia/Kolkata' ? 'IST' : timeZone);
