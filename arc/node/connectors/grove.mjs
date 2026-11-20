// Grove connector for the standalone ARC agent. Talks only to Grove's
// documented connector API (/api/connector/v1) with a scoped, revocable token.
// No database access, no browser session, no Grove tab required.
import { validZone } from '../core/time.mjs';

export const GROVE_CAPABILITIES = [
  { tool: 'grove.list_tasks', scope: 'tasks:read', effect: 'read' },
  { tool: 'grove.create_task', scope: 'tasks:write', effect: 'change, needs confirmation' },
  { tool: 'grove.reschedule_task', scope: 'tasks:write', effect: 'change, needs confirmation' },
  { tool: 'grove.set_priority', scope: 'tasks:write', effect: 'change, needs confirmation' },
  { tool: 'grove.complete_task', scope: 'tasks:write', effect: 'change, needs confirmation' },
  { tool: 'grove.delete_task', scope: 'tasks:delete', effect: 'delete, needs confirmation' },
  { tool: 'grove.show_schedule', scope: 'schedule:read', effect: 'read' },
  { tool: 'grove.schedule_block', scope: 'schedule:write', effect: 'change, needs confirmation' },
  { tool: 'grove.remove_block', scope: 'schedule:write', effect: 'change, needs confirmation' },
  { tool: 'grove.focus_summary', scope: 'focus:read', effect: 'read' },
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
export const taskView = (t) => Object.fromEntries(TASK_KEYS.map((k) => [k, t[k]]));
export const sameTask = (a, b) => TASK_KEYS.every((k) => a?.[k] === b?.[k]);

export function createGroveConnector({ baseUrl, token, fetchImpl = fetch }) {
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
    const fail = (code, fallback) =>
      Object.assign(new Error(body?.error || fallback), { code });
    if (r.status === 401)
      throw Object.assign(new Error('Grove rejected ARC’s key (revoked or replaced). Reconnect Grove in its Settings.'), { code: 'unauthorized' });
    if (r.status === 403) throw fail('forbidden', 'ARC lacks permission for that in Grove.');
    if (r.status === 409) throw fail('conflict', 'Grove changed. Nothing was saved.');
    if (r.status === 429) throw fail('rate-limited', 'Grove asked ARC to slow down. Try again shortly.');
    if (!r.ok) throw fail('unavailable', 'Grove is unavailable right now.');
    return body;
  }
  async function listTasks() {
    const data = await call('/api/connector/v1/tasks');
    if (!Number.isSafeInteger(data?.revision) || !Array.isArray(data.tasks))
      throw new Error('Grove returned an unexpected task list.');
    return {
      revision: data.revision,
      today: data.today,
      timezone: typeof data.timezone === 'string' && validZone(data.timezone) ? data.timezone : undefined,
      tasks: data.tasks.map(taskView),
    };
  }
  async function schedule(from, days = 1) {
    const q = new URLSearchParams({ ...(from ? { from } : {}), days: String(days) });
    const data = await call('/api/connector/v1/schedule?' + q);
    if (!Number.isSafeInteger(data?.revision) || !Array.isArray(data.days))
      throw new Error('Grove returned an unexpected schedule.');
    return data;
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
    schedule,
    focus: (days = 7) => call('/api/connector/v1/focus?days=' + days),
    // One typed operation; `id` doubles as the idempotency key and receipt id.
    submit: (id, revision, op) =>
      call('/api/connector/v1/actions', { method: 'POST', body: JSON.stringify({ id, revision, op }) }),
    undo: (id) =>
      call('/api/connector/v1/undo', { method: 'POST', body: JSON.stringify({ id }) }),
  };
}
