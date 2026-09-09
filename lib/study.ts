import {
  shiftDate,
  minutesLabel,
  type PlannerState,
  type Session,
} from './planner';
import { type Subject, type StudyGoal, type Attendance } from './academy';

export function subjectProgress(subject: Subject) {
  const total = subject.topics.reduce((n, t) => n + t.weight, 0);
  if (!total) return 0;
  return Math.round(
    (subject.topics.reduce(
      (n, t) =>
        n +
        t.weight *
          (t.status === 'done' ? 1 : t.status === 'learning' ? 0.5 : 0),
      0,
    ) /
      total) *
      100,
  );
}
export function semesterProgress(subjects: Subject[]) {
  const weights = subjects.reduce((n, s) => n + (s.credits || 1), 0);
  return weights
    ? Math.round(
        subjects.reduce(
          (n, s) => n + subjectProgress(s) * (s.credits || 1),
          0,
        ) / weights,
      )
    : 0;
}
export function attendanceStats(records: Attendance[], target = 75) {
  const held = records.length,
    present = records.filter((r) => r.present).length,
    ratio = target / 100;
  return {
    held,
    present,
    percent: held ? (present / held) * 100 : null,
    needed: held
      ? Math.max(0, Math.ceil((ratio * held - present) / (1 - ratio) - 1e-9))
      : 0,
    canMiss: held ? Math.max(0, Math.floor(present / ratio - held + 1e-9)) : 0,
  };
}
export function goalStatus(goal: StudyGoal, today: string) {
  if (goal.current >= goal.target) return 'Complete';
  if (goal.due < today) return 'Overdue';
  if (goal.start > today) return 'Upcoming';
  const day = 86400000,
    start = Date.parse(goal.start),
    end = Date.parse(goal.due) + day;
  const elapsed = Math.min(
    1,
    Math.max(0, (Date.parse(today) - start) / (end - start)),
  );
  const progress = goal.current / goal.target;
  return progress + 0.1 >= elapsed
    ? 'On track'
    : progress + 0.3 >= elapsed
      ? 'At risk'
      : 'Behind';
}
export function streak(sessions: Session[], today: string) {
  const dates = new Set(
    sessions.filter((s) => s.minutes > 0).map((s) => s.date),
  );
  let day = dates.has(today) ? today : shiftDate(today, -1),
    count = 0;
  while (dates.has(day)) {
    count++;
    day = shiftDate(day, -1);
  }
  return count;
}
export function periodStart(today: string, period: string) {
  if (period === 'week') return shiftDate(today, -6);
  if (period === 'month') return shiftDate(today, -29);
  return '0001-01-01';
}
export function recommendations(state: PlannerState, today: string) {
  const a = state.academy,
    result: {
      title: string;
      reason: string;
      section: string;
      priority: string;
    }[] = [];
  for (const subject of a.subjects) {
    const att = attendanceStats(
      a.attendance.filter((r) => r.subjectId === subject.id),
      a.profile.attendanceTarget,
    );
    if (att.held && att.needed)
      result.push({
        title: `Check ${subject.name} attendance`,
        reason: `${att.percent!.toFixed(1)}% recorded; ${att.needed} consecutive present classes would reach your ${a.profile.attendanceTarget}% target.`,
        section: 'attendance',
        priority: 'High',
      });
    const sessions = state.sessions.filter(
      (s) => s.subjectId === subject.id && s.date <= today,
    );
    if (
      subject.topics.length &&
      subjectProgress(subject) < 100 &&
      !sessions.some((s) => s.date >= shiftDate(today, -6))
    )
      result.push({
        title: `Make room for ${subject.name}`,
        reason: 'No study session linked to this subject in the last 7 days.',
        section: 'log',
        priority: 'Medium',
      });
    const marks = a.marks.filter((m) => m.subjectId === subject.id);
    if (
      marks.length &&
      marks.reduce((n, m) => n + m.obtained / m.maximum, 0) / marks.length < 0.5
    )
      result.push({
        title: `Review ${subject.name}`,
        reason:
          'Your recorded marks average is below 50%. Use your topic list to choose what to revise.',
        section: 'subjects',
        priority: 'Medium',
      });
  }
  for (const g of a.goals)
    if (['Behind', 'Overdue', 'At risk'].includes(goalStatus(g, today)))
      result.push({
        title: g.title,
        reason: `${g.current} of ${g.target} ${g.unit || 'steps'} complete; due ${g.due}.`,
        section: 'goals',
        priority: g.due < today ? 'High' : 'Medium',
      });
  for (const e of a.events)
    if (e.kind === 'exam' && e.date >= today && e.date <= shiftDate(today, 7))
      result.push({
        title: `Prepare for ${e.title}`,
        reason: `Coming up on ${e.date}${e.time ? ` at ${e.time}` : ''}.`,
        section: 'exams',
        priority: 'High',
      });
  if (!a.subjects.length)
    result.push({
      title: 'Give your subjects a home',
      reason:
        'Add your subjects and units to connect study time with syllabus progress.',
      section: 'subjects',
      priority: 'Next step',
    });
  const recentSleep = a.wellbeing.filter(
    (w) =>
      w.sleep !== null && w.date >= shiftDate(today, -6) && w.date <= today,
  );
  const earlierSleep = a.wellbeing.filter(
    (w) =>
      w.sleep !== null &&
      w.date >= shiftDate(today, -13) &&
      w.date < shiftDate(today, -6),
  );
  if (recentSleep.length >= 3 && earlierSleep.length >= 3) {
    const recent =
      recentSleep.reduce((n, w) => n + w.sleep!, 0) / recentSleep.length;
    const earlier =
      earlierSleep.reduce((n, w) => n + w.sleep!, 0) / earlierSleep.length;
    if (earlier - recent >= 1)
      result.push({
        title: 'A change in your sleep record',
        reason: `Your logged sleep averages ${recent.toFixed(1)} hours this week, compared with ${earlier.toFixed(1)} hours the previous week. Review your daily check-ins alongside your schedule.`,
        section: 'wellbeing',
        priority: 'Low',
      });
  }
  if (!a.wellbeing.some((w) => w.date === today))
    result.push({
      title: 'A quick daily check-in',
      reason: 'Record how today felt alongside your study progress.',
      section: 'wellbeing',
      priority: 'Low',
    });
  return result.sort(
    (x, y) =>
      ['High', 'Medium', 'Next step', 'Low'].indexOf(x.priority) -
      ['High', 'Medium', 'Next step', 'Low'].indexOf(y.priority),
  );
}
export function progressText(state: PlannerState, today: string) {
  const sessions = state.sessions.filter((s) => s.date === today),
    goals = state.academy.goals.filter((g) => g.completedAt === today);
  return [
    `My Grove progress · ${today}`,
    `Study: ${minutesLabel(sessions.reduce((n, s) => n + s.minutes, 0))} across ${sessions.length} sessions`,
    `Tasks completed: ${state.tasks.filter((t) => t.done && t.completedAt === today).length}`,
    `Goals completed: ${goals.length}`,
    `Study streak: ${streak(state.sessions, today)} days`,
    ...state.academy.subjects
      .filter((s) => sessions.some((r) => r.subjectId === s.id))
      .map(
        (s) =>
          `${s.name}: ${minutesLabel(sessions.filter((r) => r.subjectId === s.id).reduce((n, r) => n + r.minutes, 0))}`,
      ),
  ].join('\n');
}
export function parseSyllabus(
  text: string,
): { name: string; semester: string; topics: string[] }[] {
  const result: { name: string; semester: string; topics: string[] }[] = [];
  let current: (typeof result)[number] | null = null;
  for (const line of text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (/^(page\s*\d+|\d+\s*\/\s*\d+|\d{1,3})$/i.test(line)) continue;
    const unit =
      /^(unit|module|week|chapter)\s*[-:.]?\s*([ivxlcdm]+|\d+)\b\s*[:.-]?\s*(.*)$/i.exec(
        line,
      );
    if (unit || /^[-•]\s+/.test(line)) {
      if (!current) {
        current = { name: 'Untitled subject', semester: 'III', topics: [] };
        result.push(current);
      }
      current.topics.push(line.replace(/^[-•]\s+/, '').slice(0, 200));
    } else if (
      /^subject\s*:/i.test(line) ||
      (line.length >= 3 &&
        line.length <= 100 &&
        /[a-z]/i.test(line) &&
        !/[.:;]$/.test(line) &&
        (!current || current.topics.length > 0) &&
        (line === line.toUpperCase() ||
          /^[A-Z][A-Za-z0-9 ,()&/-]+$/.test(line)))
    ) {
      current = {
        name: line.replace(/^subject\s*:\s*/i, '').slice(0, 100),
        semester: 'III',
        topics: [],
      };
      result.push(current);
    }
  }
  return result
    .filter((s) => s.topics.length || result.length === 1)
    .slice(0, 100);
}
