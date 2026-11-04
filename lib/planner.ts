import { createAcademy, type Academy } from './academy';
import type { Theme } from './theme';
import type { PilotState } from './daily-pilot';
import type { ArcReceipt, ArcMemory } from './arc-contract';
import { validArcState, repairArcState } from './arc-contract';
import type { GroveConnectors } from './grove-connector';
export type Routine = 'recovery' | 'exam';
export type Block = {
  taskId?: string;
  id: string;
  s: number;
  e: number;
  title: string;
  color: number;
};
export type Task = {
  id: string;
  title: string;
  subject: string;
  due: string;
  priority: 'high' | 'medium' | 'low';
  done: boolean;
  completedAt?: string;
};
export type Session = {
  id: string;
  date: string;
  minutes: number;
  task: string;
  subjectId?: string;
  topicId?: string;
  studyType?: string;
  difficulty?: string;
  notes?: string;
  source?: 'timer' | 'manual';
};
export type Timer = {
  id: string;
  mode: 'focus' | 'short' | 'long';
  duration: number;
  remaining: number;
  end: number | null;
  task: string;
  subjectId?: string;
  topicId?: string;
};
export type PlannerState = {
  arc?: { version: 1; actions: ArcReceipt[]; memory?: ArcMemory };
  // Server-only: scoped external connector grants. Never sent to the browser.
  connectors?: GroveConnectors;
  dailyPilot?: PilotState;
  theme?: Theme;
  routine: Routine;
  routines: Record<Routine, Block[]>;
  days: Record<string, Block[]>;
  tasks: Task[];
  sessions: Session[];
  goal: number;
  focusMinutes: number;
  timer: Timer | null;
  notes: string;
  academy: Academy;
};
export const COLORS = [
  'Rest',
  'Meals',
  'Study',
  'Play',
  'Recharge',
  'Activity',
  'Personal',
  'Important',
  'Creative',
  'Revision',
].map((name, i) => ({
  name,
  fill: `var(--block-${i}-fill)`,
  line: `var(--block-${i}-line)`,
  text: `var(--block-${i}-text)`,
}));
const b = (rows: [number, number, string, number][]): Block[] =>
  rows.map(([s, e, title, color], i) => ({
    id: `block-${i}`,
    s,
    e,
    title,
    color,
  }));
export const DEFAULTS: Record<Routine, Block[]> = {
  recovery: b([
    [0, 7.5, 'Sleep', 0],
    [7.5, 8.5, 'Breakfast', 1],
    [9, 9.5, 'Study', 2],
    [9.5, 9.75, 'Break', 4],
    [9.75, 10.25, 'Study', 2],
    [10.5, 11.5, 'Gaming', 3],
    [11.5, 13, 'Relax / Walk', 4],
    [13, 14, 'Lunch & Rest', 1],
    [14.5, 15.5, 'Gaming', 3],
    [16, 16.5, 'Revision', 2],
    [17, 18, 'Exercise', 5],
    [19.5, 20.5, 'Dinner & Relax', 1],
    [21, 21 + 20 / 60, 'Revision', 2],
    [21 + 20 / 60, 22.5, 'Wind Down', 4],
    [22.5, 24, 'Sleep', 0],
  ]),
  exam: b([
    [0, 10.5, 'Sleep', 0],
    [10.5, 11, 'Wake Up + Setup', 1],
    [11, 13, 'Trees Foundation', 2],
    [13, 14, 'Lunch + Rest', 1],
    [14, 16, 'Trees in C', 2],
    [16, 16.5, 'Break', 4],
    [16.5, 18, 'Workshop Prep', 5],
    [18, 19, 'Dinner + Chill', 1],
    [19, 21, 'Practice Problems', 2],
    [21, 21.5, 'Light Revision', 9],
    [21.5, 24, 'Sleep', 0],
  ]),
};
export const dateIST = (time = Date.now()) =>
  new Date(time + 330 * 60000).toISOString().slice(0, 10);
export const hourIST = (time: number) => {
  const d = new Date(time + 330 * 60000);
  return d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
};
export function shiftDate(date: string, amount: number) {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + amount);
  return d.toISOString().slice(0, 10);
}
export const formatDate = (
  date: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  },
) =>
  new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', {
    ...options,
    timeZone: 'UTC',
  });
export function timeLabel(h: number) {
  const m = Math.round(h * 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
export function clockTimeLabel(h: number) {
  const minutes = Math.round(h * 60),
    hour = Math.floor(minutes / 60) % 24;
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}
export function minutesLabel(m: number) {
  return m >= 60
    ? `${Math.floor(m / 60)}h${m % 60 ? ` ${Math.round(m % 60)}m` : ''}`
    : `${Math.round(m)}m`;
}
export const blocksFor = (state: PlannerState, date: string) =>
  state.days[date] ?? state.routines[state.routine];
export function initialState(emptyPlan = false): PlannerState {
  return {
    routine: 'recovery',
    routines: emptyPlan
      ? { recovery: [], exam: [] }
      : structuredClone(DEFAULTS),
    days: {},
    tasks: [],
    sessions: [],
    goal: 120,
    focusMinutes: 25,
    timer: null,
    notes: '',
    academy: createAcademy(),
  };
}
export function blockError(block: Block, others: Block[]): string | null {
  if (!block.title.trim()) return 'Give this block a name.';
  if (
    !Number.isFinite(block.s) ||
    !Number.isFinite(block.e) ||
    block.s < 0 ||
    block.e > 24 ||
    block.e <= block.s
  )
    return 'End time must be after start time. Use 24:00 for midnight.';
  if (others.some((x) => x.id !== block.id && block.s < x.e && block.e > x.s))
    return 'This overlaps another block. Adjust the times first.';
  return null;
}
export function remainingSeconds(
  timer: Timer | null,
  now: number,
  fallback: number,
) {
  return timer
    ? timer.end
      ? Math.max(0, Math.ceil((timer.end - now) / 1000))
      : timer.remaining
    : fallback;
}
export function completeSession(
  state: PlannerState,
  timer: Timer,
): PlannerState {
  if (state.timer?.id !== timer.id) return state;
  if (timer.mode === 'focus' && !state.sessions.some((x) => x.id === timer.id))
    state.sessions.push({
      id: timer.id,
      date: dateIST(timer.end!),
      minutes: timer.duration / 60,
      task: timer.task,
      subjectId: timer.subjectId || '',
      topicId: timer.topicId || '',
      source: 'timer',
    });
  state.timer = null;
  return state;
}

export function normalizeState(state: PlannerState): PlannerState {
  return {
    ...state,
    academy: state.academy ?? createAcademy(),
    ...(state.arc !== undefined && !validArcState(state.arc)
      ? { arc: repairArcState(state.arc) }
      : {}),
  };
}
