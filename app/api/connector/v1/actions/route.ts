import {
  applyConnectorOp,
  ConnectorError,
  OP_SCOPE,
  validConnectorRequest,
} from '@/lib/grove-connector-ops';
import { dateIST } from '@/lib/planner';
import {
  connectorAccess,
  json,
  lacks,
  readJson,
  saveConnectorState,
} from '../../access';

export const dynamic = 'force-dynamic';
// Grove connector v1: apply one owner-approved, typed operation with Grove's own
// rules, the caller's expected revision, a receipt and the compare-and-swap save.
// Retrying the same request id returns the original receipt (idempotent).
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    if (!validConnectorRequest(body))
      return json({ error: 'Send one valid typed operation.' }, 400);
    const a = await connectorAccess(request, null, 'writes');
    if ('error' in a) return a.error;
    const denied = lacks(a.grant, OP_SCOPE[body.op.type]);
    if (denied) return denied;
    let result;
    try {
      result = applyConnectorOp(structuredClone(a.state), body, a.revision, dateIST());
    } catch (e) {
      if (e instanceof ConnectorError) {
        if (e.code === 'duplicate')
          return json({ revision: a.revision, receipt: e.receipt, replay: true });
        return json({ error: e.message }, e.code === 'invalid' ? 400 : 409);
      }
      throw e;
    }
    const saved = await saveConnectorState(a.userId, a.revision, result.state);
    if (saved === 'invalid')
      return json({ error: 'The result could not be validated.' }, 400);
    if (saved === 'conflict')
      return json({ error: 'Grove changed. Read it again.' }, 409);
    return json({ revision: a.revision + 1, receipt: result.receipt });
  } catch {
    return json({ error: 'Grove could not save. Nothing changed.' }, 503);
  }
}
