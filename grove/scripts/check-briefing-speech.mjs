// Synthetic text, installed Windows synthesis to RAM only. No speakers or microphone.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createWindowsSpeech } from './windows-speech.mjs';
import { createCompanion } from './local-ai-companion.mjs';
const native = createWindowsSpeech({ silentTest: true });
const events = [];
await native.speak(
  'Grove synthetic briefing verification.',
  0.8,
  new AbortController().signal,
  (e) => events.push(e),
);
assert.deepEqual(events, ['started', 'completed']);
assert.equal(native.busy, false);
const abort = new AbortController();
await assert.rejects(
  native.speak(
    'This synthetic sample tests cancellation. '.repeat(30),
    0.8,
    abort.signal,
    (e) => {
      if (e === 'started') abort.abort();
    },
  ),
  /cancelled/,
);
assert.equal(
  native.busy,
  false,
  'Cancellation awaits native child exit before another request',
);
await native.speak(
  'Recovery verified.',
  0.8,
  new AbortController().signal,
  () => {},
);
const ownerFile = path.resolve('work/native-speech-owner-test.mjs');
fs.writeFileSync(
  ownerFile,
  `import {createWindowsSpeech} from '../scripts/windows-speech.mjs';
const engine=createWindowsSpeech({silentTest:true});
await engine.speak('Synthetic parent crash cleanup sample. '.repeat(35),.8,new AbortController().signal,event=>{
 if(event==='started')process.send({pid:engine.workerPid});
});`,
);
const owner = fork(ownerFile, [], { silent: true, execArgv: [] });
let workerPid,
  workerExited = false;
try {
  const message = await Promise.race([
    once(owner, 'message'),
    new Promise((_, reject) =>
      setTimeout(
        () => reject(new Error('Owner probe timed out')),
        10000,
      ).unref(),
    ),
  ]);
  workerPid = message[0].pid;
  assert(Number.isInteger(workerPid));
  const exited = once(owner, 'exit');
  owner.kill();
  await exited;
  let running = true;
  for (let i = 0; i < 60 && running; i++) {
    await new Promise((r) => setTimeout(r, 50));
    try {
      process.kill(workerPid, 0);
    } catch {
      running = false;
    }
  }
  workerExited = !running;
  assert.equal(
    running,
    false,
    'A crashed Node owner must not leave its Windows speech worker running',
  );
} finally {
  owner.kill();
  if (workerPid && !workerExited) {
    try {
      process.kill(workerPid);
    } catch {
      /* Already exited. */
    }
  }
}
const companion = createCompanion({
  port: 43183,
  development: true,
  windowsSpeech: native,
  log: () => {},
});
await companion.listen();
const base = 'http://127.0.0.1:43183',
  origin = 'https://localhost:3000';
let token = '';
const call = (url, method = 'POST', body, override = {}) =>
  fetch(base + url, {
    method,
    headers: {
      Origin: origin,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...override,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
try {
  assert.equal((await call('/voice/speak')).status, 401);
  const paired = await call('/pair', 'POST', null, {
    'X-Grove-Pair-Code': companion.startupPairing().code,
  });
  token = (await paired.json()).token;
  assert.equal(
    (await call('/voice/speak', 'POST', {}, { Origin: 'https://evil.test' }))
      .status,
    403,
  );
  const id = randomUUID(),
    payload = {
      id,
      text: 'Grove synthetic native route.',
      volume: 0.8,
      consent: true,
    };
  assert.equal(
    (await call('/voice/speak', 'POST', payload)).status,
    400,
    'An active lease is required',
  );
  assert.equal(
    (await call('/voice/lease', 'POST', { id, kind: 'speech' })).status,
    200,
  );
  assert.equal(
    (await call('/voice/lease', 'POST', { id: randomUUID(), kind: 'speech' }))
      .status,
    409,
    'Same-token requests cannot overwrite a different speech lease',
  );
  assert.equal(
    (await call('/voice/speak', 'POST', { ...payload, consent: false })).status,
    400,
  );
  assert.equal(
    (await call('/voice/speak', 'POST', { ...payload, text: 'x'.repeat(1601) }))
      .status,
    400,
  );
  const response = await call('/voice/speak', 'POST', payload);
  assert.equal(response.status, 200);
  assert.deepEqual(
    (await response.text())
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s).event),
    ['started', 'completed'],
  );
  assert.equal(native.busy, false);
  assert.equal(
    (await call('/voice/speak', 'POST', payload)).status,
    400,
    'Completed playback releases its lease',
  );
  const abortHttp = new AbortController();
  await call('/voice/lease', 'POST', { id, kind: 'speech' });
  const r = await fetch(base + '/voice/speak', {
    method: 'POST',
    signal: abortHttp.signal,
    headers: {
      Origin: origin,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      ...payload,
      text: 'Cancellation of this synthetic long sample. '.repeat(30),
    }),
  });
  const reader = r.body.getReader();
  await reader.read();
  abortHttp.abort();
  await reader.cancel().catch(() => {});
  for (let i = 0; i < 60 && native.busy; i++)
    await new Promise((r) => setTimeout(r, 50));
  assert.equal(
    native.busy,
    false,
    'Interrupted HTTP playback leaves no native worker',
  );
  console.log(
    'PASS: native synthetic start/completion, abort/exit/recovery, parent-crash cleanup, auth/origin/consent/size/lease gates, duplicate rejection, streamed events and interrupted-request cleanup. No speaker playback or mic access.',
  );
} finally {
  companion.server.closeAllConnections();
  await new Promise((resolve) => companion.server.close(resolve));
  native.close();
}
