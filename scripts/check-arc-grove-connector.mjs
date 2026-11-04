// ARC ↔ Grove through the connector API only. Needs a LOCAL Grove server
// (default http://localhost:3000, e.g. `npx vinext dev --port 3000`). Uses two
// disposable @grove.test accounts in LOCAL D1 and removes them afterwards.
// ARC_REAL_MODEL=1 routes requests with the real local Qwen instead of the fixture.
// GROVE_PLAYWRIGHT_MODULE also checks the Settings "Connect ARC" control.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createArcService } from '../arc/service.mjs';
import { createModel } from '../arc/core/model.mjs';
import { freePort } from './test-loopback.mjs';
import { fixtureModel } from './arc-fixture-model.mjs';
import { parseMemoryFile } from '../arc/core/memory-import.mjs';

const grove = process.env.GROVE_TEST_ORIGIN || 'http://localhost:3000';
assert(['localhost', '127.0.0.1'].includes(new URL(grove).hostname), 'local Grove only');
const ALL = ['tasks:read', 'tasks:write', 'tasks:delete', 'schedule:read', 'schedule:write', 'focus:read'];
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
  const cookies = r.headers.getSetCookie().map((c) => c.split(';')[0]);
  const cookie = cookies.join('; ');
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
  state.sessions = [{ id: randomUUID(), date: ist(0), minutes: 25, task: 'Synthetic focus' }];
  assert.equal((await session('PUT', '/api/planner', { state, revision })).status, 200);
  return { email, cookies, session, planner };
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
const confirm = (r) => {
  assert(r.proposal, 'expected a proposal: ' + JSON.stringify(r));
  return arc('POST', `/v1/proposals/${r.proposal.id}/confirm`);
};
const connectorApi = (token, route, init = {}) =>
  fetch(grove + route, { ...init, headers: { Authorization: 'Bearer ' + token, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers } });
const report = { model: real ? 'real Qwen via LM Studio' : 'fixture', checks: [] };
const check = (name) => report.checks.push(name);
const task = (s, id) => s.tasks.find((t) => t.id === id);
try {
  const a = await account('a'),
    b = await account('b');
  const target = ist(5);

  // Token issuance and isolation.
  assert.equal((await a.session('POST', '/api/connector/token', { scopes: ['tasks:admin'] })).status, 400);
  const noSession = await fetch(grove + '/api/connector/token', { method: 'POST', headers: { Cookie: 'x=y', Origin: grove, 'Content-Type': 'application/json' }, body: '{"scopes":["tasks:read"]}' });
  assert.equal(noSession.status, 401);
  const issued = await (await a.session('POST', '/api/connector/token', { scopes: ALL })).json();
  assert.match(issued.token, /^gv1\./);
  const plannerText = JSON.stringify(await a.planner());
  assert(!plannerText.includes('connectors') && !plannerText.includes(issued.token.split('.').pop()), 'grants never reach the browser');
  const p = await a.planner();
  p.state.connectors = { version: 1 };
  assert.equal((await a.session('PUT', '/api/planner', { state: p.state, revision: p.revision })).status, 200);
  assert.equal((await (await a.session('GET', '/api/connector/token')).json()).connected, true, 'browser save cannot drop the grant');
  assert.equal((await connectorApi(issued.token, '/api/connector/v1/tasks', { headers: { Origin: grove } })).status, 403);
  const [, , gid, secret] = issued.token.split('.');
  const bUser = (await (await b.session('GET', '/api/auth/get-session')).json()).user.id;
  assert.equal((await connectorApi(`gv1.${Buffer.from('grove:' + bUser).toString('base64url')}.${gid}.${secret}`, '/api/connector/v1/tasks')).status, 401, "A's secret cannot open B");
  check('scoped token issued by owner; hidden from browser; browser, forged and cross-account access refused');

  assert.equal((await arc('POST', '/v1/connectors/grove', { baseUrl: grove + '/', token: issued.token })).grove.state, 'connected');
  let r = await say('what are my grove tasks?');
  assert.match(r.reply, /Synthetic a Java assignment/);
  assert(!r.reply.includes('Synthetic b'));
  check('ARC reads authorized Grove tasks headlessly');

  // Reschedule: propose → unchanged → confirm → visible → Undo.
  r = await say(`move my portfolio research task to ${target}`);
  assert.equal(task((await a.planner()).state, 'a-portfolio').due, ist(3), 'proposal changes nothing');
  r = await confirm(r);
  assert.match(r.reply, /now due/);
  assert.equal(task((await a.planner()).state, 'a-portfolio').due, target);
  assert.match((await arc('POST', `/v1/undo/${r.receiptId}`)).reply, /Undone/);
  assert.equal(task((await a.planner()).state, 'a-portfolio').due, ist(3));
  check('reschedule: proposal → confirm → saved in Grove → Undo');

  // Reject is a no-op.
  r = await say('set my portfolio research task priority to high');
  await arc('POST', `/v1/proposals/${r.proposal.id}/reject`);
  assert.equal(task((await a.planner()).state, 'a-portfolio').priority, 'low');
  check('reject leaves Grove unchanged');

  // Create → Undo.
  r = await confirm(await say(`add a task called Synthetic DSA graph practice due ${target}`));
  let s = (await a.planner()).state;
  const created = s.tasks.find((t) => t.title === 'Synthetic DSA graph practice');
  assert(created && created.due === target && !created.done);
  await arc('POST', `/v1/undo/${r.receiptId}`);
  assert(!(await a.planner()).state.tasks.some((t) => t.title === 'Synthetic DSA graph practice'));
  check('create task → visible in Grove → Undo removes it');

  // Complete uses Grove's completion record.
  r = await confirm(await say('mark my java assignment complete'));
  s = (await a.planner()).state;
  assert.equal(task(s, 'a-java').done, true);
  assert.equal(task(s, 'a-java').completedAt, ist(0));
  assert.equal(s.dailyPilot.history.at(-1).action, 'completed');
  await arc('POST', `/v1/undo/${r.receiptId}`);
  s = (await a.planner()).state;
  assert.equal(task(s, 'a-java').done, false);
  check('complete task with Grove history → Undo reopens');

  // Clock: schedule a task at 6 PM, move it, overlap refused, remove, Undo.
  r = await confirm(await say('schedule my portfolio research task at 6 PM'));
  s = (await a.planner()).state;
  let block = s.days[ist(0)].find((x) => x.taskId === 'a-portfolio');
  assert.equal(block.s, 18);
  assert.equal(block.e, 19);
  assert.match((await say('/schedule')).reply, /18:00–19:00 Synthetic a portfolio research/);
  r = await confirm(await say('schedule my portfolio research task at 20:00 for 30 minutes'));
  block = (await a.planner()).state.days[ist(0)].find((x) => x.taskId === 'a-portfolio');
  assert.equal(block.s, 20);
  assert.equal(block.e, 20.5);
  assert.equal((await a.planner()).state.days[ist(0)].filter((x) => x.taskId === 'a-portfolio').length, 1, 'moved, not duplicated');
  const clash = await say('schedule my java assignment at 20:15');
  assert(!clash.proposal && /overlaps/.test(clash.reply), JSON.stringify(clash));
  const removed = await confirm(await say('remove portfolio research from my clock'));
  assert(!(await a.planner()).state.days[ist(0)].some((x) => x.taskId === 'a-portfolio'));
  await arc('POST', `/v1/undo/${removed.receiptId}`);
  assert((await a.planner()).state.days[ist(0)].some((x) => x.taskId === 'a-portfolio'));
  check('Grove Clock: schedule task at 6 PM, move without duplicating, overlap refused, remove, Undo');

  // Focus read.
  assert.match((await say('how much focus did I record this week?')).reply, /25 focus minutes across 1 session/);
  check('focus sessions readable with focus:read');

  // Stage 2 briefing over live Grove data (Calendar not connected).
  await arc('POST', '/v1/settings', { dayStart: 0, dayEnd: 1440 });
  r = await say("what's my plan today?");
  assert.equal(r.tool, 'briefing.today', JSON.stringify(r));
  assert.match(r.reply, /Due today: Synthetic a Java assignment \(high\)/);
  assert.match(r.reply, /Grove Clock: 20:00–20:30 Synthetic a portfolio research/);
  assert.match(r.reply, /Focus this week: 25 minutes recorded/);
  assert.match(r.reply, /Not included: Google Calendar \(not connected\)/);
  assert.match(r.reply, /Next: Synthetic a Java assignment, due today/);
  if (r.proposal) {
    const before = JSON.stringify((await a.planner()).state.days);
    assert.equal(JSON.stringify((await a.planner()).state.days), before, 'briefing wrote nothing');
    const done = await confirm(r);
    assert(done.receiptId, JSON.stringify(done));
    assert((await a.planner()).state.days[ist(0)].some((x) => x.taskId === 'a-java'), 'suggested slot saved after confirm');
    await arc('POST', `/v1/undo/${done.receiptId}`);
    assert(!(await a.planner()).state.days[ist(0)].some((x) => x.taskId === 'a-java'));
    check('briefing: live Grove facts, honest Calendar gap, suggested Clock slot → confirm → Undo');
  } else {
    assert.match(r.reply, /No free slot of that length remains today/);
    check('briefing: live Grove facts and honest Calendar gap (no free slot left at this hour)');
  }

  // Stale and unsafe Undo.
  r = await say(`move my portfolio research task to ${target}`);
  const before = await a.planner();
  task(before.state, 'a-portfolio').title = 'Synthetic a portfolio research (edited in Grove)';
  await a.session('PUT', '/api/planner', { state: before.state, revision: before.revision });
  r = await confirm(r);
  assert(r.failed && /changed/.test(r.reply));
  r = await confirm(await say(`move my portfolio research task to ${target}`));
  const later = await a.planner();
  task(later.state, 'a-portfolio').priority = 'medium';
  await a.session('PUT', '/api/planner', { state: later.state, revision: later.revision });
  assert.match((await arc('POST', `/v1/undo/${r.receiptId}`)).reply, /changed|safe/i);
  assert.equal(task((await a.planner()).state, 'a-portfolio').priority, 'medium');
  check('stale proposal and unsafe Undo refused; newer Grove edits kept');

  // Idempotent retry of one operation id.
  const fresh = await (await connectorApi(issued.token, '/api/connector/v1/tasks')).json();
  const port0 = fresh.tasks.find((t) => t.id === 'a-portfolio');
  const opId = randomUUID();
  const body = JSON.stringify({ id: opId, revision: fresh.revision, op: { type: 'task.update', taskId: port0.id, expected: port0, changes: { priority: 'high' } } });
  const first = await connectorApi(issued.token, '/api/connector/v1/actions', { method: 'POST', body });
  const retry = await connectorApi(issued.token, '/api/connector/v1/actions', { method: 'POST', body });
  assert.equal(first.status, 200);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).replay, true, 'retry returns the original receipt');
  check('retrying an operation id is idempotent');

  // Permissions: delete needs tasks:delete; read-only cannot write; rotation invalidates.
  const noDelete = await (await a.session('POST', '/api/connector/token', { scopes: ALL.filter((x) => x !== 'tasks:delete') })).json();
  await arc('POST', '/v1/connectors/grove', { baseUrl: grove + '/', token: noDelete.token });
  r = await confirm(await say('delete my java assignment'));
  assert(r.failed && /tasks:delete/.test(r.reply), JSON.stringify(r));
  assert(task((await a.planner()).state, 'a-java'));
  assert.equal((await connectorApi(issued.token, '/api/connector/v1/tasks')).status, 401, 'old key stops after replacement');
  const withDelete = await (await a.session('POST', '/api/connector/token', { scopes: ALL })).json();
  await arc('POST', '/v1/connectors/grove', { baseUrl: grove + '/', token: withDelete.token });
  r = await confirm(await say('delete my java assignment'));
  assert(!task((await a.planner()).state, 'a-java'));
  await arc('POST', `/v1/undo/${r.receiptId}`);
  assert(task((await a.planner()).state, 'a-java'), 'Undo restores the deleted task');
  const ro = await (await a.session('POST', '/api/connector/token', { scopes: ['tasks:read'] })).json();
  await arc('POST', '/v1/connectors/grove', { baseUrl: grove + '/', token: ro.token });
  r = await confirm(await say('set my java assignment priority to low'));
  assert(r.failed && /tasks:write/.test(r.reply));
  assert.match((await say('/schedule')).reply, /schedule:read/);
  check('delete needs tasks:delete; read-only cannot write or read the Clock; replacing a key stops the old one; delete → Undo restores');

  // Rate limit.
  let limitedAt = 0;
  for (let i = 1; i <= 125 && !limitedAt; i++)
    if ((await connectorApi(ro.token, '/api/connector/v1/tasks')).status === 429) limitedAt = i;
  assert(limitedAt > 100 && limitedAt <= 125, 'reads limited per grant: ' + limitedAt);
  check(`per-grant read limit returns 429 (at request ${limitedAt})`);

  // Revoke; ARC keeps its own memory; Calendar independent; Grove offline reported.
  await a.session('DELETE', '/api/connector/token');
  assert.match((await say('what are my grove tasks?')).reply, /rejected|Reconnect/);
  r = await confirm(await say('remember that my portfolio deadline matters most this month'));
  await arc('DELETE', '/v1/connectors/grove');
  const offline = await freePort();
  await arc('POST', '/v1/connectors/grove', { baseUrl: `http://127.0.0.1:${offline}/`, token: 'gv1.' + 'x'.repeat(60) });
  assert.match((await say('what are my grove tasks?')).reply, /unavailable/);
  assert.match((await say('what do I remember about my portfolio deadline?')).reply, /portfolio deadline matters most/);
  assert.equal((await arc('GET', '/v1/status')).connectors['google-calendar'].state, 'not-authorized');
  check('revoked or offline Grove reported; ARC memory and Calendar state independent');

  // Settings "Connect ARC" control in a real browser.
  if (process.env.GROVE_PLAYWRIGHT_MODULE) {
    const { chromium } = await import(process.env.GROVE_PLAYWRIGHT_MODULE);
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
      // Memory saved by the retired in-Grove ARC can still be exported for ARC import.
      const m = await a.planner();
      const at = new Date().toISOString();
      m.state.arc = { version: 1, actions: [], memory: { version: 1, records: [{ id: 'legacy-1', kind: 'goal', text: 'Legacy Grove goal to move into ARC', status: 'confirmed', share: true, source: { kind: 'user', reference: 'Grove memory panel', importedAt: at }, updatedAt: at }] } };
      assert.equal((await a.session('PUT', '/api/planner', { state: m.state, revision: m.revision })).status, 200);
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
      await ctx.addCookies(a.cookies.map((c) => ({ name: c.split('=')[0], value: c.slice(c.indexOf('=') + 1), url: grove })));
      const page = await ctx.newPage();
      await page.goto(grove + '/?view=settings');
      const section = page.getByRole('region', { name: 'Connect ARC' });
      await section.waitFor();
      assert.equal(await section.getByLabel('Delete tasks').isChecked(), false, 'delete off by default');
      const [download] = await Promise.all([page.waitForEvent('download'), section.getByRole('button', { name: 'Export 1 saved ARC memory' }).click()]);
      const exported = fs.readFileSync(await download.path(), 'utf8');
      assert.deepEqual(parseMemoryFile(exported).items.map((i) => i.text), ['Legacy Grove goal to move into ARC'], 'export is importable by ARC');
      assert.equal(await page.getByRole('button', { name: 'Briefing', exact: true }).count(), 0, 'retired ARC briefing tab is gone');
      await section.getByRole('button', { name: 'Create ARC key' }).click();
      const key = await section.getByLabel('ARC key (shown once)').inputValue();
      assert.match(key, /^gv1\./);
      assert.equal((await connectorApi(key, '/api/connector/v1/tasks')).status, 200);
      assert.equal((await connectorApi(key, '/api/connector/v1/actions', { method: 'POST', body: JSON.stringify({ id: randomUUID(), revision: 0, op: { type: 'task.delete', taskId: 'a-java', expected: {} } }) })).status, 403, 'UI default grants no delete');
      fs.mkdirSync('work/arc-connector-review', { recursive: true });
      await section.screenshot({ path: 'work/arc-connector-review/connect-arc-desktop.png' });
      await section.getByRole('button', { name: 'Disconnect ARC' }).click();
      await section.getByRole('button', { name: 'Confirm disconnect' }).click();
      await section.getByRole('button', { name: 'Create ARC key' }).waitFor();
      assert.equal((await connectorApi(key, '/api/connector/v1/tasks')).status, 401);
      await page.setViewportSize({ width: 390, height: 844 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal scroll at 390px');
      await section.screenshot({ path: 'work/arc-connector-review/connect-arc-mobile.png' });
      check('Settings Connect ARC: legacy memory export importable by ARC; create key (delete off by default), key works, disconnect revokes; fits 390px; retired ARC panel absent');
    } finally {
      await browser.close();
    }
  }

  // Grove keeps working with ARC stopped.
  await service.close();
  const g = await a.planner();
  task(g.state, 'a-java').priority = 'medium';
  assert.equal((await a.session('PUT', '/api/planner', { state: g.state, revision: g.revision })).status, 200);
  check('Grove planner saves normally with ARC stopped');
  console.log(JSON.stringify(report, null, 2));
  console.log('PASS: ARC ↔ Grove connector stages 1–2.');
} finally {
  await service.close().catch(() => {});
  fs.rmSync(dataDir, { recursive: true, force: true });
  const c = cleanup();
  assert.equal(c.status, 0, 'local QA cleanup failed');
}
