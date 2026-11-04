import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const runtime = path.resolve('work/workflow-tests');
fs.mkdirSync(runtime, { recursive: true });
for (const name of [
  'academy',
  'theme',
  'planner',
  'daily-pilot',
  'weekly-planner',
  'academy-validation',
  'validation',
  'agenda',
  'local-ai-contract',
  'local-ai',
  'startup',
  'briefing',
  'voice-commands',
  'voice-audio',
  'local-connection',
  'arc-contract',
  'arc-state',
  'arc-proof',
  'arc-memory',
]) {
  const source = fs.readFileSync(`lib/${name}.ts`, 'utf8');
  const code = ts
    .transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    })
    .outputText.replace(
      /from ['"]\.\/([^'"]+)['"]/g,
      (_, name) => `from './${name}.mjs'`,
    );
  fs.writeFileSync(path.join(runtime, `${name}.mjs`), code);
}
const { initialState, completeSession, clockTimeLabel } = await import(
  pathToFileURL(path.join(runtime, 'planner.mjs'))
);
const { validState } = await import(
  pathToFileURL(path.join(runtime, 'validation.mjs'))
);
const {
  calendarDates,
  moveCalendar,
  dayAgenda,
  startTaskFocus,
  filterTasks,
  moveTaskToNextDay,
} = await import(pathToFileURL(path.join(runtime, 'agenda.mjs')));

assert.equal(calendarDates('2027-01-01', 'week')[0], '2026-12-28');
assert.equal(calendarDates('2027-01-01', 'week')[6], '2027-01-03');
const leapMonth = calendarDates('2028-02-29', 'month');
assert.equal(leapMonth.length, 42);
assert(leapMonth.includes('2028-02-29'));
assert.equal(new Set(leapMonth).size, 42);
assert.equal(moveCalendar('2028-01-31', 'month', 1), '2028-02-29');
assert.equal(moveCalendar('2027-01-31', 'month', 1), '2027-02-28');
assert.equal(moveCalendar('2027-01-15', 'month', -1), '2026-12-15');
assert.equal(moveCalendar('2026-12-30', 'week', 1), '2027-01-06');

const state = initialState();
state.tasks = [
  {
    id: 'old',
    title: 'Overdue reading',
    subject: 'Math',
    due: '2026-09-01',
    priority: 'low',
    done: false,
  },
  {
    id: 'task',
    title: 'Vectors',
    subject: 'Math',
    due: '2026-09-09',
    priority: 'high',
    done: false,
  },
  {
    id: 'later',
    title: 'Practice',
    subject: 'Math',
    due: '2026-09-16',
    priority: 'medium',
    done: false,
  },
  {
    id: 'done',
    title: 'Past work',
    subject: 'Math',
    due: '2026-09-01',
    priority: 'low',
    done: true,
    completedAt: '2026-09-01',
  },
];
state.academy.subjects = [
  {
    id: 'math-current',
    name: 'Math',
    code: 'M3',
    semester: 'III',
    credits: 3,
    color: 2,
    topics: [],
  },
  {
    id: 'math-other',
    name: 'Math',
    code: 'M1',
    semester: 'I',
    credits: 3,
    color: 2,
    topics: [],
  },
];
state.days['2026-09-09'] = [
  { id: 'study', s: 9, e: 10.5, title: 'Vectors', color: 2 },
];
state.academy.events = [
  {
    id: 'exam',
    title: 'Practical exams',
    date: '2026-09-08',
    endDate: '2026-09-10',
    kind: 'exam',
    subjectId: 'math-current',
    time: '09:00',
    duration: 120,
    location: 'Room 3',
    notes: '',
  },
];
state.academy.goals = [
  {
    id: 'goal',
    title: 'Solve vectors',
    start: '2026-09-01',
    due: '2026-09-09',
    horizon: 'weekly',
    target: 10,
    current: 3,
    unit: 'problems',
    subjectId: 'math-current',
    topicId: '',
  },
];
state.sessions = [
  {
    id: 'session',
    date: '2026-09-09',
    minutes: 25,
    task: 'Vectors',
    subjectId: 'math-current',
  },
];
assert(validState(state));
for (const theme of ['grove', 'midnight', 'forest', 'lavender', 'minimal']) {
  assert(validState({ ...state, theme }));
}
assert(!validState({ ...state, theme: 'unknown' }));
assert.equal(clockTimeLabel(0), '12:00 AM');
assert.equal(clockTimeLabel(12), '12:00 PM');
assert.equal(clockTimeLabel(15.5), '3:30 PM');
assert.equal(clockTimeLabel(24), '12:00 AM');
const snapshot = structuredClone(state);
const day = dayAgenda(state, '2026-09-09');
assert.equal(day.events[0].id, 'exam');
assert.equal(day.tasks[0].id, 'task');
assert.equal(day.goals[0].id, 'goal');
assert.equal(day.plannedMinutes, 90);
assert.equal(day.studiedMinutes, 25);
assert.equal(day.openTasks, 1);
assert.equal(dayAgenda(state, '2026-09-10').events.length, 1);
assert.equal(dayAgenda(state, '2026-09-11').events.length, 0);
assert.deepEqual(
  state,
  snapshot,
  'Reading the calendar must not modify any records',
);
const filters = { status: 'all', when: 'overdue', subject: 'all', query: '' };
assert.deepEqual(
  filterTasks(state.tasks, '2026-09-09', filters).map((t) => t.id),
  ['old'],
);
assert.deepEqual(
  filterTasks(state.tasks, '2026-09-09', {
    ...filters,
    when: 'today',
    subject: 'Math',
    query: ' VECTOR ',
  }).map((t) => t.id),
  ['task'],
);
assert.deepEqual(
  filterTasks(state.tasks, '2026-09-09', { ...filters, when: 'week' }).map(
    (t) => t.id,
  ),
  ['later'],
);
assert.deepEqual(
  filterTasks(state.tasks, '2026-09-09', {
    ...filters,
    when: 'all',
    status: 'done',
  }).map((t) => t.id),
  ['done'],
);
moveTaskToNextDay(state, 'old', '2026-09-09');
assert.equal(state.tasks[0].due, '2026-09-10');
moveTaskToNextDay(state, 'later', '2026-09-09');
assert.equal(state.tasks[2].due, '2026-09-17');
moveTaskToNextDay(state, 'done', '2026-09-09');
assert.equal(state.tasks[3].due, '2026-09-01');
const now = Date.parse('2026-09-09T12:00:00Z');
startTaskFocus(state, 'task', now, 'focus-test');
assert.equal(state.timer.mode, 'focus');
assert.equal(state.timer.task, 'Vectors');
assert.equal(state.timer.subjectId, 'math-current');
assert.equal(state.timer.end, now + state.focusMinutes * 60000);
assert(validState(state));
const timer = structuredClone(state.timer);
assert.throws(
  () => startTaskFocus(state, 'old', now, 'another'),
  /current session/,
);
assert.deepEqual(state.timer, timer);
completeSession(state, timer);
completeSession(state, timer);
assert.equal(state.sessions.filter((s) => s.id === timer.id).length, 1);
assert.equal(
  state.sessions.find((s) => s.id === timer.id).subjectId,
  'math-current',
);
assert.throws(
  () => startTaskFocus({ ...state, timer: null }, 'done', now, 'completed'),
  /open task/,
);
assert.deepEqual(state.academy, snapshot.academy);
assert.deepEqual(state.days, snapshot.days);
assert(validState(state));
console.log(
  'PASS: calendar boundaries, multi-day events, combined agenda, data preservation, task filters, rescheduling, focus start, subject matching and completion without duplicate logs.',
);
