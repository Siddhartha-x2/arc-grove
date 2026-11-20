import { plannerDb } from '@/db/raw';
import { normalizeState, type PlannerState } from '@/lib/planner';
import { validState } from '@/lib/validation';
import {
  grantAllows,
  parseConnectorToken,
  type ConnectorGrant,
  type ConnectorScope,
} from '@/lib/grove-connector';

export const json = (value: unknown, status = 200, headers = {}) =>
  Response.json(value, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      ...headers,
    },
  });
// Best-effort per-grant limit inside one Worker isolate. A durable global limit
// needs the Workers Rate Limiting binding (a config change requiring approval).
const windows = new Map<string, { start: number; reads: number; writes: number }>();
const LIMITS = { reads: 120, writes: 30 };
function limited(grantId: string, kind: 'reads' | 'writes', now = Date.now()) {
  let w = windows.get(grantId);
  if (!w || now - w.start >= 60000) {
    w = { start: now, reads: 0, writes: 0 };
    windows.set(grantId, w);
    if (windows.size > 1000) windows.delete(windows.keys().next().value!);
  }
  w[kind]++;
  return w[kind] > LIMITS[kind] ? Math.ceil((w.start + 60000 - now) / 1000) : 0;
}
type Access =
  | { error: Response }
  | { userId: string; revision: number; state: PlannerState; grant: ConnectorGrant };
// Bearer-token access for local agents. Browsers are refused: the API sends no
// CORS headers and any Origin header is rejected, so pages cannot drive it.
// With scope null the token is checked and the route checks the scope itself.
export async function connectorAccess(
  request: Request,
  scope: ConnectorScope | null,
  kind: 'reads' | 'writes' = 'reads',
): Promise<Access> {
  if (request.headers.get('origin'))
    return { error: json({ error: 'Use a local connector, not a browser.' }, 403) };
  const token = parseConnectorToken(request.headers.get('authorization'));
  if (!token) return { error: json({ error: 'Connector token required.' }, 401) };
  const row = await plannerDb()
    .prepare('SELECT data,revision FROM planners WHERE user_id=?')
    .bind(token.userId)
    .first<{ data: string; revision: number }>();
  if (!row) return { error: json({ error: 'Connector token is not valid.' }, 401) };
  const state: unknown = normalizeState(JSON.parse(row.data));
  if (!validState(state))
    return { error: json({ error: 'Planner could not be validated.' }, 409) };
  const grant = state.connectors?.arc;
  const allowed = await grantAllows(grant, token.id, token.secret, scope ?? 'tasks:read');
  if (allowed === 'invalid')
    return { error: json({ error: 'Connector token is not valid.' }, 401) };
  if (allowed === 'forbidden' && scope)
    return { error: json({ error: `This connector lacks ${scope}.` }, 403) };
  const wait = limited(grant!.id, kind);
  if (wait)
    return { error: json({ error: 'Too many connector requests. Slow down.' }, 429, { 'Retry-After': String(wait) }) };
  return { userId: token.userId, revision: row.revision, state, grant: grant! };
}
export const lacks = (grant: ConnectorGrant, scope: ConnectorScope) =>
  grant.scopes.includes(scope)
    ? null
    : json({ error: `This connector lacks ${scope}.` }, 403);
// Same compare-and-swap as the browser planner save.
export async function saveConnectorState(
  userId: string,
  revision: number,
  state: PlannerState,
) {
  if (!validState(state)) return 'invalid' as const;
  const result = await plannerDb()
    .prepare(
      'UPDATE planners SET data=?,revision=revision+1 WHERE user_id=? AND revision=?',
    )
    .bind(JSON.stringify(state), userId, revision)
    .run();
  return result.meta.changes ? ('saved' as const) : ('conflict' as const);
}
export async function readJson(request: Request, limit = 16000) {
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return null;
  const text = await request.text();
  if (text.length > limit) return null;
  try {
    const body: unknown = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
// Query helper for read endpoints: ?from=YYYY-MM-DD&days=N.
export function windowParams(request: Request, today: string, maxDays: number, defaultDays: number) {
  const url = new URL(request.url);
  const from = url.searchParams.get('from') || today;
  const days = Number(url.searchParams.get('days') || defaultDays);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
    new Date(from + 'T12:00:00Z').toISOString().slice(0, 10) !== from ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > maxDays
  )
    return null;
  return { from, days };
}
