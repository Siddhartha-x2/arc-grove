import { undoArcAction } from '@/lib/arc-state';
import { connectorAccess, json, readJson, saveConnectorState } from '../../access';

export const dynamic = 'force-dynamic';
// Grove connector v1: undo a receipt only if nothing changed since it was saved.
export async function POST(request: Request) {
  try {
    const a = await connectorAccess(request, 'tasks:write');
    if ('error' in a) return a.error;
    const body = await readJson(request, 2000);
    if (!body || typeof body.id !== 'string')
      return json({ error: 'Send the action id to undo.' }, 400);
    let next;
    try {
      next = undoArcAction(structuredClone(a.state), body.id, a.revision);
    } catch (e) {
      return json(
        { error: e instanceof Error ? e.message : 'Undo is not safe.' },
        409,
      );
    }
    const saved = await saveConnectorState(a.userId, a.revision, next);
    if (saved !== 'saved')
      return json({ error: 'Grove changed. Undo is no longer safe.' }, 409);
    return json({ revision: a.revision + 1, undone: body.id });
  } catch {
    return json({ error: 'Grove could not undo. Nothing changed.' }, 503);
  }
}
