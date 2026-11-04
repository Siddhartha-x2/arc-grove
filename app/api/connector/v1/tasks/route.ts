import { connectorTasks } from '@/lib/grove-connector';
import { dateIST } from '@/lib/planner';
import { connectorAccess, json } from '../../access';

export const dynamic = 'force-dynamic';
// Grove connector v1: read tasks with the revision a later write must match.
export async function GET(request: Request) {
  try {
    const a = await connectorAccess(request, 'tasks:read');
    if ('error' in a) return a.error;
    return json({
      revision: a.revision,
      today: dateIST(),
      timezone: 'Asia/Kolkata',
      tasks: connectorTasks(a.state),
    });
  } catch {
    return json({ error: 'Grove could not read tasks. Nothing changed.' }, 503);
  }
}
