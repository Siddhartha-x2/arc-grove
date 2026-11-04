import { getGroveUser } from '@/app/grove-auth';
import { plannerDb } from '@/db/raw';
import { initialState, normalizeState } from '@/lib/planner';
import { validState } from '@/lib/validation';
import { withoutConnectors } from '@/lib/grove-connector';

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
export async function GET() {
  const user = await getGroveUser();
  if (!user) return json({ error: 'Sign in to open your planner.' }, 401);
  try {
    const db = plannerDb();
    // Creating the empty record also claims the one-time example offer. A
    // later login (or another tab) never reoffers it, even if the day is empty.
    const created = await db
      .prepare(
        'INSERT OR IGNORE INTO planners (user_id,data,revision) VALUES (?,?,0)',
      )
      .bind(user.userId, JSON.stringify(initialState(true)))
      .run();
    const row = await db
      .prepare('SELECT data,revision FROM planners WHERE user_id=?')
      .bind(user.userId)
      .first<{ data: string; revision: number }>();
    if (!row) throw new Error('Planner row missing');
    // Connector grants are server-only; the browser never receives them.
    const state = withoutConnectors(normalizeState(JSON.parse(row.data)));
    return json({
      state,
      showExample:
        created.meta.changes === 1 &&
        Object.keys(state.days).length === 0 &&
        Object.values(state.routines).every((blocks) => blocks.length === 0),
      revision: row.revision,
    });
  } catch (e) {
    console.error('Planner read failed', e);
    return json(
      { error: 'Your planner could not load. Please try again.' },
      503,
    );
  }
}
export async function PUT(request: Request) {
  const user = await getGroveUser();
  if (!user) return json({ error: 'Sign in to save your planner.' }, 401);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin)
    return json({ error: 'Request origin is not allowed.' }, 403);
  if (!request.headers.get('content-type')?.includes('application/json'))
    return json({ error: 'Use JSON for planner updates.' }, 415);
  try {
    const text = await request.text();
    if (text.length > 5_000_000)
      return json({ error: 'Your planner is too large to save.' }, 413);
    const body = JSON.parse(text);
    const db = plannerDb();
    // Re-attach stored connector grants; a browser save cannot add, alter or drop them.
    const stored = await db
      .prepare('SELECT data FROM planners WHERE user_id=?')
      .bind(user.userId)
      .first<{ data: string }>();
    const connectors = stored ? JSON.parse(stored.data).connectors : undefined;
    if (body.state && typeof body.state === 'object')
      body.state = {
        ...withoutConnectors(body.state),
        ...(connectors !== undefined ? { connectors } : {}),
      };
    if (
      !Number.isInteger(body.revision) ||
      body.revision < 0 ||
      !validState(body.state)
    )
      return json(
        {
          error:
            'Some planner details are invalid. Check the dates and time blocks.',
        },
        400,
      );
    const result = await db
      .prepare(
        'UPDATE planners SET data=?,revision=revision+1 WHERE user_id=? AND revision=?',
      )
      .bind(JSON.stringify(body.state), user.userId, body.revision)
      .run();
    if (!result.meta.changes)
      return json(
        {
          error:
            'Your planner changed in another tab. Reload to get the latest version.',
        },
        409,
      );
    return json({ revision: body.revision + 1 });
  } catch (e) {
    console.error('Planner save failed', e);
    return json(
      { error: 'Your changes could not be saved. Please try again.' },
      503,
    );
  }
}
