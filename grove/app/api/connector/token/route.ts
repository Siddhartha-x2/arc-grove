import { getGroveUser } from '@/app/grove-auth';
import { plannerDb } from '@/db/raw';
import { normalizeState } from '@/lib/planner';
import {
  issueConnectorToken,
  publicGrant,
  validScopes,
} from '@/lib/grove-connector';
import { json, readJson, saveConnectorState } from '../access';

export const dynamic = 'force-dynamic';
// Signed-in owner manages the single ARC connector grant. Issuing replaces
// (rotates) any previous grant; the token is returned exactly once.
async function owner(request: Request, write: boolean) {
  const user = await getGroveUser();
  if (!user) return { error: json({ error: 'Sign in to Grove first.' }, 401) };
  if (write && request.headers.get('origin') !== new URL(request.url).origin)
    return { error: json({ error: 'Request origin is not allowed.' }, 403) };
  const row = await plannerDb()
    .prepare('SELECT data,revision FROM planners WHERE user_id=?')
    .bind(user.userId)
    .first<{ data: string; revision: number }>();
  if (!row)
    return { error: json({ error: 'Open Grove Home once first.' }, 409) };
  return {
    userId: user.userId,
    revision: row.revision,
    state: normalizeState(JSON.parse(row.data)),
  };
}
export async function GET(request: Request) {
  const o = await owner(request, false);
  if ('error' in o) return o.error;
  return json(publicGrant(o.state.connectors?.arc));
}
export async function POST(request: Request) {
  const o = await owner(request, true);
  if ('error' in o) return o.error;
  const body = await readJson(request, 2000);
  if (!body || !validScopes(body.scopes))
    return json({ error: 'Choose one or more valid connector permissions.' }, 400);
  const { token, grant } = await issueConnectorToken(o.userId, body.scopes);
  const saved = await saveConnectorState(o.userId, o.revision, {
    ...o.state,
    // Rotation keeps receipts so earlier ARC changes stay undoable.
    connectors: { ...o.state.connectors, version: 1, arc: grant },
  });
  if (saved !== 'saved')
    return json({ error: 'Your planner changed. Try again.' }, 409);
  return json({ token, ...publicGrant(grant) });
}
export async function DELETE(request: Request) {
  const o = await owner(request, true);
  if ('error' in o) return o.error;
  const next = { ...o.state };
  const receipts = o.state.connectors?.receipts;
  if (receipts?.length) next.connectors = { version: 1, receipts };
  else delete next.connectors;
  const saved = await saveConnectorState(o.userId, o.revision, next);
  if (saved !== 'saved')
    return json({ error: 'Your planner changed. Try again.' }, 409);
  return json({ connected: false });
}
