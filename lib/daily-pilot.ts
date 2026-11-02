import { type PlannerState, type Task, shiftDate } from './planner';
import type { PlanningPreferences } from './weekly-planner';

export type PilotState = {
  examOverride?: boolean;
  preferences?: PlanningPreferences;
  examMode: boolean;
  checkins: { date: string; energy: 'low' | 'steady' | 'high'; note: string }[];
  history: {
    taskId: string;
    title: string;
    date: string;
    action: 'completed' | 'reopened' | 'postponed';
    from: string;
    to: string;
  }[];
};
export const pilotState = (state: PlannerState): PilotState =>
  state.dailyPilot ?? { examMode: false, checkins: [], history: [] };
export function recordTask(
  state: PlannerState,
  task: Task,
  date: string,
  action: PilotState['history'][number]['action'],
  to = task.due,
) {
  const pilot = pilotState(state);
  state.dailyPilot = {
    ...pilot,
    history: [
      ...pilot.history,
      { taskId: task.id, title: task.title, date, action, from: task.due, to },
    ].slice(-1000),
  };
}
export function togglePilotTask(
  state: PlannerState,
  id: string,
  today: string,
) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return state;
  recordTask(state, task, today, task.done ? 'reopened' : 'completed');
  task.done = !task.done;
  task.completedAt = task.done ? today : undefined;
  return state;
}
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
export function examPriorityActive(state: PlannerState, date: string) {
  const p = pilotState(state),
    settings = p.preferences;
  if (p.examOverride !== undefined) return p.examOverride;
  if (settings?.postExamDate && date >= settings.postExamDate) return false;
  if (settings?.examPriority === 'off') return false;
  if (settings?.examPriority === 'always') return true;
  return (
    p.examMode ||
    (date.slice(5, 7) === '11' &&
      state.academy.events.some(
        (e) =>
          e.kind === 'exam' &&
          e.endDate >= date &&
          e.date <= shiftDate(date, 30),
      ))
  );
}
export function dailyBrief(state: PlannerState, today: string) {
  const pilot = pilotState(state),
    weekStart = shiftDate(today, -6);
  const energy =
    pilot.checkins.find((c) => c.date === today)?.energy ?? 'steady';
  const events = state.academy.events
    .filter((e) => e.endDate >= today && e.date <= shiftDate(today, 7))
    .toSorted(
      (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time),
    );
  const exams = state.academy.events
    .filter((e) => e.kind === 'exam' && e.endDate >= today)
    .toSorted((a, b) => a.date.localeCompare(b.date));
  const ranked = state.tasks
    .filter((t) => !t.done)
    .map((task) => {
      const days = daysBetween(today, task.due);
      const postponements = pilot.history.filter(
        (h) =>
          h.taskId === task.id &&
          h.action === 'postponed' &&
          h.date >= weekStart &&
          h.date <= today,
      ).length;
      const learningGoal = pilot.preferences?.goals.find(
        (g) =>
          g.subject.trim() &&
          g.subject.toLowerCase() === task.subject.toLowerCase(),
      );
      const roadmapGoal = state.academy.goals.find(
        (g) =>
          g.current < g.target &&
          (g.title.toLowerCase() === task.title.toLowerCase() ||
            (g.subjectId &&
              state.academy.subjects
                .find((s) => s.id === g.subjectId)
                ?.name.toLowerCase() === task.subject.toLowerCase())),
      );
      const goal = roadmapGoal?.title || learningGoal?.title;
      const subjectId = state.academy.subjects.find(
        (s) => s.name.toLowerCase() === task.subject.toLowerCase(),
      )?.id;
      const recentlyStudied = state.sessions.some(
        (s) =>
          s.date >= shiftDate(today, -2) &&
          s.date <= today &&
          (s.task === task.title || (subjectId && s.subjectId === subjectId)),
      );
      const exam = exams.find(
        (e) =>
          state.academy.subjects
            .find((s) => s.id === e.subjectId)
            ?.name.toLowerCase() === task.subject.toLowerCase(),
      );
      const examBoost =
        examPriorityActive(state, today) &&
        exam &&
        exam.date <= shiftDate(today, 14);
      const reason =
        days < 0
          ? `${-days} day${days === -1 ? '' : 's'} overdue — choose a smaller next step`
          : days === 0
            ? 'Due today'
            : examBoost
              ? 'Supports an upcoming exam'
              : postponements
                ? 'Previously postponed — give it a realistic slot'
                : goal
                  ? `Supports ${goal}${recentlyStudied ? ' · build on recent study' : ' · ready for your next session'}`
                  : `${task.priority} priority · due ${task.due}`;
      return {
        task,
        reason,
        score:
          (days < 0
            ? 100 + Math.min(-days, 14)
            : days === 0
              ? 90
              : Math.max(0, 45 - days * 5)) +
          { high: 30, medium: 15, low: 0 }[task.priority] +
          (examBoost ? 35 : 0) +
          (goal ? (recentlyStudied ? 4 : 10) : 0) +
          Math.min(postponements * 5, 15),
      };
    })
    .toSorted(
      (a, b) =>
        b.score - a.score ||
        a.task.due.localeCompare(b.task.due) ||
        a.task.id.localeCompare(b.task.id),
    );
  const suggestions: {
    key: string;
    title: string;
    subject: string;
    reason: string;
    due: string;
  }[] = [];
  for (const exam of exams.filter((e) => e.date <= shiftDate(today, 30))) {
    const subject = state.academy.subjects.find((s) => s.id === exam.subjectId);
    const topic = subject?.topics
      .filter((t) => t.status !== 'done')
      .toSorted((a, b) => b.weight - a.weight)[0];
    if (subject && topic)
      suggestions.push({
        key: `exam:${exam.id}`,
        title: `Revise ${topic.title}`.slice(0, 200),
        subject: subject.name,
        reason: `${exam.title} · ${exam.date} · unfinished syllabus`,
        due: today,
      });
  }
  for (const goal of state.academy.goals
    .filter((g) => g.current < g.target)
    .toSorted((a, b) => a.due.localeCompare(b.due))) {
    const subject = state.academy.subjects.find((s) => s.id === goal.subjectId);
    suggestions.push({
      key: `goal:${goal.id}`,
      title: goal.title,
      subject: subject?.name || '',
      reason: `Roadmap goal · ${goal.current}/${goal.target} ${goal.unit} · due ${goal.due}`,
      due: today,
    });
  }
  for (const subject of state.academy.subjects) {
    const topic = subject.topics.find((t) => t.status !== 'done');
    if (!topic || suggestions.some((s) => s.subject === subject.name)) continue;
    const last = state.sessions
      .filter((s) => s.subjectId === subject.id)
      .map((s) => s.date)
      .sort()
      .at(-1);
    if (!last || last < shiftDate(today, -3))
      suggestions.push({
        key: `subject:${subject.id}`,
        title: `Practice ${topic.title}`.slice(0, 200),
        subject: subject.name,
        reason: last
          ? `Last studied ${last} · revisit this topic`
          : 'Unfinished topic · start with one focus session',
        due: today,
      });
  }
  const sessions = state.sessions.filter(
    (s) => s.date >= weekStart && s.date <= today,
  );
  return {
    energy,
    events,
    exams,
    ranked,
    priorities: ranked.slice(0, energy === 'low' ? 2 : 3),
    suggestions: suggestions
      .filter(
        (s) =>
          !state.tasks.some(
            (t) =>
              (!t.done || t.completedAt === today) &&
              t.title === s.title &&
              t.subject === s.subject,
          ),
      )
      .slice(0, 4),
    overdue: state.tasks.filter((t) => !t.done && t.due < today).length,
    dueToday: state.tasks.filter((t) => !t.done && t.due === today).length,
    weekly: {
      minutes: sessions.reduce((n, s) => n + s.minutes, 0),
      completed: state.tasks.filter(
        (t) =>
          t.done &&
          t.completedAt &&
          t.completedAt >= weekStart &&
          t.completedAt <= today,
      ).length,
      postponed: pilot.history.filter(
        (h) =>
          h.action === 'postponed' && h.date >= weekStart && h.date <= today,
      ).length,
      activeDays: new Set(sessions.map((s) => s.date)).size,
    },
  };
}
