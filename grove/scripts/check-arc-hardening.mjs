// Grove-side hardening for ARC data kept in the planner (legacy receipts and
// memory) and the shared time/slot rules. Synthetic data only; no network.
import './check-workflows.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { arcFixture } from './arc-fixture.mjs';
import {
  arcDayWindow,
  arcEventMinutes,
  arcSlots,
  arcConflicts,
  arcZoneInstant,
} from '../lib/arc-contract.ts';
const { coachContext } = await import('../work/workflow-tests/local-ai.mjs');
const { validState } = await import('../work/workflow-tests/validation.mjs');
const { normalizeState } = await import('../work/workflow-tests/planner.mjs');
const { applyArcAction, undoArcAction } =
  await import('../work/workflow-tests/arc-state.mjs');

const ev = (start, end, allDay = false, extra = {}) => ({
  id: randomUUID(),
  title: 'Synthetic event',
  start,
  end,
  allDay,
  busy: true,
  source: 'google',
  ...extra,
});

// ---- Timezone: Asia/Kolkata and a DST-observing zone -------------------------
{
  const hours = ([a, b]) => (b - a) / 3600000;
  assert.equal(hours(arcDayWindow('2026-11-04', 'Asia/Kolkata')), 24);
  assert.equal(hours(arcDayWindow('2026-03-08', 'America/New_York')), 23);
  assert.equal(hours(arcDayWindow('2026-11-01', 'America/New_York')), 25);
  assert.equal(
    new Date(arcDayWindow('2026-11-04')[0]).toISOString(),
    '2026-11-03T18:30:00.000Z',
    'IST planner day starts at 18:30Z the previous day',
  );
  const ist = (s, e, all) => arcEventMinutes(ev(s, e, all), '2026-11-04');
  assert.deepEqual(
    ist('2026-11-04T09:30:00+05:30', '2026-11-04T10:30:00+05:30'),
    [570, 630],
  );
  assert.deepEqual(
    ist('2026-11-04T04:00:00Z', '2026-11-04T05:00:00Z'),
    [570, 630],
    'UTC offsets convert into the planner zone',
  );
  assert.deepEqual(
    ist('2026-11-04T08:00:00-05:00', '2026-11-04T09:00:00-05:00'),
    [1110, 1170],
    'a New York morning event is 18:30–19:30 IST the same day',
  );
  assert.equal(
    ist('2026-11-04T20:00:00-05:00', '2026-11-04T21:00:00-05:00'),
    null,
    'a New York evening event falls on the next IST day',
  );
  assert.deepEqual(
    ist('2026-11-04T23:00:00+05:30', '2026-11-05T01:00:00+05:30'),
    [1380, 1440],
    'midnight-crossing event is clipped to the day',
  );
  assert.deepEqual(
    arcEventMinutes(
      ev('2026-11-04T23:00:00+05:30', '2026-11-05T01:00:00+05:30'),
      '2026-11-05',
    ),
    [0, 60],
  );
  assert.deepEqual(ist('2026-11-03', '2026-11-05', true), [0, 1440]);
  assert.equal(
    arcEventMinutes(ev('2026-11-03', '2026-11-04', true), '2026-11-04'),
    null,
    "Google's all-day end date is exclusive",
  );
  const ny = (s, e, date) =>
    arcEventMinutes(ev(s, e), date, 'America/New_York');
  assert.deepEqual(
    ny('2026-03-08T01:30:00-05:00', '2026-03-08T03:30:00-04:00', '2026-03-08'),
    [90, 210],
    'spring-forward: wall-clock minutes skip the missing hour',
  );
  assert.deepEqual(
    ny('2026-11-01T01:30:00-04:00', '2026-11-01T01:30:00-05:00', '2026-11-01'),
    [90, 150],
    'fall-back: the repeated hour keeps its real 60-minute duration',
  );
  assert.equal(
    new Date(arcZoneInstant('2026-03-08', 180, 'America/New_York')).toISOString(),
    '2026-03-08T07:00:00.000Z',
  );
}

// ---- Slots/conflicts respect Calendar and existing Grove reservations --------
const fixture = arcFixture();
const { today } = fixture;
const context = coachContext(fixture.state, Date.now());
context.localTime = '09:00';
context.availableMinutes = 120;
{
  const base = arcSlots(context, []);
  assert(base.length > 0, 'fixture has free time');
  const first = base[0];
  const blocking = ev(
    new Date(arcZoneInstant(today, first.start)).toISOString(),
    new Date(arcZoneInstant(today, first.start + 30)).toISOString(),
  );
  assert(
    !arcSlots(context, [blocking]).some(
      (s) => s.start < first.start + 30 && s.end > first.start,
    ),
    'a busy Calendar event removes overlapping focus slots',
  );
  assert.deepEqual(
    arcSlots(context, [{ ...blocking, busy: false }]),
    base,
    'transparent (free) events do not block time',
  );
  assert.deepEqual(
    arcSlots(context, [ev(today, nextDay(today), true)]),
    [],
    'an all-day busy event leaves no focus slot',
  );
  const reserved = {
    ...context,
    schedule: [
      ...context.schedule,
      { date: today, start: first.start / 60, end: (first.start + 60) / 60, title: 'Reserved focus' },
    ],
  };
  assert(
    !arcSlots(reserved, []).some((s) => s.start < first.start + 60 && s.end > first.start),
    'existing Grove reservations block slots',
  );
  const overlapping = arcConflicts(reserved, [blocking]);
  assert.equal(overlapping[0]?.title, 'Reserved focus');
}
function nextDay(d) {
  return new Date(Date.parse(d + 'T12:00:00Z') + 86400000)
    .toISOString()
    .slice(0, 10);
}

// ---- Memory: lifecycle, privacy filter and controlled corruption recovery -----
const shared = (r) => ({ ...r, share: true });
const saved = {
  version: 1,
  records: fixture.memory.records.map(shared),
};
{
  const state = structuredClone(fixture.state);
  state.arc = { version: 1, actions: [], memory: saved };
  assert(validState(state));
  // Corruption: one malformed record, one duplicate, one bad receipt.
  const damaged = structuredClone(state);
  damaged.arc.memory.records.push(
    { ...saved.records[0], id: 'broken', kind: 'secret-kind' },
    { ...saved.records[0] },
  );
  damaged.arc.actions.push({ id: 'not-a-receipt' });
  assert(!validState(damaged), 'corruption is detected');
  const repaired = normalizeState(damaged);
  assert(validState(repaired), 'normalised state can be saved again');
  assert.deepEqual(
    repaired.arc.memory.records,
    saved.records,
    'valid records survive; only malformed/duplicate ones are dropped',
  );
  assert.deepEqual(repaired.arc.actions, []);
  assert.strictEqual(
    normalizeState(state).arc,
    state.arc,
    'valid ARC data is never rewritten',
  );
  assert(validState(normalizeState({ ...state, arc: 'garbage' })));
}

// ---- Concurrency: the exact Grove compare-and-swap UPDATE ---------------------
{
  const sql = fs
    .readFileSync('app/api/planner/route.ts', 'utf8')
    .match(/'(UPDATE planners SET [^']+)'/)[1];
  assert.match(sql, /WHERE user_id=\? AND revision=\?/);
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE planners (user_id TEXT PRIMARY KEY, data TEXT, revision INTEGER)');
  db.prepare('INSERT INTO planners VALUES (?,?,0)').run('a', '{"memory":"v0"}');
  db.prepare('INSERT INTO planners VALUES (?,?,0)').run('b', '{"memory":"b0"}');
  const put = (user, data, revision) =>
    db.prepare(sql).run(data, user, revision).changes;
  assert.equal(put('a', '{"memory":"tab1"}', 0), 1, 'first writer wins');
  assert.equal(put('a', '{"memory":"tab2"}', 0), 0, 'stale second writer is rejected (409)');
  assert.equal(put('a', '{"memory":"from-b"}', 1) && 1, 1);
  assert.equal(
    db.prepare('SELECT data FROM planners WHERE user_id=?').get('b').data,
    '{"memory":"b0"}',
    'writes are scoped to the authenticated user row',
  );
  db.close();
}

// ---- Actions: expiry, duplicates, stale revision, Undo after a later edit ----
{
  const fixed = Date.parse(today + 'T09:00:00+05:30');
  const state = structuredClone(fixture.state);
  state.arc = { version: 1, actions: [], memory: saved };
  const action = {
    id: randomUUID(),
    runId: randomUUID(),
    kind: 'priority',
    revision: 3,
    expiresAt: fixed + 120000,
    before: { ...state.tasks[2] },
    after: { ...state.tasks[2], priority: 'high' },
    reason: 'Synthetic',
    sources: ['user:test'],
  };
  assert.throws(() => applyArcAction(structuredClone(state), action, 3, fixed + 130000), /stale/, 'expired');
  assert.throws(() => applyArcAction(structuredClone(state), action, 4, fixed), /stale/, 'stale revision');
  assert.throws(
    () => applyArcAction(structuredClone(state), { ...action, after: { ...action.after, id: 'ghost', title: 'x' }, before: { ...action.before, id: 'ghost', title: 'x' } }, 3, fixed),
    /changed/,
    'unknown task id',
  );
  const next = applyArcAction(structuredClone(state), action, 3, fixed);
  assert.throws(() => applyArcAction(next, action, 4, fixed), /already used|stale/, 'duplicate');
  const later = structuredClone(next);
  later.tasks[2].priority = 'low'; // user edits after ARC's change
  assert.throws(() => undoArcAction(later, action.id, 5), /no longer safe/, 'Undo refuses to overwrite newer edits');
  assert.equal(later.tasks[2].priority, 'low');
}

console.log(
  'PASS: Grove ARC-data hardening — IST + DST timezone math, Calendar/Clock slot and conflict rules, corrupt ARC data recovery, exact CAS UPDATE under concurrent writers, action expiry/duplicate/stale revision and unsafe Undo. (Calendar, companion and model checks now live in the ARC suites.)',
);
