// Grove connector v1 operations: typed, owner-approved changes from an external
// agent, applied with Grove's own semantics (task history, block overlap rules)
// and recorded as server-side receipts for safe Undo. Pure functions: the API
// routes add authentication, scopes and the compare-and-swap save.
import type { Block, PlannerState, Task } from './planner';
import { blockError, blocksFor } from './planner';
import { recordTask, togglePilotTask } from './daily-pilot';
import { arcDate, arcObject, type ArcTask } from './arc-contract';
import { arcTask } from './arc-state';
import type { ConnectorScope } from './grove-connector';

type Priority = Task['priority'];
type TaskFields = { title: string; due: string; subject: string; priority: Priority };
type BlockInput = { id: string; s: number; e: number; title: string; color: number; taskId?: string };
export type ConnectorOp =
  | { type: 'task.create'; task: TaskFields }
  | { type: 'task.update'; taskId: string; expected: ArcTask; changes: Partial<TaskFields> }
  | { type: 'task.complete'; taskId: string; expected: ArcTask }
  | { type: 'task.delete'; taskId: string; expected: ArcTask }
  | { type: 'block.set'; date: string; block: BlockInput; expected: BlockInput | null }
  | { type: 'block.delete'; date: string; blockId: string; expected: BlockInput };
export type ConnectorRequest = { id: string; revision: number; op: ConnectorOp };
type History = NonNullable<PlannerState['dailyPilot']>['history'][number];
export type ConnectorReceipt = {
  id: string;
  type: ConnectorOp['type'];
  at: string;
  status: 'committed' | 'undone';
  revision: number;
  task?: { before: Task | null; after: Task | null; index: number };
  day?: { date: string; before: Block[] | null; after: Block[] };
  history?: History | null;
};
export class ConnectorError extends Error {
  constructor(
    public code: 'invalid' | 'conflict' | 'duplicate',
    message: string,
    public receipt?: ConnectorReceipt,
  ) {
    super(message);
  }
}
export const OP_SCOPE: Record<ConnectorOp['type'], ConnectorScope> = {
  'task.create': 'tasks:write',
  'task.update': 'tasks:write',
  'task.complete': 'tasks:write',
  'task.delete': 'tasks:delete',
  'block.set': 'schedule:write',
  'block.delete': 'schedule:write',
};
const invalid = (m: string) => new ConnectorError('invalid', m);
const conflict = (m: string) => new ConnectorError('conflict', m);
const str = (v: unknown, max: number): v is string =>
  typeof v === 'string' &&
  v.length <= max &&
  !v.split('').some((c) => c.charCodeAt(0) < 32);
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(v);
const priority = (v: unknown): v is Priority => v === 'high' || v === 'medium' || v === 'low';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const blockView = (b: Block): BlockInput => ({
  id: b.id,
  s: b.s,
  e: b.e,
  title: b.title,
  color: b.color,
  ...(b.taskId ? { taskId: b.taskId } : {}),
});
function validFields(v: unknown, partial: boolean): v is Partial<TaskFields> {
  if (!arcObject(v)) return false;
  const keys = Object.keys(v);
  if (!keys.every((k) => ['title', 'due', 'subject', 'priority'].includes(k))) return false;
  if (!partial && keys.length !== 4) return false;
  if (partial && !keys.length) return false;
  return (
    (v.title === undefined || (str(v.title, 200) && !!v.title.trim())) &&
    (v.due === undefined || arcDate(v.due)) &&
    (v.subject === undefined || str(v.subject, 60)) &&
    (v.priority === undefined || priority(v.priority))
  );
}
function validBlock(v: unknown): v is BlockInput {
  return (
    arcObject(v) &&
    Object.keys(v).every((k) => ['id', 's', 'e', 'title', 'color', 'taskId'].includes(k)) &&
    str(v.id, 80) &&
    !!v.id &&
    typeof v.s === 'number' &&
    typeof v.e === 'number' &&
    Number.isFinite(v.s) &&
    Number.isFinite(v.e) &&
    v.s >= 0 &&
    v.e <= 24 &&
    v.e > v.s &&
    str(v.title, 80) &&
    !!v.title.trim() &&
    Number.isInteger(v.color) &&
    Number(v.color) >= 0 &&
    Number(v.color) <= 9 &&
    (v.taskId === undefined || str(v.taskId, 80))
  );
}
export function validConnectorRequest(v: unknown): v is ConnectorRequest {
  if (!arcObject(v) || !uuid(v.id) || !Number.isSafeInteger(v.revision) || !arcObject(v.op))
    return false;
  const op = v.op;
  switch (op.type) {
    case 'task.create':
      return validFields(op.task, false);
    case 'task.update':
      return str(op.taskId, 80) && arcObject(op.expected) && validFields(op.changes, true);
    case 'task.complete':
    case 'task.delete':
      return str(op.taskId, 80) && arcObject(op.expected);
    case 'block.set':
      return arcDate(op.date) && validBlock(op.block) && (op.expected === null || validBlock(op.expected));
    case 'block.delete':
      return arcDate(op.date) && str(op.blockId, 80) && validBlock(op.expected);
    default:
      return false;
  }
}
const receiptsOf = (state: PlannerState) => state.connectors?.receipts ?? [];
export function applyConnectorOp(
  state: PlannerState,
  request: ConnectorRequest,
  revision: number,
  today: string,
  now = Date.now(),
): { state: PlannerState; receipt: ConnectorReceipt } {
  if (!validConnectorRequest(request)) throw invalid('This Grove change is not valid.');
  const previous = receiptsOf(state).find((r) => r.id === request.id);
  if (previous) throw new ConnectorError('duplicate', 'Already applied.', previous);
  if (request.revision !== revision) throw conflict('Grove changed since this was prepared. Read it again.');
  const op = request.op;
  const receipt: ConnectorReceipt = {
    id: request.id,
    type: op.type,
    at: new Date(now).toISOString(),
    status: 'committed',
    revision: revision + 1,
  };
  if (op.type.startsWith('task.')) {
    if (op.type === 'task.create') {
      const task: Task = { id: request.id, ...(op.task as TaskFields), title: op.task.title.trim(), done: false };
      if (state.tasks.some((t) => t.id === task.id)) throw conflict('This task already exists.');
      state.tasks.push(task);
      receipt.task = { before: null, after: structuredClone(task), index: state.tasks.length - 1 };
    } else {
      const index = state.tasks.findIndex((t) => t.id === (op as { taskId: string }).taskId);
      const current = state.tasks[index];
      if (!current || !same(arcTask(current), (op as { expected: ArcTask }).expected))
        throw conflict('That task changed in Grove. Read it again.');
      const before = structuredClone(current);
      let history: History | null = null;
      const lastHistory = () => state.dailyPilot?.history.at(-1) ?? null;
      if (op.type === 'task.delete') {
        state.tasks.splice(index, 1);
        receipt.task = { before, after: null, index };
      } else if (op.type === 'task.complete') {
        if (current.done) throw conflict('That task is already complete.');
        togglePilotTask(state, current.id, today);
        history = lastHistory();
      } else if (op.type === 'task.update') {
        const changes = op.changes;
        if (Object.entries(changes).every(([k, v]) => current[k as keyof Task] === v))
          throw invalid('That change would not alter the task.');
        if (current.done) throw conflict('Reopen a completed task in Grove before changing it.');
        if (changes.due && changes.due > current.due) {
          recordTask(state, current, today, 'postponed', changes.due);
          history = lastHistory();
        }
        Object.assign(current, changes, changes.title ? { title: changes.title.trim() } : {});
      }
      if (op.type !== 'task.delete') receipt.task = { before, after: structuredClone(state.tasks[index]), index };
      receipt.history = history;
    }
  } else {
    const date = (op as { date: string }).date;
    const before = state.days[date] ? structuredClone(state.days[date]) : null;
    const list = blocksFor(state, date).map((b) => ({ ...b }));
    if (op.type === 'block.set') {
      const existing = list.find((b) => b.id === op.block.id) ?? null;
      if (!same(existing && blockView(existing), op.expected))
        throw conflict('That Clock block changed in Grove. Read the schedule again.');
      if (op.block.taskId && !state.tasks.some((t) => t.id === op.block.taskId))
        throw invalid('The linked task does not exist.');
      const block: Block = { ...op.block, title: op.block.title.trim() };
      const error = blockError(block, list);
      if (error) throw conflict(error);
      state.days[date] = [...list.filter((b) => b.id !== block.id), block].sort((a, b) => a.s - b.s);
    } else if (op.type === 'block.delete') {
      const existing = list.find((b) => b.id === op.blockId);
      if (!existing || !same(blockView(existing), op.expected))
        throw conflict('That Clock block changed in Grove. Read the schedule again.');
      state.days[date] = list.filter((b) => b.id !== op.blockId);
    }
    receipt.day = { date, before, after: structuredClone(state.days[date]) };
  }
  state.connectors = {
    ...(state.connectors ?? { version: 1 }),
    version: 1,
    receipts: [...receiptsOf(state), receipt].slice(-100),
  };
  return { state, receipt };
}
// Undo only when the affected task or day is exactly as the receipt left it,
// so newer changes made in Grove are never silently overwritten.
export function undoConnectorOp(state: PlannerState, id: string) {
  const receipt = receiptsOf(state).find((r) => r.id === id);
  if (!receipt || receipt.status !== 'committed') throw conflict('Nothing to undo for that id.');
  if (receipt.task) {
    const { before, after, index } = receipt.task;
    const key = (after ?? before)!.id;
    const i = state.tasks.findIndex((t) => t.id === key);
    if (after === null) {
      if (i >= 0) throw conflict('A task with that id exists again. Undo is not safe.');
      state.tasks.splice(Math.min(index, state.tasks.length), 0, structuredClone(before!));
    } else {
      if (i < 0 || !same(state.tasks[i], after)) throw conflict('That task changed since. Undo is not safe.');
      if (before) state.tasks[i] = structuredClone(before);
      else state.tasks.splice(i, 1);
    }
    if (receipt.history && state.dailyPilot) {
      const h = state.dailyPilot.history.findLastIndex((x) => same(x, receipt.history));
      if (h >= 0) state.dailyPilot.history.splice(h, 1);
    }
  } else if (receipt.day) {
    const { date, before, after } = receipt.day;
    if (!same(state.days[date] ?? null, after)) throw conflict('That day’s schedule changed since. Undo is not safe.');
    if (before) state.days[date] = structuredClone(before);
    else delete state.days[date];
  }
  receipt.status = 'undone';
  return state;
}
// Read projections. Times are minutes from local midnight in the planner zone.
export function connectorSchedule(state: PlannerState, from: string, days: number) {
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(Date.parse(from + 'T12:00:00Z') + i * 86400000).toISOString().slice(0, 10);
    return {
      date,
      source: state.days[date] ? 'day' : 'routine',
      blocks: blocksFor(state, date).map((b) => ({
        id: b.id,
        start: Math.round(b.s * 60),
        end: Math.round(b.e * 60),
        title: b.title,
        color: b.color,
        ...(b.taskId ? { taskId: b.taskId } : {}),
      })),
    };
  });
}
export function connectorFocus(state: PlannerState, from: string) {
  const sessions = state.sessions
    .filter((s) => s.date >= from)
    .slice(-200)
    .map((s) => ({ date: s.date, minutes: s.minutes, task: s.task }));
  return {
    sessions,
    totalMinutes: sessions.reduce((n, s) => n + s.minutes, 0),
    dailyGoalMinutes: state.goal,
    focusMinutes: state.focusMinutes,
    routine: state.routine,
    timer: state.timer
      ? { mode: state.timer.mode, task: state.timer.task, running: state.timer.end !== null }
      : null,
  };
}
export function validConnectorReceipts(v: unknown): v is ConnectorReceipt[] {
  return (
    Array.isArray(v) &&
    v.length <= 100 &&
    v.every(
      (r) =>
        arcObject(r) &&
        uuid(r.id) &&
        typeof r.type === 'string' &&
        r.type in OP_SCOPE &&
        (r.status === 'committed' || r.status === 'undone') &&
        Number.isSafeInteger(r.revision) &&
        (arcObject(r.task) || arcObject(r.day)),
    )
  );
}
