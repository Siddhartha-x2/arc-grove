// Test-only child process. Never imported by the application/startup launcher.
import assert from 'node:assert/strict';
import https from 'node:https';
import { createCompanion } from './local-ai-companion.mjs';
if (process.env.GROVE_ARC_TEST_COMPANION !== '1' || !process.send)
  throw new Error('Run through the isolated Phase 2 browser test.');
const origin = 'https://localhost:3000';
const companion = createCompanion({
  port: 43188,
  development: true,
  log: () => {},
  fetchImpl: async (url, init = {}) => {
    if (url === origin + '/api/arc/context') {
      // Only the self-signed local QA endpoint uses this test transport.
      return new Promise((resolve, reject) => {
        const req = https.request(
          url,
          {
            method: 'POST',
            rejectUnauthorized: false,
            headers: init.headers,
            signal: init.signal,
          },
          (res) => {
            let size = 0;
            const parts = [];
            res.on('data', (p) => {
              size += p.length;
              if (size > 150000) req.destroy(new Error('Oversized test proof'));
              else parts.push(p);
            });
            res.on('end', () =>
              resolve(
                new Response(Buffer.concat(parts), {
                  status: res.statusCode,
                  headers: { 'Content-Type': 'application/json' },
                }),
              ),
            );
          },
        );
        req.on('error', reject);
        req.end(init.body);
      });
    }
    assert(url.startsWith('http://127.0.0.1:1235/'));
    if (url.endsWith('/api/v1/models')) return fetch(url, init);
    assert(url.endsWith('/v1/chat/completions'));
    assert(
      !init.body.includes('PRIVATE_P2') &&
        !init.body.includes('INFERRED_P2') &&
        !init.body.includes('UNRELATED_P2'),
    );
    const input = JSON.parse(init.body),
      context = JSON.parse(input.messages[1].content);
    process.send({
      type: 'model-input',
      memory: context.memory.map((r) => r.text),
      actions: context.approvedActions.length,
    });
    if (process.env.GROVE_ARC_TEST_REAL === '1') return fetch(url, init);
    const p = input.response_format.json_schema.schema.properties;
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
process.send({
  type: 'ready',
  pid: process.pid,
  code: companion.startupPairing().code,
});
process.on('message', (m) => {
  if (m === 'pair')
    process.send({ type: 'pair', code: companion.startupPairing().code });
});
process.on('disconnect', () => {
  companion.server.closeAllConnections();
  companion.server.close();
});
