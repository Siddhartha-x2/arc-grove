import { blocksFor, shiftDate, type PlannerState, type Task } from './planner';
import { recordTask } from './daily-pilot';

export type CalendarView = 'week' | 'month';
export function calendarDates(selected: string, view: CalendarView): string[] {
  const anchor = view === 'month' ? `${selected.slice(0, 7)}-01` : selected;
  const offset = (new Date(`${anchor}T12:00:00Z`).getUTCDay() + 6) % 7;
  return Array.from({ length: view === 'month' ? 42 : 7 }, (_, i) =>
    shiftDate(anchor, i - offset),
  );
}
export function moveCalendar(
  selected: string,
  view: CalendarView,
  direction: number,
) {
  if (view === 'week') return shiftDate(selected, direction * 7);
  const d = new Date(`${selected}T12:00:00Z`);
  const target = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + direction, 1, 12),
  );
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return target.toISOString().slice(0, 10);
}
const priorities = ['high', 'medium', 'low'];
export const taskOrder = (a: Task, b: Task) =>
  Number(a.done) - Number(b.done) ||
  a.due.localeCompare(b.due) ||
  priorities.indexOf(a.priority) - priorities.indexOf(b.priority);

export function filterTasks(
  tasks: Task[],
  today: string,
  filters: { status: string; when: string; subject: string; query: string },
) {
  const { status, when, subject, query } = filters;
  return tasks
    .filter(
      (t) =>
        (status === 'all' || (status === 'done' ? t.done : !t.done)) &&
        (subject === 'all' || t.subject === subject) &&
        (when === 'all' ||
          (when === 'overdue'
            ? !t.done && t.due < today
            : when === 'today'
              ? t.due === today
              : t.due > today && t.due <= shiftDate(today, 7))) &&
        `${t.title} ${t.subject}`
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort(taskOrder);
}
export function moveTaskToNextDay(
  state: PlannerState,
  id: string,
  today: string,
) {
  const task = state.tasks.find((t) => t.id === id && !t.done);
  if (task)
    recordTask(
      state,
      task,
      today,
      'postponed',
      shiftDate(task.due < today ? today : task.due, 1),
    );
  state.tasks = state.tasks.map((t) =>
    t.id === id && !t.done
      ? { ...t, due: shiftDate(t.due < today ? today : t.due, 1) }
      : t,
  );
  return state;
}
export function dayAgenda(state: PlannerState, date: string) {
  const blocks = blocksFor(state, date).toSorted((a, b) => a.s - b.s);
  const events = state.academy.events
    .filter((e) => e.date <= date && e.endDate >= date)
    .toSorted(
      (a, b) => a.time.localeCompare(b.time) || a.title.localeCompare(b.title),
    );
  const tasks = state.tasks.filter((t) => t.due === date).toSorted(taskOrder);
  const goals = state.academy.goals.filter((g) => g.due === date);
  const sessions = state.sessions.filter((s) => s.date === date);
  return {
    date,
    blocks,
    events,
    tasks,
    goals,
    sessions,
    plannedMinutes: Math.round(
      blocks
        .filter((b) => b.color === 2 || b.color === 9)
        .reduce((n, b) => n + (b.e - b.s) * 60, 0),
    ),
    studiedMinutes: sessions.reduce((n, s) => n + s.minutes, 0),
    openTasks: tasks.filter((t) => !t.done).length,
    openGoals: goals.filter((g) => g.current < g.target).length,
  };
}
// Both the timer button and task shortcuts create the same persisted focus record.
export function startTaskFocus(
  state: PlannerState,
  taskId: string,
  now: number,
  id: string,
) {
  if (state.timer)
    throw new Error('Finish or reset your current session first.');
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task || task.done) throw new Error('Choose an open task to focus on.');
  const matches = state.academy.subjects.filter(
    (s) => s.name.trim().toLowerCase() === task.subject.trim().toLowerCase(),
  );
  const subject =
    matches.find((s) => s.semester === state.academy.profile.semester) ||
    (matches.length === 1 ? matches[0] : undefined);
  const duration = state.focusMinutes * 60;
  state.timer = {
    id,
    mode: 'focus',
    duration,
    remaining: duration,
    end: now + duration * 1000,
    task: task.title,
    subjectId: subject?.id || '',
    topicId: '',
  };
  return state;
}
