// Grove connector operations: Grove's own semantics, receipts and safe Undo.
import './check-workflows.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const { applyConnectorOp, undoConnectorOp, validConnectorRequest, connectorSchedule, connectorFocus, ConnectorError } =
  await import('../work/workflow-tests/grove-connector-ops.mjs');
const { initialState, blocksFor } = await import('../work/workflow-tests/planner.mjs');
const { validState } = await import('../work/workflow-tests/validation.mjs');
const { arcTask } = await import('../work/workflow-tests/arc-state.mjs');

const today = '2026-11-04';
let state = initialState(false); // default routine blocks, so days inherit
state.tasks = [
  { id: 't-java', title: 'Java assignment', subject: 'Java', due: today, priority: 'high', done: false },
  { id: 't-port', title: 'Portfolio research', subject: 'Projects', due: '2026-11-07', priority: 'low', done: false },
];
let revision = 5;
const apply = (op, rev = revision) => {
  const r = applyConnectorOp(structuredClone(state), { id: randomUUID(), revision: rev, op }, revision, today);
  assert(validState(r.state), 'result validates');
  state = r.state;
  revision++;
  return r.receipt;
};
const undo = (id) => {
  state = undoConnectorOp(structuredClone(state), id);
  assert(validState(state));
  revision++;
};
const code = (fn) => {
  try {
    fn();
  } catch (e) {
    assert(e instanceof ConnectorError, String(e));
    return e.code;
  }
  return 'ok';
};
const original = structuredClone(state);

// Request validation.
assert(!validConnectorRequest({ id: 'x', revision: 1, op: { type: 'task.create' } }));
assert(!validConnectorRequest({ id: randomUUID(), revision: 1, op: { type: 'task.create', task: { title: 'x', due: today, subject: '', priority: 'urgent' } } }));
assert(!validConnectorRequest({ id: randomUUID(), revision: 1, op: { type: 'shell.exec', cmd: 'rm' } }));
assert(!validConnectorRequest({ id: randomUUID(), revision: 1, op: { type: 'task.update', taskId: 't-java', expected: {}, changes: { done: true } } }), 'only allowlisted fields');

// Create → Undo.
const created = apply({ type: 'task.create', task: { title: '  DSA practice ', due: '2026-11-05', subject: 'DSA', priority: 'medium' } });
const newTask = state.tasks.at(-1);
assert.equal(newTask.title, 'DSA practice');
assert.equal(newTask.id, created.id);
undo(created.id);
assert.deepEqual(state.tasks, original.tasks);
assert.equal(code(() => undoConnectorOp(structuredClone(state), created.id)), 'conflict', 'undo once');

// Stale revision and changed task are refused; nothing changes.
const java = arcTask(state.tasks[0]);
assert.equal(code(() => applyConnectorOp(structuredClone(state), { id: randomUUID(), revision: revision - 1, op: { type: 'task.complete', taskId: 't-java', expected: java } }, revision, today)), 'conflict');
assert.equal(code(() => applyConnectorOp(structuredClone(state), { id: randomUUID(), revision, op: { type: 'task.complete', taskId: 't-java', expected: { ...java, title: 'old' } } }, revision, today)), 'conflict');

// Duplicate request id returns the original receipt.
const id = randomUUID();
const first = applyConnectorOp(structuredClone(state), { id, revision, op: { type: 'task.update', taskId: 't-port', expected: arcTask(state.tasks[1]), changes: { priority: 'high' } } }, revision, today);
state = first.state;
revision++;
const dup = (() => {
  try {
    applyConnectorOp(structuredClone(state), { id, revision, op: { type: 'task.update', taskId: 't-port', expected: arcTask(state.tasks[1]), changes: { priority: 'low' } } }, revision, today);
  } catch (e) {
    return e;
  }
})();
assert.equal(dup.code, 'duplicate');
assert.equal(dup.receipt.id, id);
undo(id);

// Reschedule later records Grove's postponed history; Undo removes it.
const historyBefore = state.dailyPilot?.history.length ?? 0;
const moved = apply({ type: 'task.update', taskId: 't-port', expected: arcTask(state.tasks[1]), changes: { due: '2026-11-09' } });
assert.equal(state.dailyPilot.history.at(-1).action, 'postponed');
undo(moved.id);
assert.equal(state.dailyPilot.history.length, historyBefore);
assert.equal(state.tasks[1].due, '2026-11-07');

// Complete uses Grove's completion; Undo reopens and drops the history entry.
const done = apply({ type: 'task.complete', taskId: 't-java', expected: arcTask(state.tasks[0]) });
assert.equal(state.tasks[0].done, true);
assert.equal(state.tasks[0].completedAt, today);
assert.equal(code(() => applyConnectorOp(structuredClone(state), { id: randomUUID(), revision, op: { type: 'task.complete', taskId: 't-java', expected: arcTask(state.tasks[0]) } }, revision, today)), 'conflict');
undo(done.id);
assert.deepEqual(state.tasks[0], original.tasks[0]);
assert.equal(state.dailyPilot.history.length, historyBefore);

// Delete → Undo restores in place; Undo refused if the id reappeared.
const del = apply({ type: 'task.delete', taskId: 't-java', expected: arcTask(state.tasks[0]) });
assert(!state.tasks.some((t) => t.id === 't-java'));
undo(del.id);
assert.deepEqual(state.tasks, original.tasks);

// Undo refused after a newer Grove edit to the same task.
const pr = apply({ type: 'task.update', taskId: 't-java', expected: arcTask(state.tasks[0]), changes: { priority: 'low' } });
state.tasks[0].title = 'Java assignment (edited in Grove)';
assert.equal(code(() => undoConnectorOp(structuredClone(state), pr.id)), 'conflict');
state.tasks[0] = { ...original.tasks[0] };

// Clock blocks: first change materialises the inherited routine day; overlaps refused.
const date = '2026-11-06';
const inherited = blocksFor(state, date);
assert(inherited.length > 0 && !state.days[date]);
const free = (() => {
  for (let s = 0; s < 24; s += 0.5)
    if (!inherited.some((b) => s < b.e && s + 0.5 > b.s)) return s;
})();
const overlapStart = inherited[0].s;
assert.equal(code(() => applyConnectorOp(structuredClone(state), { id: randomUUID(), revision, op: { type: 'block.set', date, block: { id: 'b-new', s: overlapStart, e: overlapStart + 0.5, title: 'Clash', color: 2 }, expected: null } }, revision, today)), 'conflict', 'overlap refused');
assert.equal(code(() => applyConnectorOp(structuredClone(state), { id: randomUUID(), revision, op: { type: 'block.set', date, block: { id: 'b-new', s: free, e: free + 0.5, title: 'Focus', color: 2, taskId: 'nope' }, expected: null } }, revision, today)), 'invalid', 'unknown linked task');
const set = apply({ type: 'block.set', date, block: { id: 'b-new', s: free, e: free + 0.5, title: 'Focus: Portfolio', color: 2, taskId: 't-port' }, expected: null });
assert.equal(state.days[date].length, inherited.length + 1);
const sched = connectorSchedule(state, date, 2);
assert.equal(sched[0].source, 'day');
assert(sched[0].blocks.some((b) => b.id === 'b-new' && b.start === free * 60 && b.taskId === 't-port'));
assert.equal(sched[1].source, 'routine');
// Move the block, then delete it, then undo each in reverse.
const moveTo = (() => {
  for (let s = 0; s < 24; s += 0.5)
    if (s !== free && !state.days[date].some((b) => b.id !== 'b-new' && s < b.e && s + 0.5 > b.s)) return s;
})();
const mv = apply({ type: 'block.set', date, block: { id: 'b-new', s: moveTo, e: moveTo + 0.5, title: 'Focus: Portfolio', color: 2, taskId: 't-port' }, expected: { id: 'b-new', s: free, e: free + 0.5, title: 'Focus: Portfolio', color: 2, taskId: 't-port' } });
const rm = apply({ type: 'block.delete', date, blockId: 'b-new', expected: { id: 'b-new', s: moveTo, e: moveTo + 0.5, title: 'Focus: Portfolio', color: 2, taskId: 't-port' } });
assert.equal(code(() => undoConnectorOp(structuredClone(state), mv.id)), 'conflict', 'out-of-order undo refused');
undo(rm.id);
undo(mv.id);
undo(set.id);
assert(!state.days[date], 'inherited routine day restored');

// Receipts are capped and the state still validates.
for (let i = 0; i < 105; i++) {
  const r = apply({ type: 'task.update', taskId: 't-port', expected: arcTask(state.tasks[1]), changes: { priority: i % 2 ? 'low' : 'medium' } });
  assert(r);
}
assert.equal(state.connectors.receipts.length, 100);

// Focus projection.
state.sessions = [{ id: 's1', date: today, minutes: 25, task: 'Java' }, { id: 's0', date: '2026-10-01', minutes: 50, task: 'Old' }];
const f = connectorFocus(state, '2026-10-29');
assert.equal(f.totalMinutes, 25);
assert.equal(f.sessions.length, 1);
console.log('PASS: Grove connector operations — validation, create/update/complete/delete with Grove history semantics, stale/changed/duplicate handling, Clock block set/move/delete with overlap and inheritance rules, safe ordered Undo, receipt cap, schedule and focus projections.');
