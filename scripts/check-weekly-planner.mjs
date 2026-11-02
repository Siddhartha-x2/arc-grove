import './check-daily-pilot.mjs';
import assert from 'node:assert/strict';
const { initialState, dateIST, hourIST } =
  await import('../work/workflow-tests/planner.mjs');
const { pilotState, examPriorityActive } =
  await import('../work/workflow-tests/daily-pilot.mjs');
const { generateWeek, acceptWeek, defaultPreferences } =
  await import('../work/workflow-tests/weekly-planner.mjs');
const { validState, validPlanningPreferences } =
  await import('../work/workflow-tests/validation.mjs');
const now = Date.parse('2026-11-02T03:30:00Z'),
  today = dateIST(now);
const fixture = () => {
  const s = initialState(true);
  s.dailyPilot = {
    ...pilotState(s),
    preferences: {
      ...defaultPreferences(),
      availability: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        start: 540,
        end: 780,
      })),
    },
  };
  return s;
};
const task = (id, due = today, subject = 'Java') => ({
  id,
  title: `Work ${id}`,
  subject,
  due,
  priority: 'medium',
  done: false,
});
let s = fixture();
s.tasks = [
  task('overdue', '2026-11-01'),
  task('urgent'),
  task('future', '2026-11-06'),
];
s.academy.subjects = [
  {
    id: 'java',
    name: 'Java',
    code: '',
    semester: 'III',
    credits: 3,
    color: 2,
    topics: [],
  },
];
s.days[today] = [
  { id: 'existing', s: 9, e: 10, title: 'Existing plan', color: 1 },
];
s.academy.events = [
  {
    id: 'class',
    title: 'Class',
    date: today,
    endDate: today,
    kind: 'class',
    subjectId: 'java',
    time: '10:00',
    duration: 60,
    location: '',
    notes: '',
  },
];
const untouched = structuredClone(s),
  p = generateWeek(s, now);
assert.deepEqual(s, untouched);
assert.equal(p.days.length, 7);
assert.equal(p.blocks[0].taskId, 'overdue');
assert.equal(p.blocks[0].block.s, 11);
for (const day of p.days) {
  const blocks = p.blocks.filter((b) => b.date === day);
  assert(
    blocks.reduce((n, b) => n + (b.block.e - b.block.s) * 60, 0) <= 120.001,
  );
  for (let i = 1; i < blocks.length; i++)
    assert(blocks[i].block.s * 60 >= blocks[i - 1].block.e * 60 + 5 - 0.001);
}
const saved = acceptWeek(s, p, [p.blocks[0].id], false, now);
assert.equal(saved.tasks[0].due, '2026-11-01');
assert.equal(saved.days[today][0].id, 'existing');
assert.equal(saved.days[today].length, 2);
assert(saved.tasks.every((t) => !t.done));
assert(validState(saved));
assert.throws(
  () => acceptWeek(saved, p, [p.blocks[0].id], false, now),
  /changed/,
);
assert(!generateWeek(saved, now).blocks.some((b) => b.taskId === 'overdue'));
const moved = acceptWeek(s, p, [p.blocks[0].id], true, now);
assert.equal(moved.tasks[0].due, today);
assert.equal(moved.dailyPilot.history.at(-1).action, 'postponed');
assert.throws(() => acceptWeek(s, p, [], false, now), /Select/);
assert.throws(
  () => acceptWeek(s, p, [p.blocks[0].id], false, now + 4 * 3600000),
  /passed/,
);
s = fixture();
assert.equal(generateWeek(s, now).blocks.length, 0);
s.tasks = [task('a')];
s.dailyPilot.preferences.availability = [];
assert.equal(generateWeek(s, now).blocks.length, 0);
assert.equal(generateWeek(s, now).unscheduled.length, 1);
s = fixture();
s.tasks = [task('a')];
s.days[today] = [{ id: 'full', title: 'Occupied', s: 0, e: 24, color: 0 }];
assert.equal(generateWeek(s, now, 1).blocks.length, 0);
assert.equal(generateWeek(s, now, 1).availableToday, 0);
s = fixture();
s.tasks = Array.from({ length: 8 }, (_, i) => task(String(i)));
s.dailyPilot.checkins = [{ date: today, energy: 'low', note: '' }];
const low = generateWeek(s, now);
assert.equal(low.blocks.filter((b) => b.date === today).length, 3);
assert(
  low.blocks
    .filter((b) => b.date === today)
    .every((b) => Math.abs((b.block.e - b.block.s) * 60 - 15) < 0.001),
);
assert(
  low.blocks
    .filter((b) => b.date !== today)
    .every((b) => Math.abs((b.block.e - b.block.s) * 60 - 25) < 0.001),
);
s = fixture();
s.tasks = [task('near-midnight')];
const midnight = Date.parse('2026-11-02T18:31:00Z');
assert.equal(dateIST(midnight), '2026-11-03');
assert(hourIST(midnight) < 1);
assert.equal(generateWeek(s, midnight).days[0], '2026-11-03');
assert.equal(dateIST(Date.parse('2026-11-02T18:29:59Z')), '2026-11-02');
s = fixture();
s.dailyPilot.preferences.goals = [
  {
    id: 'goal',
    title: 'Python',
    subject: 'Python',
    category: 'ai',
    weeklySessions: 3,
  },
];
const goals = generateWeek(s, now);
assert.equal(goals.blocks.length, 3);
assert.equal(new Set(goals.blocks.map((b) => b.taskId)).size, 3);
const gs = acceptWeek(
  s,
  goals,
  goals.blocks.map((b) => b.id),
  false,
  now,
);
assert.equal(gs.tasks.length, 3);
assert.equal(generateWeek(gs, now).blocks.length, 0);
assert(validState(gs));
assert(
  !examPriorityActive(initialState(true), '2026-11-01'),
  'November alone is not evidence of an exam',
);
s.dailyPilot.preferences.examPriority = 'off';
assert(!examPriorityActive(s, today));
s.dailyPilot.preferences.examPriority = 'november';
s.dailyPilot.preferences.postExamDate = '2026-11-02';
assert(!examPriorityActive(s, today));
const bad = defaultPreferences();
bad.availability.push({ ...bad.availability[0] });
assert(!validPlanningPreferences(bad));
assert(validState(initialState(true)));
s = fixture();
s.tasks = [task('deadline', today, 'Java')];
s.tasks[0].priority = 'low';
s.academy.subjects = [
  {
    id: 'java',
    name: 'Java',
    code: '',
    semester: 'III',
    credits: 3,
    color: 2,
    topics: [],
  },
];
s.dailyPilot.preferences.goals = [
  {
    id: 'goal',
    title: 'Project',
    subject: 'Projects',
    category: 'projects',
    weeklySessions: 3,
  },
];
assert.equal(generateWeek(s, now).blocks[0].taskId, 'deadline');
s = fixture();
s.dailyPilot.preferences.dailyLimitMinutes = 25;
s.dailyPilot.preferences.goals = [
  {
    id: 'aaa',
    title: 'Career',
    subject: '',
    category: 'projects',
    weeklySessions: 7,
  },
  {
    id: 'zzz',
    title: 'College',
    subject: 'Java',
    category: 'college',
    weeklySessions: 7,
  },
];
let transition = generateWeek(s, Date.parse('2026-10-31T03:30:00Z'));
assert.equal(
  transition.blocks.find((b) => b.date === '2026-11-01').block.title,
  'Career',
  'A calendar month alone must not suppress career goals',
);
s.academy.events = [
  {
    id: 'recorded-exam',
    title: 'Recorded exam',
    date: '2026-11-03',
    endDate: '2026-11-03',
    kind: 'exam',
    subjectId: '',
    time: '08:00',
    duration: 60,
    location: '',
    notes: '',
  },
];
transition = generateWeek(s, Date.parse('2026-10-31T03:30:00Z'));
assert.equal(
  transition.blocks.find((b) => b.date === '2026-11-01').block.title,
  'College',
  'November priority must apply even when the preview starts in October',
);
s.dailyPilot.preferences.postExamDate = '2026-11-04';
transition = generateWeek(s, now);
assert.equal(
  transition.blocks.find((b) => b.date === '2026-11-04').block.title,
  'Career',
  'post-exam dates must change priority inside one preview',
);
s = fixture();
s.academy.subjects = [
  {
    id: 'java',
    name: 'Java',
    code: '',
    semester: 'III',
    credits: 3,
    color: 2,
    topics: [{ id: 't', title: 'Inheritance', status: 'learning', weight: 1 }],
  },
];
s.academy.events = [
  {
    id: 'e',
    title: 'Exam',
    date: today,
    endDate: today,
    kind: 'exam',
    subjectId: 'java',
    time: '',
    duration: 120,
    location: '',
    notes: '',
  },
];
assert(
  !generateWeek(s, now).blocks.some(
    (b) => b.block.title === 'Revise Inheritance',
  ),
  'do not suggest preparing for an exam after it has ended',
);
s = fixture();
s.tasks = [task('conflict')];
const stale = generateWeek(s, now);
s.academy.events = [
  {
    id: 'e',
    title: 'New class',
    date: today,
    endDate: today,
    kind: 'class',
    subjectId: '',
    time: '09:00',
    duration: 120,
    location: '',
    notes: '',
  },
];
assert.throws(
  () => acceptWeek(s, stale, [stale.blocks[0].id], false, now),
  /changed/,
);
s = fixture();
s.tasks = [task('x'.repeat(79) + 'a'), task('x'.repeat(79) + 'b')];
const longIds = generateWeek(s, now);
assert.equal(new Set(longIds.blocks.map((b) => b.id)).size, 2);
assert(
  validState(
    acceptWeek(
      s,
      longIds,
      longIds.blocks.map((b) => b.id),
      false,
      now,
    ),
  ),
);
s = fixture();
s.tasks = [task('fractional')];
s.days[today] = [
  { id: 'fractional-block', title: 'Reserved', s: 9, e: 9.124, color: 1 },
];
const fractional = generateWeek(s, now);
assert(fractional.blocks[0].block.s >= 9 + 8 / 60);
assert.doesNotThrow(() =>
  acceptWeek(s, fractional, [fractional.blocks[0].id], false, now),
);
console.log(
  'PASS: weekly scheduling, urgent academic deadlines, overdue moves only with consent, no mutation/completion invention, empty/full schedules, conflicts, capacity/breaks, IST midnight, low-energy days, repeat/deduplicated goals, stale/past previews, October/November and post-exam transitions, no post-exam revision recommendations, old-data validation.',
);
