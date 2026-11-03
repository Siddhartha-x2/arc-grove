import './check-weekly-planner.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createCompanion } from './local-ai-companion.mjs';
import { ArcTools } from './arc-agent.mjs';
import { arcFixture } from './arc-fixture.mjs';
const { coachContext } = await import('../work/workflow-tests/local-ai.mjs');
const { validState } = await import('../work/workflow-tests/validation.mjs');
const { arcSlots, validArcMemory, nextArcDate } =
  await import('../work/workflow-tests/arc-contract.mjs');
const { signArcSnapshot, verifyArcSnapshot } =
  await import('../work/workflow-tests/arc-proof.mjs');
const { applyArcAction, undoArcAction } =
  await import('../work/workflow-tests/arc-state.mjs');
const { state, memory, today } = arcFixture();
assert(validState(state));
assert(validArcMemory(memory));
assert(!validArcMemory({ ...memory, version: 2 }));
assert(
  !validArcMemory({
    ...memory,
    records: [memory.records[0], memory.records[0]],
  }),
);
const context = coachContext(state, Date.now());
context.localTime = '09:00';
context.availableMinutes = 120;
const original = JSON.stringify(state),
  secret = 'synthetic-arc-proof-secret-'.repeat(3);
const calendar = [
  {
    id: 'cal-a',
    title: 'Synthetic class',
    start: today + 'T09:30:00+05:30',
    end: today + 'T10:30:00+05:30',
    allDay: false,
    busy: true,
    source: 'synthetic',
  },
  {
    id: 'cal-b',
    title: 'Synthetic meeting',
    start: today + 'T14:00:00+05:30',
    end: today + 'T15:00:00+05:30',
    allDay: false,
    busy: true,
    source: 'synthetic',
  },
];
const slots = arcSlots(context, calendar);
assert.equal(slots[0].start, 630);
assert.equal(slots[0].end - slots[0].start, 45);
assert.equal(
  arcSlots({ ...context, energy: 'low' }, calendar)[0].end -
    arcSlots({ ...context, energy: 'low' }, calendar)[0].start,
  25,
);
assert.deepEqual(arcSlots({ ...context, availability: [] }, calendar), []);
assert.deepEqual(
  arcSlots(context, [
    {
      id: 'all',
      title: 'Synthetic all-day',
      start: today,
      end: nextArcDate(today),
      allDay: true,
      busy: true,
      source: 'google',
    },
  ]),
  [],
);
assert(
  arcSlots(context, [
    {
      id: 'zone',
      title: 'UTC conflict',
      start: today + 'T04:00:00Z',
      end: today + 'T06:00:00Z',
      allDay: false,
      busy: true,
      source: 'google',
    },
  ])[0].start >= 690,
);
assert.equal(JSON.stringify(state), original);
const registry = new ArcTools().register(
  'allowed',
  (x) => x === 1,
  async () => 2,
  (x) => x === 2,
);
assert.equal(
  await registry.call('allowed', 1, new AbortController().signal, []),
  2,
);
await assert.rejects(
  registry.call('shell.exec', 1, new AbortController().signal, []),
  /not allowed/,
);
await assert.rejects(
  registry.call('allowed', 'bad', new AbortController().signal, []),
  /not allowed/,
);
const base = 'http://127.0.0.1:43186',
  origin = 'https://grove.studyhaven.workers.dev';
const snapshot = (nonce) => ({
  version: 1,
  accountId: 'grove:synthetic-owner',
  revision: 7,
  capturedAt: Date.now(),
  nonce,
  context,
  actions: [],
});
const signed = await signArcSnapshot(snapshot('a'.repeat(43)), secret);
assert.equal((await verifyArcSnapshot(signed, secret)).revision, 7);
await assert.rejects(verifyArcSnapshot(signed, secret + 'wrong'), /Invalid/);
await assert.rejects(
  verifyArcSnapshot(signed, secret, Date.now() + 100000),
  /expired/,
);
let mode = 'valid',
  modelCalls = 0,
  active = 0,
  modelMillis = 0,
  firstModel = true;
const real = process.env.GROVE_ARC_REAL_MODEL === '1';
const report = {
  realQwen: real,
  scenario: 'Clearly synthetic 09:00 IST example',
  checks: [],
  productionDataTouched: false,
};
const dataDir = fs.mkdtempSync(path.resolve('work/arc-unit-'));
const upstream = async (url, init = {}) => {
  if (url.endsWith('/api/arc/context')) {
    try {
      return Response.json(
        await verifyArcSnapshot(JSON.parse(init.body).proof, secret),
      );
    } catch {
      return Response.json({ error: 'Invalid proof' }, { status: 403 });
    }
  }
  assert(
    url.startsWith('http://127.0.0.1:1235/'),
    'Only the existing local model endpoint is used',
  );
  if (mode === 'offline') throw new Error('Synthetic unavailable model');
  if (url.endsWith('/api/v1/models'))
    return real && firstModel
      ? fetch(url, init)
      : Response.json({
          models: [
            {
              type: 'llm',
              key: 'qwen/qwen3.5-9b',
              display_name: 'Qwen3.5 9B',
              quantization: { name: 'Q4_K_M' },
              loaded_instances: [{ id: 'qwen/qwen3.5-9b' }],
            },
          ],
        });
  assert(url.endsWith('/v1/chat/completions'));
  modelCalls++;
  active++;
  try {
    const payload = JSON.parse(init.body);
    assert.equal(payload.store, false);
    assert(!init.body.includes('PRIVATE_ARC'));
    assert(!init.body.includes('grove:synthetic-owner'));
    assert(!init.body.includes('proof-secret'));
    assert(!Object.hasOwn(payload, 'tools'));
    if (mode === 'slow')
      return await new Promise((_, reject) => {
        init.signal.addEventListener(
          'abort',
          () => reject(new DOMException('Cancelled', 'AbortError')),
          { once: true },
        );
      });
    const start = performance.now();
    if (real && firstModel) {
      firstModel = false;
      const response = await fetch(url, init);
      modelMillis = Math.round(performance.now() - start);
      const inspected = await response.clone().json();
      fs.writeFileSync(
        'work/arc-model-diagnostic.json',
        JSON.stringify(
          {
            status: response.status,
            finishReason: inspected.choices?.[0]?.finish_reason,
            messageKeys: Object.keys(inspected.choices?.[0]?.message ?? {}),
            content: inspected.choices?.[0]?.message?.content,
            usage: inspected.usage,
          },
          null,
          2,
        ),
      );
      return response;
    }
    const schema = payload.response_format.json_schema.schema.properties;
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify(
              mode === 'malicious'
                ? {
                    taskId: 'invented',
                    slotId: 'invented',
                    rescheduleTaskId: null,
                    tool: 'shell.exec',
                  }
                : {
                    taskId: schema.taskId.enum[0],
                    slotId: schema.slotId.enum?.[0] ?? null,
                    rescheduleTaskId: schema.rescheduleTaskId.enum?.[0] ?? null,
                  },
            ),
          },
        },
      ],
    });
  } finally {
    active--;
  }
};
const companion = createCompanion({
  port: 43186,
  fetchImpl: upstream,
  log: () => {},
  dataDir,
  timeoutMs: real ? 80000 : 10000,
});
await companion.listen();
let token = '';
const call = (url, body, override = {}) =>
  fetch(base + url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Origin: origin,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...override,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const newProof = async (account = 'grove:synthetic-owner', extra = {}) => {
  const { nonce } = await (await call('/arc/challenge')).json();
  return signArcSnapshot(
    { ...snapshot(nonce), accountId: account, ...extra },
    secret,
  );
};
const request = async (extra = {}) => ({
  requestId: randomUUID(),
  proof: await newProof(),
  memory,
  approvedMemory: true,
  calendarMode: 'synthetic',
  followup: 'normal',
  conversationId: '',
  ...extra,
});
try {
  assert.equal((await call('/arc/challenge')).status, 401);
  const paired = await fetch(base + '/pair', {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Grove-Pair-Code': companion.startupPairing().code,
    },
  });
  token = (await paired.json()).token;
  assert.equal(
    (await call('/arc/challenge', undefined, { Origin: 'https://evil.test' }))
      .status,
    403,
  );
  const input = await request(),
    start = performance.now(),
    r = await call('/arc/run', input);
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  const result = await r.json();
  assert.equal(result.priority.taskId, 'arc-java');
  assert.equal(result.calendar.length, 2);
  assert.equal(result.memoryCount, 3);
  assert(
    slots.some((s) => s.id === result.slot.id),
    'Qwen may choose any validated conflict-free slot',
  );
  assert.match(result.text, /0 of 3 steps recorded/);
  assert.match(result.text, /clearly synthetic/);
  assert.equal(result.action.before.id, 'arc-project');
  assert.deepEqual(
    result.trace.filter((t) => t.state === 'completed').map((t) => t.tool),
    [
      'grove.read_snapshot',
      'calendar.read_events',
      'memory.read_confirmed',
      'time.find_slots',
      'qwen.select_next',
      'grove.propose_reschedule',
    ],
  );
  report.briefing = result;
  report.milliseconds = Math.round(performance.now() - start);
  report.firstModelMilliseconds = modelMillis;
  report.companionRssMiB = Math.round(process.memoryUsage().rss / 1024 / 1024);
  const calls = modelCalls;
  assert.equal((await call('/arc/run', input)).status, 200);
  assert.equal(
    modelCalls,
    calls,
    'Duplicate HTTP delivery does not invoke Qwen again',
  );
  assert.equal(
    (await call('/arc/run', { ...input, followup: 'lighter' })).status,
    400,
  );
  const changed = applyArcAction(
    structuredClone(state),
    result.action,
    7,
    Date.now(),
  );
  assert(validState(changed));
  assert.equal(changed.tasks[2].due, result.action.after.due);
  assert.equal(changed.arc.actions[0].status, 'committed');
  assert.equal(changed.dailyPilot.history.at(-1).to, result.action.after.due);
  assert.throws(
    () => applyArcAction(changed, result.action, 8, Date.now()),
    /stale|already used/,
  );
  const undone = undoArcAction(changed, result.action.id, 8);
  assert.equal(undone.arc.actions[0].status, 'undone');
  assert.equal(undone.tasks[2].due, state.tasks[2].due);
  assert(validState(undone));
  assert.throws(
    () => undoArcAction(undone, result.action.id, 8),
    /no longer safe/,
  );
  const conflicting = structuredClone(state);
  conflicting.tasks[2].title = 'Changed after read';
  assert.throws(
    () => applyArcAction(conflicting, result.action, 7, Date.now()),
    /original task changed/,
  );
  assert.equal(
    (
      await call('/arc/review', {
        runId: result.runId,
        decision: 'committed',
        proof: await newProof(),
      })
    ).status,
    400,
    'A claimed save without a Grove receipt is rejected',
  );
  assert.equal(
    (await call('/arc/review', { runId: result.runId, decision: 'reject' }))
      .status,
    200,
  );
  assert.equal(
    (await call('/arc/run', input)).status,
    400,
    'Rejected proposals cannot be revived by HTTP replay',
  );
  assert.equal(JSON.stringify(state), original);
  assert.equal(
    (await call('/arc/run', await request({ approvedMemory: false }))).status,
    400,
  );
  assert.equal(
    (await call('/arc/run', await request({ proof: signed }))).status,
    400,
    'Another challenge cannot authorize this session',
  );
  assert.equal(
    (
      await call(
        '/arc/run',
        await request({ proof: await newProof('grove:other-owner') }),
      )
    ).status,
    400,
    'A paired ARC session cannot switch Grove owners',
  );
  assert.equal(
    (await call('/arc/calendar/connect', { proof: await newProof() })).status,
    400,
    'Real OAuth is disabled by default',
  );
  mode = 'malicious';
  assert.equal(
    (await call('/arc/run', await request())).status,
    400,
    'Invented IDs and model tools are rejected',
  );
  mode = 'offline';
  assert.equal((await call('/arc/run', await request())).status, 400);
  mode = 'slow';
  const slow = await request(),
    abort = new AbortController();
  const interrupted = fetch(base + '/arc/run', {
    method: 'POST',
    headers: {
      Origin: origin,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(slow),
    signal: abort.signal,
  }).catch(() => null);
  await new Promise((resolve) => setTimeout(resolve, 100));
  abort.abort();
  await interrupted;
  for (let i = 0; i < 40; i++) {
    const s = await (await call('/arc/status')).json();
    if (s.state === 'cancelled') break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal((await (await call('/arc/status')).json()).state, 'cancelled');
  assert.equal(active, 0);
  mode = 'valid';
  const draft = await call('/arc/draft', {
    requestId: randomUUID(),
    proof: await newProof(),
    title: 'Synthetic new ARC task',
    due: today,
  });
  assert.equal(draft.status, 200);
  const created = (await draft.json()).action;
  const added = applyArcAction(structuredClone(state), created, 7, Date.now());
  assert.equal(added.tasks.length, 4);
  assert(validState(added));
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal(
      (
        await call('/arc/review', {
          runId: created.runId,
          decision: 'committed',
          proof: await newProof('grove:synthetic-owner', {
            revision: 8,
            actions: added.arc.actions,
          }),
        })
      ).status,
      200,
      'Repeated verification is read-only and rechecks a fresh committed receipt',
    );
  }
  assert.equal(undoArcAction(added, created.id, 8).tasks.length, 3);
  assert.equal(
    (
      await call('/arc/review', {
        runId: created.runId,
        decision: 'committed',
        proof: await newProof('grove:synthetic-owner', {
          revision: 9,
          actions: added.arc.actions,
        }),
      })
    ).status,
    400,
    'An undone receipt cannot be claimed as committed',
  );
  const audit = fs.readFileSync(path.join(dataDir, 'arc-audit.jsonl'), 'utf8');
  assert(!audit.includes('Synthetic'));
  assert(!audit.includes(token));
  assert(!audit.includes(secret));
  assert(
    audit.includes('rejected') &&
      audit.includes('failed') &&
      audit.includes('cancelled'),
  );
  report.checks = [
    'signed account/nonce/TTL proof and forged receipt rejection',
    'allowlisted tools and validated results',
    '3 tasks, 2 labeled calendar events, deadline, unfinished goal and 3 approved memory facts',
    'calendar/Grove conflict exclusion, low energy, empty day, UTC and all-day boundaries',
    'grounded constrained Qwen output, real source references, no private notes or account secrets',
    'original/proposed change, duplicate/CAS protections, atomic receipt and safe Undo',
    'rejection, HTTP replay, changed request IDs, account separation and no real OAuth',
    'malicious model output, model offline, retry, HTTP cancellation and zero active inference',
    'create-task draft and metadata-only failure/rejection audit',
  ];
  fs.mkdirSync('work/arc-phase1-review', { recursive: true });
  fs.writeFileSync(
    'work/arc-phase1-review/core.json',
    JSON.stringify(report, null, 2),
  );
  console.log(
    'PASS: ARC core, proof, safety, grounding, action receipts, slot/timezone, rejection, duplicate and cancellation checks. ' +
      (real ? 'Real Qwen run completed.' : 'Fixture model used.'),
  );
} finally {
  companion.server.closeAllConnections();
  await new Promise((resolve) => companion.server.close(resolve));
}
