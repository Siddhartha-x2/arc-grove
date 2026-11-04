import { plannerDb } from '@/db/raw';
import { normalizeState, type PlannerState } from '@/lib/planner';
import { validState } from '@/lib/validation';
import {
  grantAllows,
  parseConnectorToken,
  type ConnectorScope,
} from '@/lib/grove-connector';

export const json = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
type Access =
  | { error: Response }
  | { userId: string; revision: number; state: PlannerState };
// Bearer-token access for local agents. Browsers are refused: the API sends no
// CORS headers and any Origin header is rejected, so pages cannot drive it.
export async function connectorAccess(
  request: Request,
  scope: ConnectorScope,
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
  const allowed = await grantAllows(
    state.connectors?.arc,
    token.id,
    token.secret,
    scope,
  );
  if (allowed === 'invalid')
    return { error: json({ error: 'Connector token is not valid.' }, 401) };
  if (allowed === 'forbidden')
    return { error: json({ error: `This connector lacks ${scope}.` }, 403) };
  return { userId: token.userId, revision: row.revision, state };
}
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
