import { connectorFocus } from '@/lib/grove-connector-ops';
import { dateIST, shiftDate } from '@/lib/planner';
import { connectorAccess, json } from '../../access';

export const dynamic = 'force-dynamic';
// Grove connector v1: recorded focus sessions and planning settings (?days=1..30).
export async function GET(request: Request) {
  try {
    const a = await connectorAccess(request, 'focus:read');
    if ('error' in a) return a.error;
    const days = Number(new URL(request.url).searchParams.get('days') || 7);
    if (!Number.isInteger(days) || days < 1 || days > 30)
      return json({ error: 'Use days=1..30.' }, 400);
    const today = dateIST();
    return json({
      revision: a.revision,
      today,
      ...connectorFocus(a.state, shiftDate(today, 1 - days)),
    });
  } catch {
    return json({ error: 'Grove could not read focus records.' }, 503);
  }
}
