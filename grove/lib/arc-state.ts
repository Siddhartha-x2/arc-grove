import type { PlannerState, Task } from './planner';
import { dateIST, blocksFor, hourIST } from './planner';
import { recordTask } from './daily-pilot';
import {
  validArcAction,
  type ArcAction,
  type ArcTask,
  type ArcReceipt,
} from './arc-contract';
export const arcTask = (task: Task): ArcTask => ({
  id: task.id,
  title: task.title,
  due: task.due,
  subject: task.subject,
  priority: task.priority,
  done: task.done,
});
const sameTask = (a: ArcTask, b: ArcTask | null) =>
  !!b &&
  (Object.keys(a) as (keyof ArcTask)[]).every((key) => a[key] === b[key]);
export function applyArcAction(
  state: PlannerState,
  action: ArcAction,
  revision: number,
  now: number,
) {
  if (
    !validArcAction(action) ||
    action.revision !== revision ||
    action.expiresAt <= now ||
    action.expiresAt > now + 300000 ||
    state.arc?.actions.some((r) => r.id === action.id)
  )
    throw new Error(
      'This ARC approval is stale, invalid or already used. Prepare a fresh review.',
    );
  const existing = state.tasks.find((t) => t.id === action.after.id);
  const inheritedDay = action.reservation
    ? !Object.hasOwn(state.days, action.reservation.date)
    : false;
  if (action.kind === 'create') {
    if (existing)
      throw new Error('This task already exists. Nothing was duplicated.');
    state.tasks.push({ ...action.after });
  } else {
    if (!existing || !sameTask(arcTask(existing), action.before))
      throw new Error('The original task changed. Review it again.');
    if (action.kind === 'reserve') {
      const r = action.reservation!;
      const blocks = blocksFor(state, r.date);
      if (
        r.date !== dateIST(now) ||
        r.start < Math.ceil(hourIST(now) * 60) ||
        blocks.some(
          (b) => b.id === r.id || (b.s * 60 < r.end && b.e * 60 > r.start),
        )
      )
        throw new Error(
          'This focus reservation is past or conflicts with your planner. Prepare a fresh review.',
        );
      state.days[r.date] = [
        ...blocks.map((b) => ({ ...b })),
        {
          id: r.id,
          s: r.start / 60,
          e: r.end / 60,
          title: existing.title,
          color: 2,
          taskId: existing.id,
        },
      ];
    }
    if (action.kind === 'reschedule' && action.after.due > existing.due)
      recordTask(state, existing, dateIST(now), 'postponed', action.after.due);
    existing.due = action.after.due;
    existing.priority = action.after.priority;
  }
  const receipt: ArcReceipt = {
    id: action.id,
    runId: action.runId,
    kind: action.kind,
    before: action.before,
    after: action.after,
    revision: revision + 1,
    at: new Date(now).toISOString(),
    status: 'committed',
    ...(action.reservation ? { reservation: action.reservation } : {}),
    ...(action.reservation ? { inheritedDay } : {}),
  };
  state.arc = {
    ...state.arc,
    version: 1,
    actions: [...(state.arc?.actions ?? []), receipt].slice(-100),
  };
  return state;
}
export function undoArcAction(
  state: PlannerState,
  id: string,
  revision: number,
) {
  const receipt = state.arc?.actions.find((r) => r.id === id);
  const index = state.tasks.findIndex((t) => t.id === receipt?.after.id);
  if (
    !receipt ||
    receipt.status !== 'committed' ||
    receipt.revision !== revision ||
    index < 0 ||
    !sameTask(arcTask(state.tasks[index]), receipt.after)
  )
    throw new Error('Your planner changed. ARC Undo is no longer safe.');
  if (receipt.kind === 'reserve') {
    const r = receipt.reservation!;
    const block = state.days[r.date]?.find((b) => b.id === r.id);
    if (
      !block ||
      block.s * 60 !== r.start ||
      block.e * 60 !== r.end ||
      block.taskId !== receipt.after.id ||
      block.title !== receipt.after.title ||
      block.color !== 2
    )
      throw new Error(
        'The reserved block changed. ARC Undo is no longer safe.',
      );
    if (receipt.inheritedDay) delete state.days[r.date];
    else state.days[r.date] = state.days[r.date].filter((b) => b.id !== r.id);
  } else if (receipt.before)
    state.tasks[index] = { ...state.tasks[index], ...receipt.before };
  else state.tasks.splice(index, 1);
  receipt.status = 'undone';
  return state;
}
