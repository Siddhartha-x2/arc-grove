// ARC ↔ Grove through the connector API only. Needs a LOCAL Grove server
// (default http://localhost:3000, e.g. `npx vinext dev --port 3000`). Uses two
// disposable @grove.test accounts in LOCAL D1 and removes them afterwards.
// ARC_REAL_MODEL=1 routes requests with the real local Qwen instead of the fixture.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createArcService } from '../arc/service.mjs';
import { createModel } from '../arc/core/model.mjs';
import { freePort } from './test-loopback.mjs';
import { fixtureModel } from './arc-fixture-model.mjs';

const grove = process.env.GROVE_TEST_ORIGIN || 'http://localhost:3000';
assert(['localhost', '127.0.0.1'].includes(new URL(grove).hostname), 'local Grove only');
const ist = (offset = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now() + offset * 86400000);
const accounts = [];
async function account(label) {
  const email = `arc-connector-${label}-${randomBytes(6).toString('hex')}@grove.test`;
  accounts.push(email);
  const r = await fetch(grove + '/api/auth/sign-up/email', {
    method: 'POST',
    headers: { Origin: grove, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: randomBytes(24).toString('base64url'), name: 'ARC Connector QA' }),
  });
  assert.equal(r.status, 200, 'sign-up ' + (await r.clone().text()));
  const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const session = (method, route, body) =>
    fetch(grove + route, {
      method,
      headers: { Cookie: cookie, ...(method !== 'GET' ? { Origin: grove } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const planner = async () => (await session('GET', '/api/planner')).json();
  const { state, revision } = await planner();
  state.tasks = [
    { id: `${label}-java`, title: `Synthetic ${label} Java assignment`, subject: 'Java', due: ist(0), priority: 'high', done: false },
    { id: `${label}-portfolio`, title: `Synthetic ${label} portfolio research`, subject: 'Projects', due: ist(3), priority: 'low', done: false },
  ];
  assert.equal((await session('PUT', '/api/planner', { state, revision })).status, 200);
  return { email, session, planner };
}
const cleanup = () =>
  spawnSync(
    process.execPath,
    ['--require', '../esbuild-local-fs.cjs', 'node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'DB', '--local', '--config', 'wrangler.jsonc', '--command',
      `DELETE FROM planners WHERE user_id IN (SELECT 'grove:' || id FROM grove_user WHERE email IN (${accounts.map((e) => `'${e}'`).join(',')}) AND name='ARC Connector QA'); DELETE FROM grove_user WHERE email IN (${accounts.map((e) => `'${e}'`).join(',')}) AND name='ARC Connector QA'`],
    { encoding: 'utf8', env: { ...process.env, WRANGLER_WRITE_LOGS: 'false' } },
  );

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-grove-'));
const real = process.env.ARC_REAL_MODEL === '1';
const port = await freePort();
const service = await createArcService({ dataDir, port, model: real ? createModel() : fixtureModel() });
await service.listen();
const control = JSON.parse(fs.readFileSync(path.join(dataDir, 'control.json'), 'utf8'));
const arc = async (method, route, body) =>
  (await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: { Authorization: `Bearer ${control.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })).json();
const say = (text) => arc('POST', '/v1/message', { text });
const report = { model: real ? 'real Qwen via LM Studio' : 'fixture', checks: [] };
const check = (name) => report.checks.push(name);
try {
  const a = await account('a'),
    b = await account('b');
  const target = ist(5);

  // Issue a scoped token through the signed-in owner's session.
  assert.equal((await a.session('POST', '/api/connector/token', { scopes: ['tasks:admin'] })).status, 400);
  const noOrigin = await fetch(grove + '/api/connector/token', { method: 'POST', headers: { Cookie: 'x=y', 'Content-Type': 'application/json' }, body: '{"scopes":["tasks:read"]}' });
  assert.equal(noOrigin.status, 401, 'no session, no token');
  const issued = await (await a.session('POST', '/api/connector/token', { scopes: ['tasks:read', 'tasks:write'] })).json();
  assert.match(issued.token, /^gv1\./);
  const plannerText = JSON.stringify(await a.planner());
  assert(!plannerText.includes('connectors') && !plannerText.includes(issued.token.split('.').pop()), 'grants never reach the browser');
  check('owner issues scoped token; browser planner never sees grants');

  // A browser save cannot tamper with or drop the grant.
  const p = await a.planner();
  p.state.connectors = { version: 1 };
  assert.equal((await a.session('PUT', '/api/planner', { state: p.state, revision: p.revision })).status, 200);
  assert.equal((await (await a.session('GET', '/api/connector/token')).json()).connected, true);

  // Browsers and forged tokens are refused by the connector API.
  assert.equal((await fetch(grove + '/api/connector/v1/tasks', { headers: { Authorization: 'Bearer ' + issued.token, Origin: grove } })).status, 403);
  const [, , gid, secret] = issued.token.split('.');
  const forged = `gv1.${Buffer.from(JSON.stringify('x')).toString('base64url')}.${gid}.${secret}`;
  assert.equal((await fetch(grove + '/api/connector/v1/tasks', { headers: { Authorization: 'Bearer ' + forged } })).status, 401);
  const bUser = (await (await b.session('GET', '/api/auth/get-session')).json()).user.id;
  const crossAccount = `gv1.${Buffer.from('grove:' + bUser).toString('base64url')}.${gid}.${secret}`;
  assert.equal((await fetch(grove + '/api/connector/v1/tasks', { headers: { Authorization: 'Bearer ' + crossAccount } })).status, 401, "A's secret cannot open B");
  check('connector API refuses browser origins, forged and cross-account tokens');

  // ARC connects with the token (stored DPAPI-protected in ARC's own profile).
  const connected = await arc('POST', '/v1/connectors/grove', { baseUrl: grove + '/', token: issued.token });
  assert.equal(connected.grove.state, 'connected');
  let r = await say('what are my grove tasks?');
  assert.match(r.reply, /Synthetic a Java assignment/);
  assert(!r.reply.includes('Synthetic b'), 'only the authorized account');
  check('ARC reads authorized Grove tasks headlessly (no browser tab)');

  // Propose → nothing changes → confirm → visible in Grove → Undo.
  r = await say(`move my portfolio research task to ${target}`);
  assert(r.proposal, JSON.stringify(r));
  assert.equal((await a.planner()).state.tasks[1].due, ist(3), 'proposal changes nothing');
  r = await arc('POST', `/v1/proposals/${r.proposal.id}/confirm`);
  assert.match(r.reply, /Done in Grove/);
  let s = (await a.planner()).state;
  assert.equal(s.tasks[1].due, target, 'confirmed change appears in Grove');
  assert.equal(s.arc.actions.at(-1).status, 'committed');
  assert.match((await arc('POST', `/v1/undo/${r.receiptId}`)).reply, /Undone/);
  s = (await a.planner()).state;
  assert.equal(s.tasks[1].due, ist(3));
  assert.equal(s.arc.actions.at(-1).status, 'undone');
  check('reschedule: proposal → confirm → saved in Grove with receipt → Undo restored');

  // Reject changes nothing.
  r = await say('set my portfolio research task priority to high');
  assert(r.proposal);
  await arc('POST', `/v1/proposals/${r.proposal.id}/reject`);
  assert.equal((await a.planner()).state.tasks[1].priority, 'low');
  check('reject leaves Grove unchanged');

  // Stale: the user edits the task in Grove before confirming.
  r = await say(`move my portfolio research task to ${target}`);
  const before = await a.planner();
  before.state.tasks[1].title = 'Synthetic a portfolio research (edited in Grove)';
  await a.session('PUT', '/api/planner', { state: before.state, revision: before.revision });
  r = await arc('POST', `/v1/proposals/${r.proposal.id}/confirm`);
  assert(r.failed && /changed/.test(r.reply), JSON.stringify(r));
  assert.equal((await a.planner()).state.tasks[1].due, ist(3));
  check('stale proposal after a Grove edit is refused; nothing saved');

  // Undo after a later Grove edit is refused (no silent overwrite).
  r = await say(`move my portfolio research task to ${target}`);
  const done = await arc('POST', `/v1/proposals/${r.proposal.id}/confirm`);
  const later = await a.planner();
  later.state.tasks[1].priority = 'medium';
  await a.session('PUT', '/api/planner', { state: later.state, revision: later.revision });
  assert.match((await arc('POST', `/v1/undo/${done.receiptId}`)).reply, /changed|safe/i);
  assert.equal((await a.planner()).state.tasks[1].priority, 'medium');
  check('Undo after a newer Grove edit is refused');

  // Read-only scope: writes forbidden.
  const ro = await (await a.session('POST', '/api/connector/token', { scopes: ['tasks:read'] })).json();
  await arc('POST', '/v1/connectors/grove', { baseUrl: grove + '/', token: ro.token });
  r = await say('set my java assignment priority to low');
  r = await arc('POST', `/v1/proposals/${r.proposal.id}/confirm`);
  assert(r.failed && /tasks:write/.test(r.reply), JSON.stringify(r));
  check('read-only grant cannot write; rotation invalidates the old token');
  assert.equal((await fetch(grove + '/api/connector/v1/tasks', { headers: { Authorization: 'Bearer ' + issued.token } })).status, 401);

  // Revoke: ARC reports it and keeps working.
  await a.session('DELETE', '/api/connector/token');
  assert.match((await say('what are my grove tasks?')).reply, /rejected|Reconnect/);
  check('revoked grant: ARC reports it');

  // Memory belongs to ARC and survives disconnecting Grove; Grove offline is reported.
  r = await say('remember that my portfolio deadline matters most this month');
  await arc('POST', `/v1/proposals/${r.proposal.id}/confirm`);
  await arc('DELETE', '/v1/connectors/grove');
  const offline = await freePort();
  await arc('POST', '/v1/connectors/grove', { baseUrl: `http://127.0.0.1:${offline}/`, token: 'gv1.' + 'x'.repeat(60) });
  assert.match((await say('what are my grove tasks?')).reply, /unavailable/);
  assert.match((await say('what do I remember about my portfolio deadline?')).reply, /portfolio deadline matters most/);
  assert.equal((await arc('GET', '/v1/status')).connectors['google-calendar'].state, 'not-authorized', 'Calendar state independent of Grove');
  check('ARC memory and conversation continue with Grove disconnected or offline; Calendar state independent');

  // Grove itself was untouched by ARC being stopped: browser planner works.
  await service.close();
  const g = await a.planner();
  g.state.tasks[0].priority = 'medium';
  assert.equal((await a.session('PUT', '/api/planner', { state: g.state, revision: g.revision })).status, 200);
  check('Grove planner saves normally with ARC stopped');
  console.log(JSON.stringify(report, null, 2));
  console.log('PASS: ARC ↔ Grove connector vertical slice.');
} finally {
  await service.close().catch(() => {});
  fs.rmSync(dataDir, { recursive: true, force: true });
  const c = cleanup();
  assert.equal(c.status, 0, 'local QA cleanup failed');
}
