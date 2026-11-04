import './check-weekly-planner.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createCompanion } from './local-ai-companion.mjs';
import { arcFixture } from './arc-fixture.mjs';
const { reviseArcMemory, relevantArcMemory } =
  await import('../work/workflow-tests/arc-memory.mjs');
const { coachContext } = await import('../work/workflow-tests/local-ai.mjs');
const { validState } = await import('../work/workflow-tests/validation.mjs');
const { signArcSnapshot, verifyArcSnapshot } =
  await import('../work/workflow-tests/arc-proof.mjs');
const { applyArcAction, undoArcAction } =
  await import('../work/workflow-tests/arc-state.mjs');
const { validArcAction } =
  await import('../work/workflow-tests/arc-contract.mjs');
const { state, memory, today } = arcFixture();
const realEmpty = process.env.GROVE_ARC_REAL_EMPTY === '1';
const context = coachContext(state, Date.now());
context.localTime = '09:00';
context.availableMinutes = 120;
const saved = {
  version: 1,
  records: memory.records.map((r) => ({ ...r, share: true })),
};
saved.records.push({
  ...saved.records[0],
  id: 'private',
  text: 'PRIVATE_P2_SENTINEL Java goal',
  share: false,
});
saved.records.push({
  ...saved.records[0],
  id: 'guess',
  text: 'INFERRED_P2_SENTINEL Java work completed',
  status: 'inference',
});
saved.records.push({
  ...saved.records[0],
  id: 'unrelated',
  text: 'UNRELATED_P2_SENTINEL tropical orchids',
});
state.arc = { version: 1, actions: [], memory: saved };
assert(validState(state));
const relevant = relevantArcMemory(saved, context);
assert(relevant.records.some((r) => r.kind === 'goal'));
assert(!JSON.stringify(relevant).includes('_P2_SENTINEL'));
const bounded = {
  version: 1,
  records: Array.from({ length: 100 }, (_, i) => ({
    ...saved.records[0],
    id: 'bound-' + i,
  })),
};
assert(validState({ ...state, arc: { ...state.arc, memory: bounded } }));
assert.equal(relevantArcMemory(bounded, context).records.length, 12);
assert.throws(
  () =>
    reviseArcMemory(
      bounded,
      { ...saved.records[0], id: 'overflow' },
      'overflow',
    ),
  /100/,
);
const external = {
  version: 1,
  records: [{ ...saved.records[0], status: 'external' }],
};
assert.equal(relevantArcMemory(external, context).records.length, 0);
const edited = reviseArcMemory(
  saved,
  {
    ...saved.records[0],
    text: 'Confirmed Java goal updated',
    updatedAt: new Date().toISOString(),
    source: { ...saved.records[0].source, reference: 'tampered' },
  },
  saved.records[0].id,
);
assert.equal(
  edited.records.at(-1).source.reference,
  saved.records[0].source.reference,
  'source provenance survives edits',
);
assert.equal(
  reviseArcMemory(edited, null, saved.records[0].id).records.length,
  saved.records.length - 1,
);
assert.equal(
  saved.records[0].text,
  memory.records[0].text,
  'edits do not mutate prior state',
);
const fixed = Date.parse(today + 'T09:00:00+05:30');
const action = (kind) => ({
  id: randomUUID(),
  runId: randomUUID(),
  kind,
  revision: 7,
  expiresAt: fixed + 120000,
  before: { ...state.tasks[2] },
  after: {
    ...state.tasks[2],
    ...(kind === 'priority' ? { priority: 'high' } : {}),
  },
  reason: 'Synthetic approved change',
  sources: ['user:test'],
  ...(kind === 'reserve'
    ? { reservation: { id: randomUUID(), date: today, start: 660, end: 685 } }
    : {}),
});
for (const kind of ['priority', 'reserve']) {
  const a = action(kind);
  assert(validArcAction(a));
  const next = applyArcAction(structuredClone(state), a, 7, fixed);
  assert(validState(next));
  assert.deepEqual(next.arc.memory, saved);
  assert.equal(next.sessions.length, 0);
  assert.throws(() => applyArcAction(next, a, 8, fixed), /stale|already/);
  if (kind === 'priority') assert.equal(next.tasks[2].priority, 'high');
  else assert(next.days[today].some((b) => b.id === a.reservation.id));
  const undo = undoArcAction(next, a.id, 8);
  assert.deepEqual(undo.tasks, state.tasks);
  assert.deepEqual(undo.arc.memory, saved);
  if (kind === 'reserve')
    assert.deepEqual(
      undo.days,
      state.days,
      'reservation Undo also restores inherited routine behavior',
    );
}
const conflict = action('reserve');
conflict.reservation.start = 540;
conflict.reservation.end = 560;
assert.throws(
  () => applyArcAction(structuredClone(state), conflict, 7, fixed),
  /conflicts/,
);
const secret = 'synthetic-phase2-bridge-secret'.repeat(3),
  origin = 'https://grove.studyhaven.workers.dev',
  base = 'http://127.0.0.1:43189';
let token = '',
  calendarConflict = false,
  modelCalls = 0;
const records = new Map([
  [
    'grove:phase2-a',
    {
      refreshToken: 'synthetic-refresh',
      scope: 'https://www.googleapis.com/auth/calendar.events.readonly',
    },
  ],
]);
const calendarFetch = async (url, init = {}) => {
  if (url === 'https://oauth2.googleapis.com/token')
    return Response.json({
      access_token: 'synthetic-access',
      expires_in: 3600,
      scope: 'https://www.googleapis.com/auth/calendar.events.readonly',
      token_type: 'Bearer',
    });
  if (url === 'https://oauth2.googleapis.com/revoke')
    return new Response(null, { status: 200 });
  assert(
    url.startsWith(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    ),
  );
  assert.equal(init.headers.Authorization, 'Bearer synthetic-access');
  return Response.json({
    items: [
      {
        id: 'fixture-event',
        summary: 'Synthetic authorized seminar',
        start: { dateTime: today + 'T09:00:00+05:30' },
        end: {
          dateTime:
            today + 'T' + (calendarConflict ? '18:00' : '10:30') + ':00+05:30',
        },
      },
    ],
  });
};
const companion = createCompanion({
  port: 43189,
  log: () => {},
  calendarOptions: {
    enabled: true,
    clientId: 'synthetic.apps.googleusercontent.com',
    store: {
      read: async (a) => records.get(a) || null,
      write: async (a, v) => records.set(a, v),
      remove: async (a) => records.delete(a),
      close() {},
    },
    fetchImpl: calendarFetch,
  },
  fetchImpl: async (url, init) => {
    if (url.endsWith('/api/arc/context'))
      return Response.json(
        await verifyArcSnapshot(JSON.parse(init.body).proof, secret),
      );
    assert(url.startsWith('http://127.0.0.1:1235/'));
    if (url.endsWith('/api/v1/models'))
      return realEmpty
        ? fetch(url, init)
        : Response.json({
            models: [
              {
                type: 'llm',
                key: 'qwen3.5-9b',
                display_name: 'Qwen3.5 9B',
                loaded_instances: [{ id: 'qwen3.5-9b' }],
              },
            ],
          });
    const input = JSON.parse(init.body);
    assert(!init.body.includes('_P2_SENTINEL'));
    assert(input.messages[1].content.includes('Prepare for'));
    modelCalls++;
    const p = input.response_format.json_schema.schema.properties;
    if (realEmpty && p.taskId.type === 'null') return fetch(url, init);
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              taskId: p.taskId.enum?.[0] ?? null,
              slotId: p.slotId.enum?.[0] ?? null,
              rescheduleTaskId: p.rescheduleTaskId.enum?.[0] ?? null,
            }),
          },
        },
      ],
    });
  },
});
await companion.listen();
const call = (path, body) =>
  fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Origin: origin,
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const proof = async (account = 'grove:phase2-a', contextOverride = context) => {
  const { nonce } = await (await call('/arc/challenge')).json();
  return signArcSnapshot(
    {
      version: 1,
      accountId: account,
      revision: 7,
      capturedAt: Date.now(),
      nonce,
      context: contextOverride,
      actions: [],
      memory: relevant,
    },
    secret,
  );
};
try {
  token = (
    await (
      await fetch(base + '/pair', {
        method: 'POST',
        headers: {
          Origin: origin,
          'X-Grove-Pair-Code': companion.startupPairing().code,
        },
      })
    ).json()
  ).token;
  const parallelProofs = await Promise.all([proof(), proof()]);
  for (const p of parallelProofs) {
    const r = await call('/arc/status', { proof: p });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).calendar.saved, true);
  }
  assert.equal(
    (await call('/arc/status', { proof: parallelProofs[0] })).status,
    400,
    'read challenges remain one-use',
  );
  const briefing = await call('/arc/run', {
    requestId: randomUUID(),
    proof: await proof(),
    memory: { version: 1, records: [] },
    approvedMemory: false,
    calendarMode: 'google',
    followup: 'normal',
    conversationId: '',
  });
  const result = await briefing.json();
  assert.equal(briefing.status, 200, JSON.stringify(result));
  assert(result.text.includes('Synthetic authorized seminar'));
  assert(result.conflicts.length > 0);
  assert(result.memoryUsed.length > 0);
  assert.equal(modelCalls, 1);
  assert(!JSON.stringify(result).includes('_P2_SENTINEL'));
  for (const kind of ['priority', 'reserve']) {
    const r = await call('/arc/propose', {
      requestId: randomUUID(),
      proof: await proof(),
      kind,
      taskId: kind === 'priority' ? 'arc-project' : 'arc-java',
      priority: 'high',
      calendarMode: 'google',
    });
    const proposal = await r.json();
    assert.equal(r.status, 200, JSON.stringify(proposal));
    assert(validArcAction(proposal.action));
    assert.equal(
      (
        await call('/arc/review', {
          runId: proposal.runId,
          decision: 'preflight',
          proof: await proof(),
        })
      ).status,
      200,
    );
    if (kind === 'reserve') {
      calendarConflict = true;
      assert.equal(
        (
          await call('/arc/review', {
            runId: proposal.runId,
            decision: 'preflight',
            proof: await proof(),
          })
        ).status,
        400,
        'new Calendar conflict invalidates reservation',
      );
    }
    assert.equal(
      (await call('/arc/review', { runId: proposal.runId, decision: 'reject' }))
        .status,
      200,
    );
  }
  const emptyContext = { ...context, tasks: [], priorities: [] };
  const emptyResponse = await call('/arc/run', {
    requestId: randomUUID(),
    proof: await proof('grove:phase2-a', emptyContext),
    memory: { version: 1, records: [] },
    approvedMemory: false,
    calendarMode: 'google',
    followup: 'normal',
    conversationId: '',
  });
  const emptyResult = await emptyResponse.json();
  assert.equal(emptyResponse.status, 200, JSON.stringify(emptyResult));
  assert.equal(emptyResult.priority.taskId, '');
  assert.equal(emptyResult.action, null);
  assert.match(emptyResult.text, /No unfinished tasks are recorded/);
  assert(!emptyResult.text.includes('Your first priority is'));
  assert.equal(
    (
      await call('/arc/run', {
        requestId: randomUUID(),
        proof: await proof('grove:phase2-b'),
        memory: { version: 1, records: [] },
        calendarMode: 'google',
        followup: 'normal',
        conversationId: '',
      })
    ).status,
    400,
  );
  fs.mkdirSync('work/arc-phase2-review', { recursive: true });
  fs.writeFileSync(
    'work/arc-phase2-review/core.json',
    JSON.stringify(
      {
        syntheticGoogle: true,
        model: 'fixture; separate browser test uses real Qwen',
        briefing: result,
        emptySchedule: {
          realQwen: realEmpty,
          briefing: emptyResult.text,
          proposedAction: emptyResult.action,
        },
        checks: [
          'account-scoped source-preserving memory CRUD and relevant retrieval',
          'private/inferred/unrelated memory excluded',
          'priority and reservation approval/CAS/Undo preserve memory and zero fabricated study',
          'authorized fixture Calendar read, conflicts, free slots and late-conflict rejection',
          'account switch rejected',
        ],
        productionTouched: false,
      },
      null,
      2,
    ),
  );
  console.log(
    'PASS: Phase 2 memory privacy/retrieval/CRUD, reviewed priority/reservation/Undo, fixture-authorized Calendar briefing and changed-conflict rejection.',
  );
} finally {
  companion.server.closeAllConnections();
  await new Promise((r) => companion.server.close(r));
}
