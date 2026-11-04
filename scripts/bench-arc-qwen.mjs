// Real local-model benchmark. Uses the already-loaded Qwen in LM Studio at
// 127.0.0.1:1235 through a test companion on an OS-assigned loopback port.
// Synthetic Grove data and synthetic Calendar events only; never loads a model.
import './check-workflows.mjs';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { createCompanion } from './local-ai-companion.mjs';
import { arcFixture } from './arc-fixture.mjs';
const { coachContext } = await import('../work/workflow-tests/local-ai.mjs');
const { signArcSnapshot, verifyArcSnapshot } =
  await import('../work/workflow-tests/arc-proof.mjs');

const runs = Number(process.env.ARC_BENCH_RUNS || 3);
const secret = 'synthetic-benchmark-bridge-secret'.repeat(2),
  origin = 'https://grove.studyhaven.workers.dev';
const port = await new Promise((resolve) => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const p = probe.address().port;
    probe.close(() => resolve(p));
  });
});
assert.notEqual(port, 43177);
const { state, memory } = arcFixture();
const context = coachContext(state, Date.now());
context.localTime = '09:00';
context.availableMinutes = 120;
const models = await (await fetch('http://127.0.0.1:1235/api/v1/models')).json();
const loaded = models.models.find(
  (m) => m.type === 'llm' && m.loaded_instances?.length,
);
if (!loaded) throw new Error('No model is loaded in LM Studio. Nothing was benchmarked.');
const companion = createCompanion({
  port,
  log: () => {},
  fetchImpl: async (url, init) =>
    url === origin + '/api/arc/context'
      ? Response.json(await verifyArcSnapshot(JSON.parse(init.body).proof, secret))
      : fetch(url, init),
});
await companion.listen();
const base = `http://127.0.0.1:${port}`;
const token = (
  await (
    await fetch(base + '/pair', {
      method: 'POST',
      headers: { Origin: origin, 'X-Grove-Pair-Code': companion.startupPairing().code },
    })
  ).json()
).token;
const headers = { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const proof = async (withMemory) => {
  const { nonce } = await (await fetch(base + '/arc/challenge', { headers })).json();
  return signArcSnapshot(
    {
      version: 1,
      accountId: 'grove:benchmark',
      revision: 1,
      capturedAt: Date.now(),
      nonce,
      context,
      actions: [],
      ...(withMemory
        ? { memory: { version: 1, records: memory.records.map((r) => ({ ...r, share: true })) } }
        : {}),
    },
    secret,
  );
};
const briefing = async (calendarMode, withMemory) => {
  const r = await fetch(base + '/arc/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      requestId: randomUUID(),
      proof: await proof(withMemory),
      memory: { version: 1, records: [] },
      approvedMemory: false,
      calendarMode,
      followup: 'normal',
      conversationId: '',
    }),
  });
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  return { ok: true, detail: `memory ${body.memoryCount}, events ${body.calendar.length}, action ${body.action?.kind ?? 'none'}` };
};
const cases = {
  'Basic chat (Local Coach, streamed)': async () => {
    const start = performance.now();
    const r = await fetch(base + '/recommend', {
      method: 'POST',
      headers,
      body: JSON.stringify({ intent: 'next', minutes: 25, question: 'What should I do next?', context }),
    });
    assert.equal(r.status, 200);
    let first = 0,
      text = '';
    for await (const chunk of r.body) {
      if (!first) first = performance.now() - start;
      text += Buffer.from(chunk).toString();
    }
    assert(text.includes('data:'));
    return { ok: true, firstByte: Math.round(first) };
  },
  'Morning briefing (Grove only)': () => briefing('none', false),
  'Memory-aware briefing': () => briefing('none', true),
  'Calendar-aware briefing (synthetic events)': () => briefing('synthetic', true),
  'Action proposal (focus reservation, no model)': async () => {
    const r = await fetch(base + '/arc/propose', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        requestId: randomUUID(),
        proof: await proof(false),
        kind: 'reserve',
        taskId: context.tasks[0].id,
        priority: 'high',
        calendarMode: 'synthetic',
      }),
    });
    const body = await r.json();
    return { ok: r.status === 200, detail: r.status === 200 ? body.action.kind : body.error };
  },
};
const results = [];
try {
  for (const [name, fn] of Object.entries(cases)) {
    const times = [],
      extra = [];
    for (let i = 0; i < runs; i++) {
      const start = performance.now();
      const out = await fn();
      times.push(Math.round(performance.now() - start));
      if (out.firstByte) extra.push(out.firstByte);
      if (i === 0 && out.detail) extra.detail = out.detail;
      assert(out.ok, name + ': ' + out.detail);
    }
    times.sort((a, b) => a - b);
    results.push({
      name,
      runs,
      medianMs: times[Math.floor(times.length / 2)],
      minMs: times[0],
      maxMs: times.at(-1),
      ...(extra.length ? { firstStreamByteMedianMs: extra.sort((a, b) => a - b)[Math.floor(extra.length / 2)] } : {}),
      ...(extra.detail ? { detail: extra.detail } : {}),
    });
  }
} finally {
  companion.server.closeAllConnections();
  companion.server.close();
}
console.log(
  JSON.stringify(
    {
      measuredAt: new Date().toISOString(),
      model: `${loaded.display_name} ${loaded.quantization?.name ?? ''} (${loaded.loaded_instances[0].id})`,
      contextLength: loaded.loaded_instances[0].config?.context_length ?? null,
      host: `${os.cpus()[0].model.trim()}, ${Math.round(os.totalmem() / 2 ** 30)} GB RAM`,
      benchmarkProcessRssMiB: Math.round(process.memoryUsage().rss / 2 ** 20),
      results,
    },
    null,
    2,
  ),
);
