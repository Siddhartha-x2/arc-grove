import { blockError, type Block, type PlannerState } from './planner';
import { validAcademy, validStudyLink } from './academy-validation';
import { isTheme } from './theme';
import { arcKeys, validArcReceipts, validArcMemory } from './arc-contract';
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number) =>
  typeof v === 'string' && v.length <= max;
const num = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
export const validDate = (v: unknown) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
function validBlocks(v: unknown): boolean {
  if (!Array.isArray(v) || v.length > 96) return false;
  if (new Set(v.map((x) => x?.id)).size !== v.length) return false;
  return v.every(
    (x) =>
      record(x) &&
      str(x.id, 80) &&
      str(x.title, 100) &&
      (x.taskId === undefined || str(x.taskId, 80)) &&
      !!x.title &&
      num(x.s, 0, 24) &&
      num(x.e, 0, 24) &&
      num(x.color, 0, 9) &&
      Number.isInteger(x.color) &&
      !blockError(x as Block, v as Block[]),
  );
}
export function validPlanningPreferences(v: unknown): boolean {
  if (
    !record(v) ||
    !Array.isArray(v.availability) ||
    v.availability.length > 7 ||
    !Array.isArray(v.goals) ||
    v.goals.length > 30
  )
    return false;
  if (
    !v.availability.every(
      (a) =>
        record(a) &&
        Number.isInteger(a.weekday) &&
        num(a.weekday, 0, 6) &&
        Number.isInteger(a.start) &&
        num(a.start, 0, 1439) &&
        Number.isInteger(a.end) &&
        num(a.end, 1, 1440) &&
        (a.end as number) > (a.start as number),
    ) ||
    new Set(v.availability.map((a) => a.weekday)).size !== v.availability.length
  )
    return false;
  if (
    !num(v.sessionMinutes, 15, 120) ||
    !Number.isInteger(v.sessionMinutes) ||
    !num(v.breakMinutes, 0, 30) ||
    !Number.isInteger(v.breakMinutes) ||
    !num(v.dailyLimitMinutes, 15, 480) ||
    !Number.isInteger(v.dailyLimitMinutes) ||
    !['november', 'always', 'off'].includes(v.examPriority as string) ||
    (v.postExamDate !== '' && !validDate(v.postExamDate))
  )
    return false;
  if (
    !v.goals.every(
      (g) =>
        record(g) &&
        str(g.id, 40) &&
        !!g.id &&
        str(g.title, 100) &&
        !!(g.title as string).trim() &&
        str(g.subject, 60) &&
        ['college', 'dsa', 'ai', 'projects'].includes(g.category as string) &&
        Number.isInteger(g.weeklySessions) &&
        num(g.weeklySessions, 1, 7),
    )
  )
    return false;
  return (
    new Set(v.goals.map((g) => g.id)).size === v.goals.length &&
    new Set(
      v.goals.map(
        (g) =>
          `${g.title.trim().toLowerCase()}:${g.subject.trim().toLowerCase()}`,
      ),
    ).size === v.goals.length
  );
}
export function validState(v: unknown): v is PlannerState {
  if(record(v) && v.arc !== undefined && (!arcKeys(v.arc,['version','actions', ...(record(v.arc) && Object.hasOwn(v.arc,'memory') ? ['memory'] : [])]) || v.arc.version!==1 || !validArcReceipts(v.arc.actions) || (v.arc.memory !== undefined && !validArcMemory(v.arc.memory,100)))) return false;
  if (record(v) && v.dailyPilot !== undefined) {
    const p = v.dailyPilot;
    if (
      record(p) &&
      p.preferences !== undefined &&
      !validPlanningPreferences(p.preferences)
    )
      return false;
    if (
      !record(p) ||
      typeof p.examMode !== 'boolean' ||
      (p.examOverride !== undefined && typeof p.examOverride !== 'boolean') ||
      !Array.isArray(p.checkins) ||
      p.checkins.length > 730 ||
      !Array.isArray(p.history) ||
      p.history.length > 1000
    )
      return false;
    if (
      !p.checkins.every(
        (c) =>
          record(c) &&
          validDate(c.date) &&
          ['low', 'steady', 'high'].includes(c.energy as string) &&
          str(c.note, 500),
      ) ||
      new Set(p.checkins.map((c) => c.date)).size !== p.checkins.length
    )
      return false;
    if (
      !p.history.every(
        (h) =>
          record(h) &&
          str(h.taskId, 80) &&
          str(h.title, 200) &&
          validDate(h.date) &&
          validDate(h.from) &&
          validDate(h.to) &&
          ['completed', 'reopened', 'postponed'].includes(h.action as string),
      )
    )
      return false;
  }
  if (
    !record(v) ||
    (v.theme !== undefined && !isTheme(v.theme)) ||
    !['recovery', 'exam'].includes(v.routine as string) ||
    !record(v.routines) ||
    !validBlocks(v.routines.recovery) ||
    !validBlocks(v.routines.exam) ||
    !record(v.days) ||
    Object.keys(v.days).length > 730
  )
    return false;
  if (!Object.entries(v.days).every(([k, x]) => validDate(k) && validBlocks(x)))
    return false;
  if (!validAcademy(v.academy)) return false;
  const academy = v.academy;
  if (
    !Array.isArray(v.tasks) ||
    v.tasks.length > 2000 ||
    !v.tasks.every(
      (t) =>
        record(t) &&
        str(t.id, 80) &&
        str(t.title, 200) &&
        !!t.title &&
        str(t.subject, 60) &&
        validDate(t.due) &&
        ['high', 'medium', 'low'].includes(t.priority as string) &&
        typeof t.done === 'boolean' &&
        (t.completedAt === undefined || validDate(t.completedAt)),
    )
  )
    return false;
  if (new Set(v.tasks.map((t) => t.id)).size !== v.tasks.length) return false;
  if (
    !Array.isArray(v.sessions) ||
    v.sessions.length > 10000 ||
    !v.sessions.every(
      (s) =>
        record(s) &&
        str(s.id, 80) &&
        validDate(s.date) &&
        num(s.minutes, 1, 720) &&
        str(s.task, 200) &&
        validStudyLink(s, academy),
    )
  )
    return false;
  if (new Set(v.sessions.map((s) => s.id)).size !== v.sessions.length)
    return false;
  if (
    !num(v.goal, 15, 720) ||
    !num(v.focusMinutes, 1, 180) ||
    !Number.isInteger(v.focusMinutes) ||
    !str(v.notes, 10000)
  )
    return false;
  const t = v.timer;
  return (
    t === null ||
    (record(t) &&
      str(t.id, 80) &&
      ['focus', 'short', 'long'].includes(t.mode as string) &&
      num(t.duration, 60, 10800) &&
      num(t.remaining, 0, t.duration as number) &&
      (t.end === null || num(t.end, 0, 9e15)) &&
      str(t.task, 200) &&
      validStudyLink(t, academy))
  );
}
