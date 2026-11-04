// Shared, dependency-free wire contracts. Never put credentials or a full planner here.
import type { CoachContext } from './local-ai-contract';
export type ArcTask = {
  id: string;
  title: string;
  due: string;
  subject: string;
  priority: 'high' | 'medium' | 'low';
  done: boolean;
};
export type ArcAction = {
  id: string;
  runId: string;
  kind: 'reschedule' | 'create' | 'priority' | 'reserve';
  reservation?: { id: string; date: string; start: number; end: number };
  revision: number;
  expiresAt: number;
  before: ArcTask | null;
  after: ArcTask;
  reason: string;
  sources: string[];
};
export type ArcReceipt = {
  id: string;
  runId: string;
  kind: ArcAction['kind'];
  before: ArcTask | null;
  after: ArcTask;
  revision: number;
  at: string;
  status: 'committed' | 'undone';
  reservation?: ArcAction['reservation'];
  inheritedDay?: boolean;
};
export type ArcMemory = {
  version: 1;
  records: {
    id: string;
    kind:
      | 'goal'
      | 'project'
      | 'preference'
      | 'decision'
      | 'progress'
      | 'learning'
      | 'milestone'
      | 'commitment'
      | 'context';
    share?: boolean;
    text: string;
    status: 'confirmed' | 'external' | 'inference';
    source: {
      kind: 'user' | 'chatgpt-summary' | 'synthetic';
      reference: string;
      importedAt: string;
    };
    updatedAt: string;
  }[];
};
export type ArcCalendarEvent = {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  busy: boolean;
  source: 'synthetic' | 'google';
};
export type ArcSnapshot = {
  version: 1;
  accountId: string;
  revision: number;
  capturedAt: number;
  nonce: string;
  context: CoachContext;
  actions: ArcReceipt[];
  memory?: ArcMemory;
};
export type ArcTrace = {
  tool: string;
  state: 'started' | 'completed' | 'failed';
  milliseconds: number;
  count?: number;
};
export type ArcBriefing = {
  runId: string;
  conversationId: string;
  state: 'awaiting-review';
  text: string;
  priority: { taskId: string; title: string; reason: string };
  slot: { id: string; start: number; end: number } | null;
  calendar: ArcCalendarEvent[];
  calendarSource: 'synthetic' | 'google' | 'none';
  memoryCount: number;
  action: ArcAction | null;
  trace: ArcTrace[];
  model: string;
  capturedAt: number;
  memoryUsed?: ArcMemory['records'];
  conflicts?: { title: string; event: string }[];
};
export const arcObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
export const arcKeys = (
  v: unknown,
  names: string[],
): v is Record<string, unknown> =>
  arcObject(v) &&
  Object.keys(v).length === names.length &&
  names.every((k) => Object.hasOwn(v, k));
export const arcString = (v: unknown, max = 200): v is string =>
  typeof v === 'string' &&
  v.length <= max &&
  !Array.from(v).some(
    (c) => c.charCodeAt(0) < 32 && !['\t', '\n', '\r'].includes(c),
  );
export const arcId = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(v);
export const arcDate = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
const stamp = (v: unknown) =>
  arcString(v, 40) &&
  /^\d{4}-\d\d-\d\dT/.test(v) &&
  Number.isFinite(Date.parse(v));
const integer = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
export function validArcTask(v: unknown): v is ArcTask {
  return (
    arcKeys(v, ['id', 'title', 'due', 'subject', 'priority', 'done']) &&
    arcString(v.id, 80) &&
    !!v.id &&
    arcString(v.title) &&
    !!v.title.trim() &&
    arcDate(v.due) &&
    arcString(v.subject, 60) &&
    ['high', 'medium', 'low'].includes(String(v.priority)) &&
    typeof v.done === 'boolean'
  );
}
export function validArcAction(v: unknown): v is ArcAction {
  return (
    arcKeys(v, [
      'id',
      'runId',
      'kind',
      'revision',
      'expiresAt',
      'before',
      'after',
      'reason',
      'sources',
      ...(arcObject(v) && Object.hasOwn(v, 'reservation')
        ? ['reservation']
        : []),
    ]) &&
    arcId(v.id) &&
    arcId(v.runId) &&
    ['reschedule', 'create', 'priority', 'reserve'].includes(String(v.kind)) &&
    (v.kind === 'reserve'
      ? validArcReservation(v.reservation)
      : v.reservation === undefined) &&
    integer(v.revision) &&
    integer(v.expiresAt) &&
    (v.before === null || validArcTask(v.before)) &&
    validArcTask(v.after) &&
    !v.after.done &&
    arcString(v.reason, 300) &&
    Array.isArray(v.sources) &&
    v.sources.length <= 16 &&
    v.sources.every((s) => arcString(s, 120)) &&
    (v.kind === 'create'
      ? v.before === null
      : validArcTask(v.before) &&
        !v.before.done &&
        v.before.id === v.after.id &&
        v.before.title === v.after.title &&
        v.before.subject === v.after.subject &&
        (v.kind === 'priority'
          ? v.before.due === v.after.due &&
            v.before.priority !== v.after.priority
          : v.before.priority === v.after.priority &&
            (v.kind === 'reserve'
              ? v.before.due === v.after.due
              : v.before.due !== v.after.due)))
  );
}
export function validArcReceipts(v: unknown): v is ArcReceipt[] {
  return (
    Array.isArray(v) &&
    v.length <= 100 &&
    new Set(v.map((r) => r?.id)).size === v.length &&
    v.every(
      (r) =>
        arcKeys(r, [
          'id',
          'runId',
          'kind',
          'before',
          'after',
          'revision',
          'at',
          'status',
          ...(arcObject(r) && Object.hasOwn(r, 'reservation')
            ? ['reservation']
            : []),
          ...(arcObject(r) && Object.hasOwn(r, 'inheritedDay')
            ? ['inheritedDay']
            : []),
        ]) &&
        arcId(r.id) &&
        (r.inheritedDay === undefined ||
          (r.kind === 'reserve' && typeof r.inheritedDay === 'boolean')) &&
        arcId(r.runId) &&
        ['reschedule', 'create', 'priority', 'reserve'].includes(
          String(r.kind),
        ) &&
        (r.kind === 'reserve'
          ? validArcReservation(r.reservation)
          : r.reservation === undefined) &&
        (r.before === null || validArcTask(r.before)) &&
        validArcTask(r.after) &&
        integer(r.revision) &&
        stamp(r.at) &&
        ['committed', 'undone'].includes(String(r.status)),
    )
  );
}
export function validArcReservation(
  v: unknown,
): v is NonNullable<ArcAction['reservation']> {
  return (
    arcKeys(v, ['id', 'date', 'start', 'end']) &&
    arcId(v.id) &&
    arcDate(v.date) &&
    Number.isInteger(v.start) &&
    Number.isInteger(v.end) &&
    Number(v.start) >= 0 &&
    Number(v.end) <= 1440 &&
    Number(v.end) - Number(v.start) >= 5 &&
    Number(v.end) - Number(v.start) <= 180
  );
}
export function validArcMemory(v: unknown, limit = 12): v is ArcMemory {
  return (
    arcKeys(v, ['version', 'records']) &&
    v.version === 1 &&
    Array.isArray(v.records) &&
    v.records.length <= limit &&
    new Set(v.records.map((r) => r?.id)).size === v.records.length &&
    v.records.every(
      (r) =>
        arcKeys(r, [
          'id',
          'kind',
          'text',
          'status',
          'source',
          'updatedAt',
          ...(arcObject(r) && Object.hasOwn(r, 'share') ? ['share'] : []),
        ]) &&
        (r.share === undefined || typeof r.share === 'boolean') &&
        arcString(r.id, 80) &&
        !!r.id &&
        [
          'goal',
          'project',
          'preference',
          'decision',
          'progress',
          'learning',
          'milestone',
          'commitment',
          'context',
        ].includes(String(r.kind)) &&
        arcString(r.text, 240) &&
        !!r.text.trim() &&
        ['confirmed', 'external', 'inference'].includes(String(r.status)) &&
        arcKeys(r.source, ['kind', 'reference', 'importedAt']) &&
        ['user', 'chatgpt-summary', 'synthetic'].includes(
          String(r.source.kind),
        ) &&
        arcString(r.source.reference, 120) &&
        stamp(r.source.importedAt) &&
        stamp(r.updatedAt),
    )
  );
}
export type ArcState = { version: 1; actions: ArcReceipt[]; memory?: ArcMemory };
export function validArcState(v: unknown): v is ArcState {
  return (
    arcKeys(v, [
      'version',
      'actions',
      ...(arcObject(v) && Object.hasOwn(v, 'memory') ? ['memory'] : []),
    ]) &&
    v.version === 1 &&
    validArcReceipts(v.actions) &&
    (v.memory === undefined || validArcMemory(v.memory, 100))
  );
}
// Controlled recovery for a damaged ARC subtree: keep every individually valid
// receipt and memory record, drop only malformed or duplicate ones. Without this,
// one corrupt record would make every later planner save fail validation.
export function repairArcState(v: unknown): ArcState {
  const o = arcObject(v) ? v : {};
  const unique = <T extends { id?: unknown }>(items: T[]) => {
    const seen = new Set<unknown>();
    return items.filter((x) => !seen.has(x.id) && !!seen.add(x.id));
  };
  const actions = unique(
    (Array.isArray(o.actions) ? o.actions : []).filter((r) =>
      validArcReceipts([r]),
    ) as ArcReceipt[],
  ).slice(-100);
  const records = unique(
    (arcObject(o.memory) && Array.isArray(o.memory.records)
      ? o.memory.records
      : []
    ).filter((r) =>
      validArcMemory({ version: 1, records: [r] }, 1),
    ) as ArcMemory['records'],
  ).slice(-100);
  return {
    version: 1,
    actions,
    ...(o.memory !== undefined
      ? { memory: { version: 1 as const, records } }
      : {}),
  };
}
export function validArcCalendar(v: unknown): v is ArcCalendarEvent[] {
  return (
    Array.isArray(v) &&
    v.length <= 96 &&
    new Set(v.map((e) => e?.id)).size === v.length &&
    v.every(
      (e) =>
        arcKeys(e, [
          'id',
          'title',
          'start',
          'end',
          'allDay',
          'busy',
          'source',
        ]) &&
        arcString(e.id, 160) &&
        !!e.id &&
        arcString(e.title) &&
        (e.allDay
          ? arcDate(e.start) && arcDate(e.end)
          : stamp(e.start) &&
            stamp(e.end) &&
            /(?:Z|[+-]\d\d:\d\d)$/.test(e.start as string) &&
            /(?:Z|[+-]\d\d:\d\d)$/.test(e.end as string)) &&
        Date.parse(e.end as string) > Date.parse(e.start as string) &&
        typeof e.allDay === 'boolean' &&
        typeof e.busy === 'boolean' &&
        ['synthetic', 'google'].includes(String(e.source)),
    )
  );
}
export const nextArcDate = (date: string) =>
  new Date(Date.parse(date + 'T12:00:00Z') + 86400000)
    .toISOString()
    .slice(0, 10);
// Grove blocks are wall-clock minutes in the planner zone (CoachContext.timezone,
// currently Asia/Kolkata). External instants are converted into that zone with
// IANA rules instead of a fixed offset, so DST and other offsets stay correct.
export const ARC_PLANNER_ZONE = 'Asia/Kolkata';
const zoneFormats = new Map<string, Intl.DateTimeFormat>();
function zoneParts(ms: number, timeZone: string) {
  let format = zoneFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    zoneFormats.set(timeZone, format);
  }
  const p = Object.fromEntries(
    format.formatToParts(ms).map((x) => [x.type, x.value]),
  );
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minute: Number(p.hour) * 60 + Number(p.minute),
    utc: Date.UTC(
      Number(p.year),
      Number(p.month) - 1,
      Number(p.day),
      Number(p.hour),
      Number(p.minute),
      Number(p.second),
    ),
  };
}
export const arcZoned = (ms: number, timeZone = ARC_PLANNER_ZONE) => {
  const { date, minute } = zoneParts(ms, timeZone);
  return { date, minute };
};
// The instant of a local wall-clock minute on a planner date. A wall-clock time
// skipped by a DST change moves forward by the gap (02:30 → 03:30), like
// Temporal's "compatible" disambiguation; repeated times use the first instant.
export function arcZoneInstant(
  date: string,
  minute: number,
  timeZone = ARC_PLANNER_ZONE,
) {
  const guess = Date.parse(date + 'T00:00:00Z') + minute * 60000;
  let t = guess - (zoneParts(guess, timeZone).utc - guess);
  t = guess - (zoneParts(t, timeZone).utc - t);
  const local = zoneParts(t, timeZone);
  return local.date === date && local.minute >= minute ? t : t + 3600000;
}
export const arcZoneStart = (date: string, timeZone = ARC_PLANNER_ZONE) =>
  arcZoneInstant(date, 0, timeZone);
export const arcDayWindow = (date: string, timeZone = ARC_PLANNER_ZONE) =>
  [arcZoneStart(date, timeZone), arcZoneStart(nextArcDate(date), timeZone)] as const;
// Instant bounds of an event. All-day dates are local days; Google's end date is exclusive.
export const arcEventBounds = (
  e: ArcCalendarEvent,
  timeZone = ARC_PLANNER_ZONE,
) =>
  e.allDay
    ? ([arcZoneStart(e.start, timeZone), arcZoneStart(e.end, timeZone)] as const)
    : ([Date.parse(e.start), Date.parse(e.end)] as const);
// Wall-clock minutes [start, end) an event occupies on one planner date, or null.
export function arcEventMinutes(
  e: ArcCalendarEvent,
  date: string,
  timeZone = ARC_PLANNER_ZONE,
): [number, number] | null {
  const [w0, w1] = arcDayWindow(date, timeZone),
    [s, t] = arcEventBounds(e, timeZone);
  if (t <= w0 || s >= w1) return null;
  const start = s <= w0 ? 0 : zoneParts(s, timeZone).minute;
  let end = t >= w1 ? 1440 : zoneParts(t, timeZone).minute;
  // A repeated wall-clock hour (DST fall-back) must not shrink or invert the block.
  if (end <= start)
    end = start + Math.ceil((Math.min(t, w1) - Math.max(s, w0)) / 60000);
  return [start, Math.min(1440, end)];
}
export const arcZoneLabel = (timeZone = ARC_PLANNER_ZONE) =>
  timeZone === 'Asia/Kolkata' ? 'IST' : timeZone;
export const arcLead = (c: CoachContext) =>
  c.tasks.find((t) => t.id === c.priorities[0]?.taskId) ??
  [...c.tasks].sort(
    (a, b) =>
      a.due.localeCompare(b.due) ||
      { high: 0, medium: 1, low: 2 }[a.priority] -
        { high: 0, medium: 1, low: 2 }[b.priority],
  )[0];
export function arcConflicts(
  c: CoachContext,
  events: ArcCalendarEvent[],
  timeZone: string = c.timezone,
) {
  const occupied = [
    ...c.schedule
      .filter((b) => b.date === c.date)
      .map((b) => ({ title: b.title, start: b.start * 60, end: b.end * 60 })),
    ...c.events
      .filter((e) => e.date === c.date && e.time && e.duration)
      .map((e) => ({
        title: e.title,
        start: Number(e.time.slice(0, 2)) * 60 + Number(e.time.slice(3)),
        end:
          Number(e.time.slice(0, 2)) * 60 +
          Number(e.time.slice(3)) +
          e.duration,
      })),
  ];
  return events
    .filter((e) => e.busy)
    .flatMap((e) => {
      const minutes = arcEventMinutes(e, c.date, timeZone);
      if (!minutes) return [];
      const [start, end] = minutes;
      return occupied
        .filter((b) => b.start < end && b.end > start)
        .map((b) => ({ title: b.title, event: e.title }));
    })
    .slice(0, 12);
}
export function arcSlots(
  c: CoachContext,
  events: ArcCalendarEvent[],
  lighter = false,
  timeZone: string = c.timezone,
) {
  const weekday = new Date(c.date + 'T12:00:00Z').getUTCDay();
  const current =
    Number(c.localTime.slice(0, 2)) * 60 + Number(c.localTime.slice(3));
  const busy: [number, number][] = c.schedule
    .filter((b) => b.date === c.date)
    .map((b) => [Math.floor(b.start * 60), Math.ceil(b.end * 60)]);
  for (const e of c.events)
    if (e.date === c.date && e.time && e.duration) {
      const s = Number(e.time.slice(0, 2)) * 60 + Number(e.time.slice(3));
      busy.push([s, s + e.duration]);
    }
  for (const e of events)
    if (e.busy) {
      const minutes = arcEventMinutes(e, c.date, timeZone);
      if (minutes) busy.push(minutes);
    }
  const slots: { id: string; start: number; end: number }[] = [];
  const duration = Math.min(
    c.focusMinutes,
    lighter || c.energy === 'low' ? 25 : c.focusMinutes,
    c.preferences.dailyLimitMinutes,
    c.availableMinutes,
  );
  if (duration < 5) return slots;
  for (const a of c.availability.filter((a) => a.weekday === weekday)) {
    let segments: [number, number][] = [
      [Math.max(a.start, current + 5), a.end],
    ];
    for (const [s, e] of busy)
      segments = segments.flatMap(([x, y]) =>
        e <= x || s >= y
          ? [[x, y]]
          : [
              ...(x < s ? [[x, s] as [number, number]] : []),
              ...(e < y ? [[e, y] as [number, number]] : []),
            ],
      );
    for (const [s, e] of segments)
      if (e - s >= duration && !slots.some((x) => x.start === s))
        slots.push({ id: `slot-${s}`, start: s, end: s + duration });
  }
  const lead = arcLead(c);
  const deadlines = c.events
    .filter(
      (e) =>
        e.date === c.date &&
        e.time &&
        ['deadline', 'exam'].includes(e.kind) &&
        !!e.subject &&
        e.subject === lead?.subject,
    )
    .map((e) => Number(e.time.slice(0, 2)) * 60 + Number(e.time.slice(3)));
  const cutoff = deadlines.length ? Math.min(...deadlines) : 1440;
  return slots
    .filter((s) => s.end <= cutoff)
    .sort((a, b) => a.start - b.start)
    .slice(0, 6);
}
