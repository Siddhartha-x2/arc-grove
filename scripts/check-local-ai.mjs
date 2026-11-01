// Deterministic security/transport tests. The upstream here is a fixture, NOT Qwen.
import assert from 'node:assert/strict';
import './check-weekly-planner.mjs';
import { createCompanion, coachSchemaFor } from './local-ai-companion.mjs';
import {
  validCoachRequest,
  validateCoachAdvice,
} from '../lib/local-ai-contract.ts';

const origin = 'https://grove.studyhaven.workers.dev';
const request = {
  intent: 'next',
  minutes: 30,
  question: '',
  context: {
    date: '2026-11-02',
    timezone: 'Asia/Kolkata',
    localTime: '09:00',
    energy: 'low',
    examPriority: true,
    availableMinutes: 60,
    focusMinutes: 25,
    tasks: [
      {
        id: 'java',
        title: 'Finish Java assignment',
        subject: 'Java',
        due: '2026-11-03',
        priority: 'high',
      },
    ],
    priorities: [{ taskId: 'java', reason: 'Due tomorrow' }],
    goals: [],
    events: [],
    sessions: [],
    recentActions: [],
    week: { loggedMinutes: 0, completedTasks: 0, postponements: 0 },
    preferences: {
      sessionMinutes: 25,
      breakMinutes: 5,
      dailyLimitMinutes: 120,
    },
    learningGoals: [],
    availability: [],
    schedule: [],
  },
};
const advice = {
  summary: 'Start with the Java assignment due tomorrow. Take one short step.',
  actions: [
    {
      taskId: 'java',
      title: 'A model-generated label',
      reason: 'The deadline is close; keep it manageable on a low-energy day.',
      minutes: 25,
      steps: ['Finish one remaining exercise.'],
    },
  ],
};
const checks = [];
for (const intent of ['next', 'review', 'plan', 'breakdown']) {
  for (const minutes of [5, 10, 25, 90, 240]) {
    const schema = coachSchemaFor({ ...request, intent, minutes });
    const actions = schema.properties.actions;
    assert(
      actions.maxItems * actions.items.properties.minutes.maximum <= minutes,
    );
    assert(actions.items.properties.taskId.enum.includes('java'));
    if (intent === 'next' || intent === 'review')
      assert.equal(actions.maxItems, 1);
  }
}
assert.deepEqual(
  coachSchemaFor(request).properties.actions.items.properties.taskId.enum,
  ['java'],
);
checks.push(
  'generation schema bounds action count, known IDs and total budget for every intent',
);
const { coachContext } = await import('../work/workflow-tests/local-ai.mjs');
const { initialState } = await import('../work/workflow-tests/planner.mjs');
const projectionState = initialState(true);
projectionState.tasks = request.context.tasks.map((t) => ({
  ...t,
  done: false,
}));
projectionState.notes = 'PRIVATE_NOTE';
projectionState.academy.profile.name = 'PRIVATE_PROFILE';
const projected = coachContext(
  projectionState,
  Date.parse('2026-11-02T03:30:00Z'),
);
assert(validCoachRequest({ ...request, context: projected }));
assert(!JSON.stringify(projected).includes('PRIVATE_'));
assert.equal(projected.week.completedTasks, 0);
assert.equal(projected.week.loggedMinutes, 0);
assert.equal(projected.tasks[0].id, 'java');
checks.push(
  'actual Grove context projection excludes notes/profile and preserves zero progress',
);
function check(name, fn) {
  fn();
  checks.push(name);
}
check('minimal synthetic context and zero recorded progress', () =>
  assert(validCoachRequest(request)),
);
check('reject private/unrelated context fields', () => {
  for (const key of ['password', 'email', 'notes', 'authToken', 'profile']) {
    const bad = structuredClone(request);
    bad.context[key] = 'private';
    assert(!validCoachRequest(bad));
  }
  const bad = structuredClone(request);
  bad.context.tasks[0].notes = 'private';
  assert(!validCoachRequest(bad));
});
check('reject invalid dates, excessive context and unrecognized intent', () => {
  const bad = structuredClone(request);
  bad.context.date = '2026-02-30';
  assert(!validCoachRequest(bad));
  bad.context.date = request.context.date;
  bad.context.tasks = Array(13).fill(request.context.tasks[0]);
  assert(!validCoachRequest(bad));
  assert(!validCoachRequest({ ...request, intent: 'delete_everything' }));
});
check(
  'canonical task titles, valid references and read-only validation',
  () => {
    const before = structuredClone(request);
    assert.equal(
      validateCoachAdvice(advice, request).actions[0].title,
      'Finish Java assignment',
    );
    assert.deepEqual(request, before);
    assert.throws(() =>
      validateCoachAdvice(
        { ...advice, actions: [{ ...advice.actions[0], taskId: 'invented' }] },
        request,
      ),
    );
  },
);
check('reject duplicated, excessive, invalid or executable actions', () => {
  assert.throws(() =>
    validateCoachAdvice(
      {
        ...advice,
        actions: [
          {
            ...advice.actions[0],
            taskId: null,
            title: request.context.tasks[0].title,
          },
        ],
      },
      request,
    ),
  );
  assert.throws(() =>
    validateCoachAdvice(
      { ...advice, actions: [advice.actions[0], advice.actions[0]] },
      request,
    ),
  );
  assert.throws(() =>
    validateCoachAdvice(
      { ...advice, actions: [{ ...advice.actions[0], minutes: 60 }] },
      request,
    ),
  );
  assert.throws(() =>
    validateCoachAdvice(
      { ...advice, actions: [{ ...advice.actions[0], save: true }] },
      request,
    ),
  );
  assert.throws(() =>
    validateCoachAdvice(
      { ...advice, actions: [{ ...advice.actions[0], minutes: NaN }] },
      request,
    ),
  );
});

const upstreamCalls = [];
let code = '',
  mode = 'ready',
  inferenceBody,
  aborted = false,
  started;
const upstream = async (url, init) => {
  upstreamCalls.push({ url, method: init.method || 'GET' });
  if (url.endsWith('/api/v1/models')) {
    if (mode === 'malformed_metadata')
      return Response.json({
        models: [{ type: 'llm', key: 'qwen3.5-9b', loaded_instances: [{}] }],
      });
    if (mode === 'offline') throw new Error('Test upstream unreachable');
    if (mode === 'lm_auth') return new Response('{}', { status: 401 });
    const model = {
      key: mode === 'unsupported' ? 'llama-8b' : 'qwen/qwen3.5-9b',
      display_name: mode === 'unsupported' ? 'Llama' : 'Qwen3.5 9B (fixture)',
      type: 'llm',
      quantization: { name: 'Q4_K_M' },
      loaded_instances: mode === 'unloaded' ? [] : [{ id: 'loaded-instance' }],
    };
    return Response.json({ models: [model] });
  }
  assert.equal(url, 'http://127.0.0.1:1234/v1/chat/completions');
  inferenceBody = JSON.parse(init.body);
  assert.equal(inferenceBody.model, 'loaded-instance');
  assert.equal(init.headers.Authorization, 'Bearer fixture-private-lm-token');
  if (mode === 'slow') {
    started?.();
    return new Promise((_, reject) =>
      init.signal.addEventListener(
        'abort',
        () => {
          aborted = true;
          reject(init.signal.reason);
        },
        { once: true },
      ),
    );
  }
  if (mode === 'unsafe_error')
    throw new Error('fixture-private-lm-token must never reach the browser');
  const text =
    mode === 'invalid'
      ? 'not JSON'
      : JSON.stringify(
          mode === 'unknown_task'
            ? {
                ...advice,
                actions: [{ ...advice.actions[0], taskId: 'unknown' }],
              }
            : advice,
        );
  const chunk = JSON.stringify({
    choices: [
      {
        delta: {
          content: text,
          reasoning_content: 'never display chain of thought',
        },
        finish_reason: 'stop',
      },
    ],
  });
  return new Response(`data: ${chunk}\n\ndata: [DONE]\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  });
};
const companion = createCompanion({
  port: 43178,
  lmPort: 1234,
  apiKey: 'fixture-private-lm-token',
  timeoutMs: 200,
  fetchImpl: upstream,
  log: (s) => {
    const m = s.match(/code: (\d{8})/);
    if (m) code = m[1];
  },
});
await companion.listen();
const base = 'http://127.0.0.1:43178';
const send = (path, init = {}, token) =>
  fetch(base + path, {
    ...init,
    headers: {
      Origin: origin,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
const pair = async () => {
  const r = await send('/pair', {
    method: 'POST',
    headers: { 'X-Grove-Pair-Code': code },
  });
  assert.equal(r.status, 200);
  return (await r.json()).token;
};
const recommend = (token) =>
  send(
    '/recommend',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    },
    token,
  );
try {
  assert.equal(companion.server.address().address, '127.0.0.1');
  assert.equal((await fetch(base + '/status')).status, 403);
  assert.equal(
    (
      await send('/status', {
        headers: { Origin: 'https://untrusted.invalid' },
      })
    ).status,
    403,
  );
  assert.equal((await send('/status')).status, 401);
  checks.push('loopback binding, exact origin and authentication');
  const preflight = await send('/pair', {
    method: 'OPTIONS',
    headers: {
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'x-grove-pair-code',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal(preflight.headers.get('Access-Control-Allow-Credentials'), null);
  assert.equal(
    (
      await send('/pair', {
        method: 'OPTIONS',
        headers: { 'Access-Control-Request-Method': 'PUT' },
      })
    ).status,
    403,
  );
  checks.push(
    'restricted CORS preflight without wildcard or credential sharing',
  );
  assert.equal(
    (
      await send('/pair', {
        method: 'POST',
        headers: { 'X-Grove-Pair-Code': 'wrong' },
      })
    ).status,
    401,
  );
  const oldCode = code,
    token = await pair();
  assert.equal(
    upstreamCalls.length,
    0,
    'Pairing must not send any model context.',
  );
  assert.notEqual(code, oldCode);
  assert.equal(
    (
      await send('/pair', {
        method: 'POST',
        headers: { 'X-Grove-Pair-Code': oldCode },
      })
    ).status,
    401,
  );
  checks.push('one-time pairing code and no implicit model requests');
  for (const [testMode, state] of [
    ['ready', 'ready'],
    ['unloaded', 'model_unloaded'],
    ['unsupported', 'model_unsupported'],
    ['offline', 'server_offline'],
    ['lm_auth', 'lm_auth_required'],
    ['malformed_metadata', 'server_error'],
  ]) {
    mode = testMode;
    assert.equal(
      (await (await send('/status', {}, token)).json()).state,
      state,
    );
  }
  checks.push('truthful loaded-model, offline, wrong-model and LM-auth states');
  mode = 'ready';
  const before = JSON.stringify(request),
    result = await (await recommend(token)).text();
  assert(result.includes('"type":"result"'));
  assert(result.includes('Finish Java assignment'));
  assert(!result.includes('chain of thought'));
  assert(!result.includes('fixture-private-lm-token'));
  assert.equal(JSON.stringify(request), before);
  assert.equal(inferenceBody.stream, true);
  assert.equal(inferenceBody.reasoning_effort, 'none');
  assert.equal(inferenceBody.store, false);
  assert.equal(inferenceBody.response_format.json_schema.strict, true);
  assert(!Object.hasOwn(inferenceBody, 'tools'));
  assert.deepEqual(JSON.parse(inferenceBody.messages[1].content), request);
  assert(
    upstreamCalls.every((c) => c.url.startsWith('http://127.0.0.1:1234/')),
  );
  checks.push(
    'streamed fixture response, exact context, no reasoning/token leakage or writes',
  );
  for (const testMode of ['invalid', 'unknown_task', 'unsafe_error']) {
    mode = testMode;
    const response = await (await recommend(token)).text();
    assert(response.includes('"type":"error"') || response.includes('"error"'));
    assert(!response.includes('fixture-private-lm-token'));
    assert(!response.includes('"type":"result"'));
  }
  checks.push('malformed output, unknown references and safe upstream errors');
  mode = 'slow';
  aborted = false;
  assert((await (await recommend(token)).text()).includes('took too long'));
  assert(aborted);
  checks.push('timeout cancels the upstream request');
  aborted = false;
  const began = new Promise((resolve) => {
    started = resolve;
  });
  const pending = recommend(token);
  await began;
  started = undefined;
  assert.equal((await recommend(token)).status, 409);
  await send('/disconnect', { method: 'DELETE' }, token);
  await pending;
  assert(aborted);
  assert.equal((await send('/status', {}, token)).status, 401);
  mode = 'ready';
  const second = await pair();
  assert.equal((await send('/status', {}, second)).status, 200);
  checks.push(
    'single active generation, disconnect cancellation, revocation and reconnect',
  );
  const callsBefore = upstreamCalls.length;
  assert.equal(
    (
      await send(
        '/recommend',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{',
        },
        second,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await send(
        '/recommend',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...request, account: 'private' }),
        },
        second,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await send(
        '/recommend',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: 'x'.repeat(25_000),
        },
        second,
      )
    ).status,
    413,
  );
  assert.equal(
    (await send('/api/planner', { method: 'PUT' }, second)).status,
    404,
  );
  assert.equal(upstreamCalls.length, callsBefore);
  checks.push(
    'invalid/excess context and all unsupported save/proxy routes rejected before upstream',
  );
  for (let i = 0; i < 6; i++)
    await send('/pair', {
      method: 'POST',
      headers: { 'X-Grove-Pair-Code': 'wrong' },
    });
  assert.equal(
    (
      await send('/pair', {
        method: 'POST',
        headers: { 'X-Grove-Pair-Code': code },
      })
    ).status,
    429,
  );
  checks.push('pairing brute-force rate limit');
} finally {
  companion.server.closeAllConnections();
  await new Promise((resolve) => companion.server.close(resolve));
}
const reclaim = createCompanion({
  port: 43179,
  lmPort: 1234,
  fetchImpl: upstream,
  log: (s) => {
    const m = s.match(/code: (\d{8})/);
    if (m) code = m[1];
  },
});
await reclaim.listen();
try {
  const reclaimPair = async () => {
    const r = await fetch('http://127.0.0.1:43179/pair', {
      method: 'POST',
      headers: { Origin: origin, 'X-Grove-Pair-Code': code },
    });
    assert.equal(r.status, 200);
    return (await r.json()).token;
  };
  const oldest = await reclaimPair();
  for (let i = 0; i < 4; i++) await reclaimPair();
  assert.equal(
    (
      await fetch('http://127.0.0.1:43179/status', {
        headers: { Origin: origin, Authorization: `Bearer ${oldest}` },
      })
    ).status,
    401,
  );
  checks.push(
    'repeated reload/re-pair reclaims abandoned idle sessions without an expiry wait',
  );
} finally {
  reclaim.server.closeAllConnections();
  await new Promise((resolve) => reclaim.server.close(resolve));
}
console.log(
  `PASS: ${checks.length} local-AI contract/security checks (fixture upstream; not a real Qwen response).`,
);
for (const name of checks) console.log(`  ${name}`);
