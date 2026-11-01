import {
  type Block,
  type PlannerState,
  blocksFor,
  blockError,
  dateIST,
  hourIST,
  shiftDate,
} from './planner';
import {
  dailyBrief,
  pilotState,
  examPriorityActive,
  recordTask,
} from './daily-pilot';

export type LearningGoal = {
  id: string;
  title: string;
  subject: string;
  category: 'college' | 'dsa' | 'ai' | 'projects';
  weeklySessions: number;
};
export type PlanningPreferences = {
  availability: { weekday: number; start: number; end: number }[];
  sessionMinutes: number;
  breakMinutes: number;
  dailyLimitMinutes: number;
  examPriority: 'november' | 'always' | 'off';
  postExamDate: string;
  goals: LearningGoal[];
};
export const defaultPreferences = (): PlanningPreferences => ({
  availability: Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    start: 18 * 60,
    end: 20 * 60,
  })),
  sessionMinutes: 25,
  breakMinutes: 5,
  dailyLimitMinutes: 120,
  examPriority: 'november',
  postExamDate: '',
  goals: [],
});
export const preferencesFor = (state: PlannerState) =>
  pilotState(state).preferences ?? defaultPreferences();
export type SuggestedBlock = {
  id: string;
  date: string;
  block: Block;
  taskId: string;
  taskDue: string;
  subject: string;
  reason: string;
  createTask: boolean;
  late: boolean;
};
export type WeekProposal = {
  basis: string;
  generatedAt: number;
  days: string[];
  blocks: SuggestedBlock[];
  unscheduled: { title: string; reason: string }[];
  availableToday: number;
};
const goalPrefix = (id: string) => {
  let h = BigInt('14695981039346656037');
  for (const char of id) {
    h ^= BigInt(char.codePointAt(0)!);
    h = BigInt.asUintN(64, h * BigInt('1099511628211'));
  }
  return `pg:${h.toString(36)}:`;
};
const overlap = (s: number, e: number, a: number, b: number) => s < b && e > a;
const weekday = (date: string) => new Date(date + 'T12:00:00Z').getUTCDay();
const basis = (s: PlannerState) =>
  JSON.stringify([
    s.tasks,
    s.days,
    s.routines,
    s.routine,
    s.academy.events,
    s.academy.goals,
    s.sessions,
    s.dailyPilot,
  ]);
export function eventWindows(
  state: PlannerState,
  date: string,
): [number, number][] {
  return state.academy.events
    .filter((e) => e.date <= date && e.endDate >= date)
    .flatMap((e) => {
      if (!e.time)
        return e.kind === 'class' || e.kind === 'exam' || e.kind === 'event'
          ? [[0, 1440] as [number, number]]
          : [];
      const [h, m] = e.time.split(':').map(Number),
        start = h * 60 + m;
      // Multi-day timed events conservatively occupy their stated window each day.
      return [
        [start, Math.min(1440, start + Math.max(1, e.duration))] as [
          number,
          number,
        ],
      ];
    });
}
function freeWindows(
  state: PlannerState,
  date: string,
  now: number,
  prefs: PlanningPreferences,
): [number, number][] {
  const minimum =
    date === dateIST(now) ? Math.ceil((hourIST(now) * 60) / 5) * 5 : 0;
  const occupied: [number, number][] = [
    ...blocksFor(state, date).map(
      (b) =>
        [Math.floor(b.s * 60 + 1e-7), Math.ceil(b.e * 60 - 1e-7)] as [
          number,
          number,
        ],
    ),
    ...eventWindows(state, date),
  ];
  return prefs.availability
    .filter((a) => a.weekday === weekday(date))
    .flatMap((a) => {
      let pieces: [number, number][] = [[Math.max(a.start, minimum), a.end]];
      for (const [s, e] of occupied)
        pieces = pieces.flatMap(([a, b]) =>
          !overlap(a, b, s, e)
            ? [[a, b] as [number, number]]
            : ([
                [a, Math.min(b, s)],
                [Math.max(a, e), b],
              ].filter(([x, y]) => y > x) as [number, number][]),
        );
      return pieces.filter(([s, e]) => e > s);
    })
    .sort((a, b) => a[0] - b[0]);
}
export function generateWeek(
  state: PlannerState,
  now: number,
  dayCount: 1 | 7 = 7,
): WeekProposal {
  const today = dateIST(now),
    prefs = preferencesFor(state),
    days = Array.from({ length: dayCount }, (_, i) => shiftDate(today, i));
  const result: WeekProposal = {
    basis: basis(state),
    generatedAt: now,
    days,
    blocks: [],
    unscheduled: [],
    availableToday: 0,
  };
  const remaining: Record<string, number> = {};
  const windows = Object.fromEntries(
    days.map((date) => {
      const planned = blocksFor(state, date)
        .filter((b) => b.color === 2 || b.color === 9)
        .reduce((n, b) => n + (b.e - b.s) * 60, 0);
      const studied = state.sessions
        .filter((s) => s.date === date)
        .reduce((n, s) => n + s.minutes, 0);
      const cap =
        pilotState(state).checkins.find((c) => c.date === date)?.energy ===
        'low'
          ? Math.min(45, prefs.dailyLimitMinutes)
          : prefs.dailyLimitMinutes;
      remaining[date] = Math.max(0, cap - Math.max(planned, studied));
      return [date, freeWindows(state, date, now, prefs)];
    }),
  );
  result.availableToday = Math.max(
    0,
    Math.floor(
      Math.min(
        remaining[today],
        (windows[today] ?? []).reduce((n, [s, e]) => n + e - s, 0),
      ),
    ),
  );
  const plannedIds = new Set(
    days.flatMap((d) =>
      blocksFor(state, d).flatMap((b) => (b.taskId ? [b.taskId] : [])),
    ),
  );
  const plannedTitles = new Set(
    days.flatMap((d) => blocksFor(state, d).map((b) => b.title)),
  );
  const candidates = dailyBrief(state, today)
    .ranked.filter(
      ({ task }) => !plannedIds.has(task.id) && !plannedTitles.has(task.title),
    )
    .map(({ task, reason, score }) => ({
      key: task.id,
      title: task.title,
      subject: task.subject,
      due: task.due,
      reason,
      score:
        score +
        (state.academy.subjects.some(
          (s) => s.name.toLowerCase() === task.subject.toLowerCase(),
        ) && task.due <= shiftDate(today, 3)
          ? 1000
          : task.due <= today
            ? 900
            : 0),
      createTask: false,
      category: state.academy.subjects.some(
        (s) => s.name.toLowerCase() === task.subject.toLowerCase(),
      )
        ? 'college'
        : 'personal',
      goalId: '',
      quota: 1,
    }));
  for (const goal of prefs.goals) {
    const prefix = goalPrefix(goal.id);
    const planned = days.flatMap((d) =>
      blocksFor(state, d).filter(
        (b) =>
          b.taskId?.startsWith(prefix) &&
          !(
            d === today &&
            state.sessions.some(
              (s) => s.date === today && s.task === goal.title.slice(0, 100),
            )
          ),
      ),
    ).length;
    const finished = state.sessions.filter(
      (s) =>
        s.date >= shiftDate(today, -6) &&
        s.date <= today &&
        s.task === goal.title.slice(0, 100),
    ).length;
    const open = candidates.filter(
      (c) => c.title === goal.title && c.subject === goal.subject,
    ).length;
    const quota = Math.max(0, goal.weeklySessions - planned - finished - open);
    for (let i = 0; i < quota; i++)
      candidates.push({
        key: `goal:${goal.id}:${i}`,
        title: goal.title,
        subject: goal.subject,
        due: days.at(-1)!,
        reason: `Weekly ${goal.category} goal · ${goal.weeklySessions} sessions requested`,
        score: 10,
        createTask: true,
        category: goal.category,
        goalId: goal.id,
        quota: 1,
      });
  }
  for (const suggestion of dailyBrief(state, today).suggestions.filter((s) =>
    s.key.startsWith('exam:'),
  )) {
    if (
      candidates.some(
        (c) => c.title === suggestion.title && c.subject === suggestion.subject,
      ) ||
      plannedTitles.has(suggestion.title)
    )
      continue;
    candidates.push({
      key: suggestion.key,
      title: suggestion.title,
      subject: suggestion.subject,
      due:
        state.academy.events.find((e) => `exam:${e.id}` === suggestion.key)
          ?.date ?? today,
      reason: suggestion.reason,
      score: 55,
      createTask: true,
      category: 'college',
      goalId: suggestion.key,
      quota: 1,
    });
  }
  for (const goal of state.academy.goals.filter((g) => g.current < g.target)) {
    const subject =
      state.academy.subjects.find((s) => s.id === goal.subjectId)?.name ?? '';
    if (
      candidates.some((c) => c.title === goal.title && c.subject === subject) ||
      plannedTitles.has(goal.title) ||
      state.tasks.some(
        (t) =>
          t.title === goal.title &&
          t.subject === subject &&
          t.done &&
          t.completedAt === today,
      )
    )
      continue;
    candidates.push({
      key: `academy:${goal.id}`,
      title: goal.title,
      subject,
      due: goal.due,
      reason: `Unfinished Study hub goal · ${goal.current}/${goal.target} ${goal.unit}`,
      score: goal.due <= today ? 80 : 15,
      createTask: true,
      category: 'college',
      goalId: `a-${goal.id}`,
      quota: 1,
    });
  }
  const goalDates = new Set<string>();
  const pending = new Map(candidates.map((item) => [item.key, item]));
  for (const date of days) {
    const exam = examPriorityActive(state, date);
    const score = (item: (typeof candidates)[number]) =>
      item.score +
      (exam && item.category === 'college'
        ? item.key.startsWith('exam:')
          ? 895
          : item.key.startsWith('goal:')
            ? 55
            : 0
        : 0);
    const ordered = [...pending.values()].sort(
      (a, b) =>
        score(b) - score(a) ||
        a.due.localeCompare(b.due) ||
        a.key.localeCompare(b.key),
    );
    for (const item of ordered) {
      if (item.key.startsWith('exam:') && date > item.due) continue;
      const duration =
        pilotState(state).checkins.find((c) => c.date === date)?.energy ===
        'low'
          ? Math.min(15, prefs.sessionMinutes)
          : prefs.sessionMinutes;
      if (item.goalId && goalDates.has(`${item.goalId}:${date}`)) continue;
      if (
        remaining[date] < duration ||
        blocksFor(state, date).length +
          result.blocks.filter((b) => b.date === date).length >=
          96
      )
        continue;
      for (const window of windows[date]) {
        let start = window[0];
        for (const existing of result.blocks
          .filter((b) => b.date === date)
          .sort((a, b) => a.block.e - b.block.e)) {
          if (
            overlap(
              start,
              start + duration,
              existing.block.s * 60 - prefs.breakMinutes,
              existing.block.e * 60 + prefs.breakMinutes,
            )
          )
            start = existing.block.e * 60 + prefs.breakMinutes;
        }
        const end = start + duration;
        if (end > window[1]) continue;
        const taskId = item.createTask
          ? `${goalPrefix(item.goalId)}${date}`
          : item.key;
        if (
          state.tasks.some((t) => t.id === taskId) ||
          plannedIds.has(taskId)
        ) {
          if (item.createTask) continue;
        }
        const id = `wp:${date}:${goalPrefix(taskId).slice(3, -1)}`;
        result.blocks.push({
          id,
          date,
          taskId,
          taskDue: item.due,
          subject: item.subject,
          reason:
            (exam && item.key.startsWith('goal:') && item.category === 'college'
              ? 'Exam preparation · '
              : '') +
            item.reason +
            (date > item.due
              ? ' · after the original deadline; review before accepting'
              : ''),
          late: date > item.due,
          createTask: item.createTask,
          block: {
            id,
            title: item.title.slice(0, 100),
            s: start / 60,
            e: end / 60,
            color:
              examPriorityActive(state, date) && item.category === 'college'
                ? 9
                : 2,
            taskId,
          },
        });
        window[0] = end + prefs.breakMinutes;
        remaining[date] -= duration;
        goalDates.add(`${item.goalId}:${date}`);
        plannedIds.add(taskId);
        pending.delete(item.key);
        break;
      }
    }
  }
  result.unscheduled = [...pending.values()].map((item) => ({
    title: item.title,
    reason: item.key.startsWith('exam:')
      ? 'No suitable window before the exam. Review availability or scope.'
      : 'No suitable free window or daily capacity in this preview. Adjust availability or workload.',
  }));
  return result;
}
export function acceptWeek(
  state: PlannerState,
  proposal: WeekProposal,
  selected: string[],
  moveOverdue: boolean,
  now: number,
) {
  if (basis(state) !== proposal.basis)
    throw new Error(
      'Your plan changed. Generate a fresh preview before saving.',
    );
  const accepted = proposal.blocks.filter((b) => selected.includes(b.id));
  if (!accepted.length) throw new Error('Select at least one recommendation.');
  const next = structuredClone(state);
  for (const row of accepted) {
    if (
      row.date < dateIST(now) ||
      (row.date === dateIST(now) && row.block.s < hourIST(now))
    )
      throw new Error(
        'A suggested start time has passed. Generate a fresh preview.',
      );
    const existing = blocksFor(next, row.date);
    if (
      !Object.hasOwn(next.days, row.date) &&
      Object.keys(next.days).length >= 730
    )
      throw new Error(
        'The saved-day limit is reached. Remove an older custom day before adding another.',
      );
    if (
      blockError(row.block, existing) ||
      existing.some((b) => b.id === row.block.id) ||
      eventWindows(next, row.date).some(([s, e]) =>
        overlap(row.block.s * 60, row.block.e * 60, s, e),
      )
    )
      throw new Error(
        'This recommendation conflicts with your current calendar. Generate a fresh preview.',
      );
    if (row.createTask) {
      if (next.tasks.length >= 2000)
        throw new Error(
          'The task limit is reached. Remove older tasks before accepting new learning sessions.',
        );
      if (next.tasks.some((t) => t.id === row.taskId))
        throw new Error('This recommendation is already saved.');
      next.tasks.push({
        id: row.taskId,
        title: row.block.title,
        subject: row.subject.slice(0, 60),
        due: row.date,
        priority: 'medium',
        done: false,
      });
    } else if (moveOverdue) {
      const task = next.tasks.find((t) => t.id === row.taskId);
      if (task && task.due < dateIST(now) && row.date > task.due) {
        recordTask(next, task, dateIST(now), 'postponed', row.date);
        task.due = row.date;
      }
    }
    next.days[row.date] = [...existing, row.block].sort((a, b) => a.s - b.s);
  }
  return next;
}
