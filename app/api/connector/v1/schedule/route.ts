import { connectorSchedule } from '@/lib/grove-connector-ops';
import { dateIST } from '@/lib/planner';
import { connectorAccess, json, windowParams } from '../../access';

export const dynamic = 'force-dynamic';
// Grove connector v1: Grove Clock blocks per day (?from=YYYY-MM-DD&days=1..14).
export async function GET(request: Request) {
  try {
    const a = await connectorAccess(request, 'schedule:read');
    if ('error' in a) return a.error;
    const today = dateIST();
    const w = windowParams(request, today, 14, 1);
    if (!w) return json({ error: 'Use from=YYYY-MM-DD and days=1..14.' }, 400);
    return json({
      revision: a.revision,
      today,
      timezone: 'Asia/Kolkata',
      days: connectorSchedule(a.state, w.from, w.days),
    });
  } catch {
    return json({ error: 'Grove could not read the schedule.' }, 503);
  }
}
