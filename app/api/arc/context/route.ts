import { env } from 'cloudflare:workers';
import { getGroveUser } from '@/app/grove-auth';
import { plannerDb } from '@/db/raw';
import { validState } from '@/lib/validation';
import { coachContext } from '@/lib/local-ai';
import { signArcSnapshot, verifyArcSnapshot } from '@/lib/arc-proof';
import { relevantArcMemory } from '@/lib/arc-memory';
import { blocksFor, normalizeState } from '@/lib/planner';
export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
const secret = () =>
  (env as unknown as Record<string, string>).GROVE_AUTH_SECRET || '';
// Read-only, account-authenticated projection. Does not initialize or write a planner.
export async function GET(request: Request) {
  const user = await getGroveUser();
  if (!user) return json({ error: 'Sign in to Grove first.' }, 401);
  const nonce = new URL(request.url).searchParams.get('nonce') || '';
  if (!/^[\w-]{43}$/.test(nonce))
    return json({ error: 'Invalid ARC challenge.' }, 400);
  try {
    const row = await plannerDb()
      .prepare('SELECT data,revision FROM planners WHERE user_id=?')
      .bind(user.userId)
      .first<{ data: string; revision: number }>();
    if (!row)
      return json({ error: 'Open Grove Home once before preparing ARC.' }, 409);
    // Same controlled ARC recovery as the planner read; nothing is written here.
    const state: unknown = normalizeState(JSON.parse(row.data));
    if (!validState(state))
      return json({ error: 'Planner could not be validated.' }, 409);
    const capturedAt = Date.now();
    const context = coachContext(state, capturedAt);
    // A bounded projection must never turn omitted commitments into free time.
    if (
      blocksFor(state, context.date).length > context.schedule.length ||
      state.academy.events.filter(
        (e) => e.date === context.date && e.time && e.duration,
      ).length >
        context.events.filter(
          (e) => e.date === context.date && e.time && e.duration,
        ).length
    ) {
      context.availability = [];
      context.availableMinutes = 0;
    }
    const proof = await signArcSnapshot(
      {
        version: 1,
        accountId: user.userId,
        revision: row.revision,
        capturedAt,
        nonce,
        context,
        ...(new URL(request.url).searchParams.get('memory') === '1'
          ? { memory: relevantArcMemory(state.arc?.memory, context) }
          : {}),
        actions: (state.arc?.actions ?? []).slice(-10),
      },
      secret(),
    );
    return json({ proof });
  } catch {
    return json(
      { error: 'ARC could not read your planner. Nothing changed.' },
      503,
    );
  }
}
// A short-lived read capability only. The companion verifies a signed snapshot;
// it never receives the user's Grove cookies, auth secret or a write capability.
export async function POST(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return json({ error: 'Use JSON.' }, 415);
  try {
    if (Number(request.headers.get('content-length')) > 125000)
      return json({ error: 'Proof is too large.' }, 413);
    let text = '',
      size = 0;
    const reader = request.body?.getReader(),
      decoder = new TextDecoder();
    if (!reader) return json({ error: 'Invalid proof request.' }, 400);
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 125000) {
          await reader.cancel();
          return json({ error: 'Proof is too large.' }, 413);
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    const body = JSON.parse(text);
    if (Object.keys(body).join() !== 'proof')
      return json({ error: 'Invalid proof request.' }, 400);
    return json(await verifyArcSnapshot(body.proof, secret()));
  } catch {
    return json({ error: 'Invalid or expired ARC read capability.' }, 403);
  }
}
