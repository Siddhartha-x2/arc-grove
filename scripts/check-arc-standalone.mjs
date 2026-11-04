// ARC with no Grove at all: own process state, memory, credentials and API.
// Fixture model, temporary profile folder, OS-assigned loopback port.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createArcService } from '../arc/service.mjs';
import { createSecretStore } from '../arc/core/secrets.mjs';
import { freePort } from './test-loopback.mjs';
import { fixtureModel } from './arc-fixture-model.mjs';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-standalone-'));
let modelState = 'ready',
  clock = Date.now();
const model = fixtureModel({ state: () => modelState });
let port = await freePort();
let service = await createArcService({ dataDir, port, model, now: () => clock });
await service.listen();
const control = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'control.json'), 'utf8'));
const call = async (method, route, body, headers = {}) => {
  const r = await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: { Authorization: `Bearer ${control().token}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, body: await r.json() };
};
const say = async (text) => (await call('POST', '/v1/message', { text })).body;
try {
  // Local API boundary.
  assert.equal((await call('GET', '/v1/status', null, { Origin: 'https://evil.example' })).status, 403, 'browsers refused');
  assert.equal((await fetch(`http://127.0.0.1:${port}/v1/status`, { headers: { Authorization: 'Bearer wrong' } })).status, 403);
  assert.notEqual(port, 43177);

  // Independent connector states with no Grove configured.
  const status = (await call('GET', '/v1/status')).body;
  assert.equal(status.connectors.grove.state, 'not-connected');
  assert.equal(status.connectors['google-calendar'].state, 'not-authorized');
  assert.match((await say('what are my grove tasks?')).reply, /Grove is not connected/);
  assert.match((await say('show my calendar today')).reply, /Google Calendar is not connected/);
  assert.match((await say('hello ARC')).reply, /Fixture ARC reply/, 'conversation works without Grove');

  // Memory: proposal → reject changes nothing → confirm saves.
  let r = await say('remember that I prefer morning deep work for DSA practice');
  assert(r.proposal, 'memory needs confirmation');
  assert.equal((await call('GET', '/v1/memory')).body.records.length, 0);
  assert.match((await call('POST', `/v1/proposals/${r.proposal.id}/reject`)).body.reply, /Nothing was changed/);
  assert.equal((await call('GET', '/v1/memory')).body.records.length, 0);
  r = await say('remember that I prefer morning deep work for DSA practice');
  const ok = (await call('POST', `/v1/proposals/${r.proposal.id}/confirm`)).body;
  assert.match(ok.reply, /Saved to ARC memory/);
  assert.match((await call('POST', `/v1/proposals/${r.proposal.id}/confirm`)).body.reply, /no longer pending/, 'no double execution');

  // Expired proposals never execute.
  r = await say('remember my goal is an internship-ready portfolio');
  clock += 11 * 60000;
  assert.match((await call('POST', `/v1/proposals/${r.proposal.id}/confirm`)).body.reply, /expired/);

  // Restart: a new service process state retrieves the same memory.
  await service.close();
  port = await freePort();
  service = await createArcService({ dataDir, port, model, now: () => clock });
  await service.listen();
  r = await say('what do I prefer for DSA practice?');
  assert.match(r.reply, /morning deep work/);
  const records = (await call('GET', '/v1/memory')).body.records;
  assert.equal(records.length, 1);
  // Edit, private and delete affect retrieval.
  await call('POST', `/v1/memory/${records[0].id}`, { text: 'I prefer evening deep work for DSA practice' });
  assert.match((await say('what do I prefer for DSA practice?')).reply, /evening/);
  await call('POST', `/v1/memory/${records[0].id}`, { share: false });
  assert.match((await say('what do I prefer for DSA practice?')).reply, /no confirmed memory/);
  await call('DELETE', `/v1/memory/${records[0].id}`);
  assert.equal((await call('GET', '/v1/memory')).body.records.length, 0);

  // Model offline: ARC still answers deterministic commands.
  modelState = 'offline';
  assert.match((await say('plan my week')).reply, /local model is unavailable/);
  assert.match((await say('/status')).reply, /Model: offline/);
  modelState = 'ready';

  // Corrupt memory file: controlled recovery keeps valid records.
  await say('remember that I prefer short daily reviews');
  const p = (await call('GET', '/v1/status')).body.pending[0];
  await call('POST', `/v1/proposals/${p.id}/confirm`);
  const file = path.join(dataDir, 'memory.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.records.push({ id: 'broken', kind: 'secret', text: '' });
  fs.writeFileSync(file, JSON.stringify(data));
  assert.equal((await call('GET', '/v1/memory')).body.records.length, 1);
  assert(fs.readdirSync(dataDir).some((f) => f.startsWith('memory.json.damaged-')));
  fs.writeFileSync(file, '{not json');
  assert.equal((await call('GET', '/v1/memory')).body.records.length, 0, 'unreadable file recovers empty, original kept aside');

  // Credentials: DPAPI on Windows; the file never contains the secret.
  const store = createSecretStore(dataDir);
  await store.set('probe', 'gv1.synthetic-secret-value');
  assert.equal(await store.get('probe'), 'gv1.synthetic-secret-value');
  const raw = fs.readdirSync(path.join(dataDir, 'credentials')).map((f) => fs.readFileSync(path.join(dataDir, 'credentials', f)).toString('latin1')).join('');
  if (process.platform === 'win32') assert(!raw.includes('synthetic-secret-value'), 'DPAPI-protected at rest');
  await store.remove('probe');

  // Audit holds ids and outcomes, never request or memory text.
  const audit = fs.readFileSync(path.join(dataDir, 'audit.jsonl'), 'utf8');
  assert(!/deep work|DSA|portfolio|reviews/.test(audit));
  console.log('PASS: standalone ARC without Grove — local API auth, independent connector states, conversation, memory propose/reject/confirm, single-use and expiring proposals, restart persistence, edit/private/delete, model-offline fallback, corrupt-memory recovery, DPAPI credentials and text-free audit.');
} finally {
  await service.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
