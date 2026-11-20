import { type Academy, SEMESTERS, MARK_TYPES, STUDY_TYPES } from './academy';
const obj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number) =>
  typeof v === 'string' && v.length <= max;
const title = (v: unknown, max: number) =>
  text(v, max) && !!(v as string).trim();
const number = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const date = (v: unknown) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
const rows = (
  v: unknown,
  max: number,
  valid: (r: Record<string, unknown>) => boolean,
) =>
  Array.isArray(v) &&
  v.length <= max &&
  v.every((r) => obj(r) && title(r.id, 80) && valid(r)) &&
  new Set(v.map((r) => r.id)).size === v.length;
export function validAcademy(v: unknown): v is Academy {
  if (!obj(v) || !obj(v.profile)) return false;
  const p = v.profile;
  if (
    !text(p.name, 100) ||
    !text(p.roll, 60) ||
    !text(p.department, 100) ||
    !SEMESTERS.includes(p.semester as string) ||
    !text(p.year, 40) ||
    !number(p.attendanceTarget, 1, 99)
  )
    return false;
  if (
    !rows(
      v.subjects,
      100,
      (s) =>
        title(s.name, 100) &&
        text(s.code, 40) &&
        SEMESTERS.includes(s.semester as string) &&
        number(s.credits, 0, 30) &&
        number(s.color, 0, 9) &&
        Number.isInteger(s.color) &&
        rows(
          s.topics,
          150,
          (t) =>
            title(t.title, 200) &&
            number(t.weight, 0.01, 1000) &&
            ['new', 'learning', 'done'].includes(t.status as string),
        ),
    )
  )
    return false;
  const a = v as unknown as Academy;
  const ref = (r: Record<string, unknown>, required = false) => {
    if (!text(r.subjectId, 80) || (required && !r.subjectId)) return false;
    const subject = a.subjects.find((s) => s.id === r.subjectId);
    if (r.subjectId && !subject) return false;
    return (
      r.topicId === undefined ||
      (text(r.topicId, 80) &&
        (!r.topicId || !!subject?.topics.some((t) => t.id === r.topicId)))
    );
  };
  if (
    !rows(
      v.goals,
      1000,
      (g) =>
        title(g.title, 200) &&
        date(g.start) &&
        date(g.due) &&
        (g.due as string) >= (g.start as string) &&
        ['daily', 'weekly', 'monthly', 'long-term'].includes(
          g.horizon as string,
        ) &&
        number(g.target, 1, 1e6) &&
        number(g.current, 0, g.target as number) &&
        text(g.unit, 50) &&
        ref(g) &&
        (g.completedAt === undefined ||
          (date(g.completedAt) && g.current === g.target)),
    )
  )
    return false;
  if (
    !rows(
      v.attendance,
      10000,
      (r) => date(r.date) && ref(r, true) && typeof r.present === 'boolean',
    )
  )
    return false;
  if (
    new Set(a.attendance.map((r) => `${r.subjectId}/${r.date}`)).size !==
    a.attendance.length
  )
    return false;
  if (
    !rows(
      v.marks,
      2000,
      (m) =>
        date(m.date) &&
        ref(m, true) &&
        title(m.title, 150) &&
        MARK_TYPES.includes(m.type as string) &&
        number(m.maximum, 1, 10000) &&
        number(m.obtained, 0, m.maximum as number),
    )
  )
    return false;
  if (
    !rows(
      v.events,
      2000,
      (e) =>
        title(e.title, 150) &&
        date(e.date) &&
        date(e.endDate) &&
        (e.endDate as string) >= (e.date as string) &&
        ['exam', 'class', 'deadline', 'holiday', 'event'].includes(
          e.kind as string,
        ) &&
        ref(e) &&
        text(e.time, 5) &&
        (!e.time || /^([01]\d|2[0-3]):[0-5]\d$/.test(e.time as string)) &&
        number(e.duration, 0, 1440) &&
        text(e.location, 100) &&
        text(e.notes, 2000),
    )
  )
    return false;
  if (
    !rows(
      v.wellbeing,
      2000,
      (w) =>
        date(w.date) &&
        (w.sleep === null || number(w.sleep, 0, 24)) &&
        (w.exercise === null || number(w.exercise, 0, 1440)) &&
        text(w.exerciseType, 80) &&
        (w.water === null || number(w.water, 0, 100)) &&
        (w.steps === null || number(w.steps, 0, 200000)) &&
        (w.weight === null || number(w.weight, 1, 500)) &&
        (w.mood === null ||
          (number(w.mood, 1, 5) && Number.isInteger(w.mood))) &&
        text(w.notes, 2000),
    )
  )
    return false;
  return new Set(a.wellbeing.map((w) => w.date)).size === a.wellbeing.length;
}
export function validStudyLink(r: Record<string, unknown>, a: Academy) {
  if (r.subjectId !== undefined && !text(r.subjectId, 80)) return false;
  if (r.topicId !== undefined && !text(r.topicId, 80)) return false;
  const s = a.subjects.find((s) => s.id === r.subjectId);
  if (r.subjectId && !s) return false;
  if (r.topicId && !s?.topics.some((t) => t.id === r.topicId)) return false;
  return (
    (r.studyType === undefined ||
      STUDY_TYPES.includes(r.studyType as string)) &&
    (r.difficulty === undefined ||
      ['Easy', 'Medium', 'Hard'].includes(r.difficulty as string)) &&
    (r.notes === undefined || text(r.notes, 2000)) &&
    (r.source === undefined || ['timer', 'manual'].includes(r.source as string))
  );
}
