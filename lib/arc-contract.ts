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
export const arcLead = (c: CoachContext) =>
  c.tasks.find((t) => t.id === c.priorities[0]?.taskId) ??
  [...c.tasks].sort(
    (a, b) =>
      a.due.localeCompare(b.due) ||
      { high: 0, medium: 1, low: 2 }[a.priority] -
        { high: 0, medium: 1, low: 2 }[b.priority],
  )[0];
export function arcConflicts(c: CoachContext, events: ArcCalendarEvent[]) {
  const midnight = Date.parse(c.date + 'T00:00:00+05:30');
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
      const start =
        (Date.parse(e.start + (e.allDay ? 'T00:00:00+05:30' : '')) - midnight) /
        60000;
      const end =
        (Date.parse(e.end + (e.allDay ? 'T00:00:00+05:30' : '')) - midnight) /
        60000;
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
) {
  const midnight = Date.parse(c.date + 'T00:00:00+05:30'),
    weekday = new Date(c.date + 'T12:00:00Z').getUTCDay();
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
      const start = Date.parse(e.start + (e.allDay ? 'T00:00:00+05:30' : '')),
        end = Date.parse(e.end + (e.allDay ? 'T00:00:00+05:30' : ''));
      if (end > midnight && start < midnight + 86400000)
        busy.push([
          Math.max(0, Math.floor((start - midnight) / 60000)),
          Math.min(1440, Math.ceil((end - midnight) / 60000)),
        ]);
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
