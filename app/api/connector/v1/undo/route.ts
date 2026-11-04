import {
  ConnectorError,
  OP_SCOPE,
  undoConnectorOp,
} from '@/lib/grove-connector-ops';
import {
  connectorAccess,
  json,
  lacks,
  readJson,
  saveConnectorState,
} from '../../access';

export const dynamic = 'force-dynamic';
// Grove connector v1: undo a receipt only if the affected task or day is still
// exactly as the operation left it; newer Grove changes are never overwritten.
export async function POST(request: Request) {
  try {
    const body = await readJson(request, 2000);
    if (!body || typeof body.id !== 'string')
      return json({ error: 'Send the receipt id to undo.' }, 400);
    const a = await connectorAccess(request, null, 'writes');
    if ('error' in a) return a.error;
    const receipt = a.state.connectors?.receipts?.find((r) => r.id === body.id);
    if (!receipt) return json({ error: 'Nothing to undo for that id.' }, 409);
    const denied = lacks(a.grant, OP_SCOPE[receipt.type]);
    if (denied) return denied;
    let next;
    try {
      next = undoConnectorOp(structuredClone(a.state), body.id);
    } catch (e) {
      if (e instanceof ConnectorError) return json({ error: e.message }, 409);
      throw e;
    }
    const saved = await saveConnectorState(a.userId, a.revision, next);
    if (saved !== 'saved')
      return json({ error: 'Grove changed. Undo is no longer safe.' }, 409);
    return json({ revision: a.revision + 1, undone: body.id });
  } catch {
    return json({ error: 'Grove could not undo. Nothing changed.' }, 503);
  }
}
