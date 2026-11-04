import { applyArcAction } from '@/lib/arc-state';
import { connectorAccess, json, readJson, saveConnectorState } from '../../access';

export const dynamic = 'force-dynamic';
// Grove connector v1: apply one owner-approved, typed action. Grove re-validates
// it against the current planner (expected revision, unchanged task, expiry,
// unused id), records a receipt and saves with compare-and-swap.
export async function POST(request: Request) {
  try {
    const a = await connectorAccess(request, 'tasks:write');
    if ('error' in a) return a.error;
    const body = await readJson(request);
    if (!body || !body.action)
      return json({ error: 'Send one typed action.' }, 400);
    let next;
    try {
      next = applyArcAction(
        structuredClone(a.state),
        body.action as Parameters<typeof applyArcAction>[1],
        a.revision,
        Date.now(),
      );
    } catch (e) {
      return json(
        { error: e instanceof Error ? e.message : 'Action rejected.' },
        409,
      );
    }
    const saved = await saveConnectorState(a.userId, a.revision, next);
    if (saved === 'invalid')
      return json({ error: 'The result could not be validated.' }, 400);
    if (saved === 'conflict')
      return json({ error: 'Grove changed. Read tasks again.' }, 409);
    return json({
      revision: a.revision + 1,
      receipt: next.arc?.actions.at(-1),
    });
  } catch {
    return json({ error: 'Grove could not save. Nothing changed.' }, 503);
  }
}
