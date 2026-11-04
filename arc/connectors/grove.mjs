// Grove connector for the standalone ARC agent. Talks only to Grove's
// documented connector API (/api/connector/v1) with a scoped, revocable token.
// No database access, no browser session, no Grove tab required.
import { randomUUID } from 'node:crypto';

export const GROVE_CAPABILITIES = [
  { tool: 'grove.list_tasks', scope: 'tasks:read', effect: 'read' },
  { tool: 'grove.reschedule_task', scope: 'tasks:write', effect: 'change, needs confirmation' },
  { tool: 'grove.set_priority', scope: 'tasks:write', effect: 'change, needs confirmation' },
];
export function validGroveUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return (
    (url.protocol === 'https:' || (url.protocol === 'http:' && local)) &&
    !url.username &&
    !url.password &&
    url.pathname === '/' &&
    !url.search &&
    !url.hash
  );
}
const TASK_KEYS = ['id', 'title', 'due', 'subject', 'priority', 'done'];
const task = (t) => Object.fromEntries(TASK_KEYS.map((k) => [k, t[k]]));
const same = (a, b) => TASK_KEYS.every((k) => a[k] === b[k]);

export function createGroveConnector({ baseUrl, token, fetchImpl = fetch, now = Date.now }) {
  if (!validGroveUrl(baseUrl)) throw new Error('Use an https Grove address (http only on localhost).');
  const origin = new URL(baseUrl).origin;
  async function call(path, init = {}) {
    let r;
    try {
      r = await fetchImpl(origin + path, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
      });
    } catch {
      throw Object.assign(new Error('Grove is unavailable right now.'), { code: 'unavailable' });
    }
    let body = null;
    try {
      body = await r.json();
    } catch {}
    if (r.status === 401)
      throw Object.assign(new Error('Grove rejected ARC’s connector token. Reconnect Grove.'), { code: 'unauthorized' });
    if (r.status === 403)
      throw Object.assign(new Error(body?.error || 'ARC lacks permission for that in Grove.'), { code: 'forbidden' });
    if (r.status === 409)
      throw Object.assign(new Error(body?.error || 'Grove changed. Nothing was saved.'), { code: 'conflict' });
    if (!r.ok) throw Object.assign(new Error('Grove is unavailable right now.'), { code: 'unavailable' });
    return body;
  }
  async function listTasks() {
    const data = await call('/api/connector/v1/tasks');
    if (!Number.isSafeInteger(data?.revision) || !Array.isArray(data.tasks))
      throw new Error('Grove returned an unexpected task list.');
    return { revision: data.revision, today: data.today, tasks: data.tasks.map(task) };
  }
  return {
    name: 'grove',
    capabilities: GROVE_CAPABILITIES,
    async status() {
      try {
        const { tasks } = await listTasks();
        return { state: 'connected', tasks: tasks.length };
      } catch (e) {
        return { state: e.code ?? 'error', message: e.message };
      }
    },
    listTasks,
    // Builds the typed action from a fresh read at confirmation time, so Grove's
    // revision check and the unchanged-task check use current data.
    async applyChange({ kind, before, changes }) {
      const fresh = await listTasks();
      const current = fresh.tasks.find((t) => t.id === before.id);
      if (!current || !same(current, before))
        throw Object.assign(new Error('That Grove task changed since ARC proposed this. Nothing was saved.'), { code: 'conflict' });
      const action = {
        id: randomUUID(),
        runId: randomUUID(),
        kind,
        revision: fresh.revision,
        expiresAt: now() + 120000,
        before: task(current),
        after: { ...task(current), ...changes },
        reason: 'Confirmed by you in ARC.',
        sources: ['grove:task:' + current.id, 'arc:user-confirmed'],
      };
      const result = await call('/api/connector/v1/actions', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      return { receiptId: action.id, revision: result.revision, after: action.after };
    },
    undo: (id) =>
      call('/api/connector/v1/undo', { method: 'POST', body: JSON.stringify({ id }) }),
  };
}
