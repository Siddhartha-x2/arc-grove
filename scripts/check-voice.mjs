import './check-weekly-planner.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateAudio, createSpeechEngine } from './local-speech.mjs';
import { browserExecutable } from './grove-startup.mjs';
import { createCompanion } from './local-ai-companion.mjs';

assert.throws(() => validateAudio(Buffer.alloc(100)), /recording/);
assert.equal(browserExecutable('default'), null);
assert.throws(() => browserExecutable('cmd.exe'), /Choose/);

const companion = createCompanion({
  port: 43182,
  development: true,
  log: () => {},
});
await companion.listen();
const origin = 'https://localhost:3000',
  base = 'http://127.0.0.1:43182';
const call = (url, init = {}, token = '') =>
  fetch(base + url, {
    ...init,
    headers: {
      Origin: origin,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
const pair = async () => {
  const code = companion.startupPairing().code;
  const r = await call('/pair', {
    method: 'POST',
    headers: { 'X-Grove-Pair-Code': code },
  });
  assert.equal(r.status, 200);
  return (await r.json()).token;
};
try {
  assert.equal((await call('/voice/status')).status, 401);
  const first = await pair(),
    second = await pair();
  assert.equal(
    (
      await fetch(base + '/voice/status', {
        headers: {
          Origin: 'https://evil.example',
          Authorization: `Bearer ${first}`,
        },
      })
    ).status,
    403,
  );
  const lease = (token, kind, id, method = 'POST') =>
    call(
      '/voice/lease',
      {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, id }),
      },
      token,
    );
  const a = crypto.randomUUID(),
    b = crypto.randomUUID();
  assert.equal((await lease(first, 'microphone', a)).status, 200);
  assert.equal((await lease(second, 'microphone', b)).status, 409);
  assert.equal((await lease(second, 'speech', b)).status, 409);
  assert.equal((await lease(second, 'microphone', a, 'DELETE')).status, 200);
  assert.equal(
    (await lease(second, 'microphone', b)).status,
    409,
    'other tab cannot release lease',
  );
  assert.equal((await lease(first, 'microphone', a, 'DELETE')).status, 200);
  assert.equal((await lease(second, 'speech', b)).status, 200);
  await call('/disconnect', { method: 'DELETE' }, second);
  assert.equal(
    (await lease(first, 'speech', a)).status,
    200,
    'disconnect releases cross-browser lease',
  );
  await lease(first, 'speech', a, 'DELETE');
  assert.equal(
    (
      await call(
        '/voice/transcribe',
        {
          method: 'POST',
          headers: { 'Content-Type': 'audio/wav' },
          body: Buffer.alloc(100),
        },
        first,
      )
    ).status,
    409,
  );
  await lease(first, 'microphone', a);
  assert.equal(
    (
      await call(
        '/voice/transcribe',
        {
          method: 'POST',
          headers: { 'Content-Type': 'audio/wav' },
          body: Buffer.alloc(100),
        },
        first,
      )
    ).status,
    422,
  );
  assert.equal(
    (
      await call(
        '/voice/lease',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{broken',
        },
        first,
      )
    ).status,
    422,
  );
  const fixture = 'work/speech-fixtures/0.wav';
  if (
    fs.existsSync(fixture) &&
    (await (await call('/voice/status', {}, first)).json()).installed
  ) {
    await lease(first, 'microphone', a);
    const r = await call(
      '/voice/transcribe',
      {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav' },
        body: fs.readFileSync(fixture),
      },
      first,
    );
    assert.equal(r.status, 200);
    assert.match((await r.json()).text, /what should i work on today/i);
    await lease(first, 'microphone', a);
    const httpAbort = new AbortController();
    const interrupted = call(
      '/voice/transcribe',
      {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav' },
        body: fs.readFileSync(fixture),
        signal: httpAbort.signal,
      },
      first,
    );
    let transcriptionStarted = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await (await call('/voice/status', {}, first)).json()).busy) {
        transcriptionStarted = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert(
      transcriptionStarted,
      'The abort test must interrupt a running transcription',
    );
    httpAbort.abort();
    await assert.rejects(interrupted, { name: 'AbortError' });
    let recovered = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (!(await (await call('/voice/status', {}, first)).json()).busy) {
        recovered = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert(recovered, 'HTTP disconnect must release the shared speech worker');
    const engine = createSpeechEngine(),
      controller = new AbortController();
    const job = engine.transcribe(fs.readFileSync(fixture), controller.signal);
    await assert.rejects(
      engine.transcribe(fs.readFileSync(fixture), new AbortController().signal),
      /Another tab/,
    );
    controller.abort();
    await assert.rejects(job, /cancelled/);
    assert.equal(engine.status().busy, false);
    assert.match(
      (
        await engine.transcribe(
          fs.readFileSync(fixture),
          AbortSignal.timeout(45000),
        )
      ).text,
      /what should i work on today/i,
    );
  }
} finally {
  companion.server.closeAllConnections();
  await new Promise((resolve) => companion.server.close(resolve));
}
console.log(
  'Voice checks passed: deterministic conversation, confirmation, CAS/expiry/idempotency, IST dates, task identity, focus lifecycle, no invented work, auth/origins, cross-browser leases, malformed audio and optional real CPU fixture transcription.',
);
