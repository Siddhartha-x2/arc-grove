import type { PlannerState } from './planner';
import { dateIST, hourIST, minutesLabel, shiftDate } from './planner';
import { dailyBrief, pilotState } from './daily-pilot';
import { generateWeek } from './weekly-planner';

export function startupBriefing(
  state: PlannerState,
  now: number,
  name: string,
  selectedTaskId = '',
) {
  const today = dateIST(now),
    pilot = pilotState(state),
    brief = dailyBrief(state, today);
  const lead =
    brief.ranked.find((p) => p.task.id === selectedTaskId) ||
    brief.priorities[0];
  const energy = pilot.checkins.find((c) => c.date === today)?.energy;
  const available = pilot.preferences
    ? generateWeek(state, now, 1).availableToday
    : null;
  const goals = state.academy.goals
    .filter((g) => g.current < g.target)
    .toSorted((a, b) => a.due.localeCompare(b.due))
    .slice(0, 2);
  const deadlines = state.tasks
    .filter((t) => !t.done && t.due >= today && t.due <= shiftDate(today, 7))
    .toSorted((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id))
    .slice(0, 3);
  const postponed = pilot.history.filter(
    (h) =>
      h.action === 'postponed' &&
      h.date >= shiftDate(today, -6) &&
      h.date <= today &&
      state.tasks.some((t) => t.id === h.taskId && !t.done),
  );
  const unfinishedPostponed = new Set(postponed.map((h) => h.taskId)).size;
  const focusMinutes = Math.min(
    state.focusMinutes,
    energy === 'low' ? 25 : state.focusMinutes,
    available === null ? state.focusMinutes : available,
  );
  const hour = hourIST(now),
    greeting =
      hour < 12
        ? 'Good morning'
        : hour < 17
          ? 'Good afternoon'
          : 'Good evening';
  const text = [
    `${greeting}, ${name}. I'm ARC, your personal agent in Grove. You have ${brief.dueToday} tasks due today and ${brief.overdue} overdue.`,
    lead
      ? `Your first priority is ${lead.task.title}. ${lead.reason}.`
      : 'Your task list is clear. Add a task or review your learning goals.',
    energy
      ? `Your latest energy check-in is ${energy}.`
      : 'Check in when you know your energy.',
    available !== null
      ? `${Math.floor(available)} minutes available for focus today.`
      : 'Set your availability to estimate focus time.',
    unfinishedPostponed
      ? `${unfinishedPostponed} unfinished tasks have been postponed this week.`
      : '',
    goals[0]
      ? `${goals[0].title}: ${goals[0].current} of ${goals[0].target} ${goals[0].unit} recorded.`
      : `${brief.weekly.minutes} focus minutes recorded in the last seven days.`,
    lead && focusMinutes > 0
      ? `When you are ready, start Focus. Your timer is set to ${state.focusMinutes} minutes.${focusMinutes < state.focusMinutes ? ' Choose a shorter session in Focus preferences if needed.' : ''}`
      : 'Review today’s schedule to choose your next available slot.',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    text,
    deadlines,
    goals,
    energy,
    available,
    unfinishedPostponed,
    lead,
    context: `${energy ? `${energy[0].toUpperCase()}${energy.slice(1)} energy` : 'Energy not checked in'} · ${brief.weekly.minutes ? `${minutesLabel(brief.weekly.minutes)} focused this week` : 'No focus time logged this week'}${unfinishedPostponed ? ` · ${unfinishedPostponed} postponed` : ''}`,
  };
}
