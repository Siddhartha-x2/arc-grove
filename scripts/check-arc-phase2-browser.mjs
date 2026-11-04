import './check-weekly-planner.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fork, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { arcFixture } from './arc-fixture.mjs';
const { chromium } = await import(
  process.env.GROVE_PLAYWRIGHT_MODULE || 'playwright'
);
const origin = 'https://localhost:3000',
  dir = 'work/arc-phase2-review';
fs.mkdirSync(dir, { recursive: true });
const email = `arc-phase2-${randomBytes(8).toString('hex')}@grove.test`,
  password = randomBytes(24).toString('base64url');
const isolatedEmail = email.replace('@', '-isolated@');
let child, browser, page;
const inputs = [];
const report = {
  productionTouched: false,
  realOAuth: false,
  physicalAudio: 'not tested',
  checks: [],
};
const launch = async (real) => {
  child = fork('scripts/arc-test-companion.mjs', [], {
    env: {
      ...process.env,
      GROVE_ARC_TEST_COMPANION: '1',
      GROVE_ARC_TEST_REAL: real ? '1' : '0',
    },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    windowsHide: true,
  });
  child.on('message', (m) => {
    if (m.type === 'model-input') inputs.push(m);
  });
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error('Test companion did not start')),
      15000,
    );
    child.on('message', (m) => {
      if (m.type === 'ready') {
        clearTimeout(timer);
        resolve(m);
      }
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code) reject(Error('Test companion exited ' + code));
    });
  });
  return ready;
};
const stop = async () => {
  if (child?.exitCode === null) {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  child = null;
};
const read = async (c) => (await c.request.get(origin + '/api/planner')).json();
const waitSave = () =>
  page.waitForResponse(
    (r) => r.url().endsWith('/api/planner') && r.request().method() === 'PUT',
  );
const open = async () => {
  await page.getByRole('button', { name: 'ARC', exact: true }).click();
  await page.getByRole('region', { name: 'ARC agent briefing' }).waitFor();
  await page.waitForTimeout(200);
};
const pair = async (code) => {
  await page
    .getByRole('button', { name: 'Advice & connection', exact: true })
    .first()
    .click();
  await page.getByLabel('ARC pairing code').fill(code);
  await page.getByRole('button', { name: 'Connect ARC', exact: true }).click();
  await page.locator('.coach-dot.connected').waitFor();
  await page.getByRole('button', { name: 'Briefing', exact: true }).click();
};
const prepare = async () => {
  await page
    .getByRole('button', { name: 'Prepare my briefing', exact: true })
    .click();
  await page
    .getByText(
      'Briefing prepared from your verified Grove snapshot. No task changes were saved.',
      { exact: true },
    )
    .waitFor({ timeout: 95000 });
};
try {
  const ready = await launch(true);
  browser = await chromium.launch({
    executablePath: path.join(
      process.env.LOCALAPPDATA,
      'BraveSoftware/Brave-Browser/Application/brave.exe',
    ),
    headless: true,
    args: ['--mute-audio'],
  });
  const c = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 1440, height: 1000 },
  });
  assert.equal(
    (
      await c.request.post(origin + '/api/auth/sign-up/email', {
        headers: { Origin: origin, 'cf-connecting-ip': '192.0.2.238' },
        data: { email, password, name: 'ARC Phase Two QA' },
      })
    ).status(),
    200,
  );
  const current = await read(c),
    fixture = arcFixture(Date.now(), true);
  fixture.state.academy.profile.name = 'Example Student';
  const at = new Date().toISOString();
  fixture.state.arc = {
    version: 1,
    actions: [],
    memory: {
      version: 1,
      records: [
        {
          id: 'private',
          kind: 'goal',
          text: 'PRIVATE_P2 Java secret',
          status: 'confirmed',
          share: false,
          source: {
            kind: 'user',
            reference: 'privacy fixture',
            importedAt: at,
          },
          updatedAt: at,
        },
        {
          id: 'guess',
          kind: 'progress',
          text: 'INFERRED_P2 Java completed',
          status: 'inference',
          share: true,
          source: {
            kind: 'user',
            reference: 'inference fixture',
            importedAt: at,
          },
          updatedAt: at,
        },
        {
          id: 'other',
          kind: 'goal',
          text: 'UNRELATED_P2 tropical orchids',
          status: 'confirmed',
          share: true,
          source: {
            kind: 'user',
            reference: 'relevance fixture',
            importedAt: at,
          },
          updatedAt: at,
        },
      ],
    },
  };
  assert.equal(
    (
      await c.request.put(origin + '/api/planner', {
        headers: { Origin: origin },
        data: { state: fixture.state, revision: current.revision },
      })
    ).status(),
    200,
  );
  await c.route('http://127.0.0.1:43177/**', (r) =>
    r.continue({ url: r.request().url().replace(':43177', ':43188') }),
  );
  const cdp = await browser.newBrowserCDPSession(),
    { browserContextIds } = await cdp.send('Target.getBrowserContexts');
  for (const permission of ['loopback-network', 'local-network-access'])
    try {
      await cdp.send('Browser.setPermission', {
        permission: { name: permission },
        setting: 'granted',
        origin,
        browserContextId: browserContextIds.at(-1),
      });
    } catch {}
  page = await c.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin);
  await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
  await open();
  await pair(ready.code);
  await page.getByText('Saved ARC memory · 3 records', { exact: true }).click();
  await page
    .getByLabel('ARC memory text', { exact: true })
    .fill('Prepare Java and DBMS for my November exams');
  await page.getByLabel('Share this memory with ARC', { exact: true }).check();
  let saved = waitSave();
  await page.getByRole('button', { name: 'Save memory', exact: true }).click();
  assert.equal((await saved).status(), 200);
  let stored = await read(c);
  const goal = stored.state.arc.memory.records.find((r) =>
    r.text.startsWith('Prepare Java'),
  );
  assert(goal?.share);
  assert.equal(goal.status, 'confirmed');
  await page
    .getByLabel('Use relevant saved ARC memory', { exact: true })
    .check();
  await page.getByText('Context and permissions', { exact: true }).click();
  await page
    .getByLabel('ARC calendar source', { exact: true })
    .selectOption('synthetic');
  await page.getByText('Context and permissions', { exact: true }).click();
  await prepare();
  assert(
    (await page.locator('.arc-brief-result').innerText()).includes(goal.text),
  );
  assert(inputs.at(-1).memory.includes(goal.text));
  assert(!JSON.stringify(inputs).includes('_P2'));
  report.briefingText = await page
    .locator('.arc-brief-result .voice-reply')
    .innerText();
  await page.screenshot({ path: dir + '/memory-editor-desktop.png' });
  await page.getByText('Saved ARC memory · 4 records', { exact: true }).click();
  await page.locator('.coach-dialog').evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.screenshot({ path: dir + '/memory-briefing-desktop.png' });
  const oldPid = child.pid;
  await stop();
  const second = await launch(false);
  assert.notEqual(second.pid, oldPid);
  await page.reload();
  await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
  await open();
  await pair(second.code);
  await page
    .getByLabel('Use relevant saved ARC memory', { exact: true })
    .check();
  await prepare();
  assert(inputs.at(-1).memory.includes(goal.text));
  assert.equal(
    (await read(c)).state.arc.memory.records.find((r) => r.id === goal.id).text,
    goal.text,
  );
  report.companionRestart = {
    oldPid,
    newPid: second.pid,
    goalRemembered: true,
  };
  await page
    .getByLabel('ARC proposed priority', { exact: true })
    .selectOption('medium');
  await page
    .getByRole('button', { name: 'Review priority change', exact: true })
    .click();
  await page.getByRole('region', { name: 'ARC action review' }).waitFor();
  saved = waitSave();
  await page
    .getByRole('button', { name: 'Confirm ARC change', exact: true })
    .click();
  assert.equal((await saved).status(), 200);
  await page
    .getByRole('button', { name: 'Undo ARC change', exact: true })
    .waitFor();
  assert.equal((await read(c)).state.tasks[0].priority, 'medium');
  saved = waitSave();
  await page
    .getByRole('button', { name: 'Undo ARC change', exact: true })
    .click();
  assert.equal((await saved).status(), 200);
  assert.equal((await read(c)).state.tasks[0].priority, 'high');
  await page
    .getByRole('button', { name: 'Review focus reservation', exact: true })
    .click();
  await page.getByRole('region', { name: 'ARC action review' }).waitFor();
  const beforeReserve = await read(c);
  saved = waitSave();
  await page
    .getByRole('button', { name: 'Confirm ARC change', exact: true })
    .click();
  assert.equal((await saved).status(), 200);
  await page
    .getByRole('button', { name: 'Undo ARC change', exact: true })
    .waitFor();
  const reserved = await read(c),
    receipt = reserved.state.arc.actions.at(-1);
  assert.equal(receipt.kind, 'reserve');
  assert(
    reserved.state.days[fixture.today].some(
      (b) => b.id === receipt.reservation.id,
    ),
  );
  assert.equal(reserved.state.sessions.length, 0);
  assert.deepEqual(reserved.state.arc.memory, beforeReserve.state.arc.memory);
  saved = waitSave();
  await page
    .getByRole('button', { name: 'Undo ARC change', exact: true })
    .click();
  assert.equal((await saved).status(), 200);
  assert(
    !(await read(c)).state.days[fixture.today].some(
      (b) => b.id === receipt.reservation.id,
    ),
  );
  await page.getByText('Saved ARC memory · 4 records', { exact: true }).click();
  const item = page
    .locator('.arc-memory-list li')
    .filter({ hasText: goal.text });
  await item.getByRole('button', { name: 'Edit memory', exact: true }).click();
  await page
    .getByLabel('ARC memory text', { exact: true })
    .fill('Prepare Java and DBMS with a weekly review');
  saved = waitSave();
  await page
    .getByRole('button', { name: 'Save memory changes', exact: true })
    .click();
  assert.equal((await saved).status(), 200);
  stored = await read(c);
  assert.equal(
    stored.state.arc.memory.records.find((r) => r.id === goal.id).source
      .importedAt,
    goal.source.importedAt,
  );
  const download = page.waitForEvent('download');
  const device = await browser.newContext({ ignoreHTTPSErrors: true });
  assert.equal(
    (
      await device.request.post(origin + '/api/auth/sign-in/email', {
        headers: { Origin: origin, 'cf-connecting-ip': '192.0.2.237' },
        data: { email, password },
      })
    ).status(),
    200,
  );
  assert.equal(
    (await read(device)).state.arc.memory.records.find((r) => r.id === goal.id)
      .text,
    'Prepare Java and DBMS with a weekly review',
  );
  await device.close();
  await page
    .getByRole('button', { name: 'Export my memory', exact: true })
    .click();
  const file = await download;
  await file.saveAs(dir + '/synthetic-memory-export.json');
  assert.equal(
    JSON.parse(fs.readFileSync(dir + '/synthetic-memory-export.json', 'utf8'))
      .memory.records.length,
    4,
  );
  const item2 = page
    .locator('.arc-memory-list li')
    .filter({ hasText: 'Prepare Java and DBMS with a weekly review' });
  saved = waitSave();
  await item2
    .getByRole('button', { name: 'Delete memory', exact: true })
    .click();
  assert.equal((await saved).status(), 200);
  assert(
    !(await read(c)).state.arc.memory.records.some((r) => r.id === goal.id),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await page.locator('.coach-dialog').evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.screenshot({ path: dir + '/memory-mobile.png' });
  const other = await browser.newContext({ ignoreHTTPSErrors: true });
  assert.equal(
    (
      await other.request.post(origin + '/api/auth/sign-in/email', {
        headers: { Origin: origin, 'cf-connecting-ip': '192.0.2.239' },
        data: { email, password },
      })
    ).status(),
    200,
  );
  const persisted = await read(other);
  assert.equal(persisted.state.arc.memory.records.length, 3);
  assert.equal(persisted.state.arc.actions.length, 2);
  await other.close();
  const stranger = await browser.newContext({ ignoreHTTPSErrors: true });
  assert.equal(
    (
      await stranger.request.get(
        origin + '/api/arc/context?nonce=' + 'a'.repeat(43) + '&memory=1',
      )
    ).status(),
    401,
  );
  await stranger.close();
  const isolated = await browser.newContext({ ignoreHTTPSErrors: true });
  assert.equal(
    (
      await isolated.request.post(origin + '/api/auth/sign-up/email', {
        headers: { Origin: origin, 'cf-connecting-ip': '192.0.2.236' },
        data: { email: isolatedEmail, password, name: 'ARC Phase Two QA' },
      })
    ).status(),
    200,
  );
  assert.equal((await read(isolated)).state.arc, undefined);
  const otherProof = await (
    await isolated.request.get(
      origin + '/api/arc/context?nonce=' + 'b'.repeat(43) + '&memory=1',
    )
  ).json();
  const otherSnapshot = JSON.parse(
    Buffer.from(otherProof.proof.split('.')[0], 'base64url').toString(),
  );
  assert.equal(otherSnapshot.memory.records.length, 0);
  assert(!JSON.stringify(otherSnapshot).includes(goal.text));
  await isolated.close();
  const emptyPlanner = await read(c);
  emptyPlanner.state.tasks = [];
  assert.equal(
    (
      await c.request.put(origin + '/api/planner', {
        headers: { Origin: origin },
        data: emptyPlanner,
      })
    ).status(),
    200,
  );
  const nextPair = new Promise((resolve) => child.once('message', resolve));
  child.send('pair');
  const newPair = await nextPair;
  assert.equal(newPair.type, 'pair');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
  await open();
  await pair(newPair.code);
  await prepare();
  assert.match(
    await page.locator('.arc-brief-result').innerText(),
    /No unfinished tasks are recorded/,
  );
  for (const name of [
    'Start Focus now',
    'Review focus reservation',
    'Review priority change',
  ])
    assert.equal(
      await page.getByRole('button', { name, exact: true }).isEnabled(),
      false,
    );
  assert.equal((await read(c)).state.tasks.length, 0);
  report.emptyTasks =
    'truthful briefing and disabled task actions; no invented tasks';
  assert.equal(errors.length, 0, JSON.stringify(errors));
  report.checks = [
    'real Qwen reads explicitly included relevant saved goal; private/inferred/unrelated records excluded',
    'goal survives full Node companion termination/restart and fresh browser load',
    'reviewed priority change, focus reservation, persistence and safe Undo',
    'memory edit/delete/source timestamps/export and separate-session persistence',
    'anonymous memory read denied; no browser console errors; narrow layout',
    'empty-task briefing remains useful without invented tasks or enabled task writes',
  ];
  report.modelInputs = inputs;
  report.accountIsolation =
    'second authenticated account receives empty memory; anonymous access denied';
  fs.writeFileSync(dir + '/browser.json', JSON.stringify(report, null, 2));
  console.log(
    'PASS: Phase 2 real-Qwen memory, full companion restart, actual local API actions/Undo, CRUD/export, session persistence and mobile layout.',
  );
} catch (e) {
  await page
    ?.screenshot({ path: dir + '/failure.png', fullPage: true })
    .catch(() => {});
  throw e;
} finally {
  await browser?.close();
  await stop();
  const cleanup = spawnSync(
    process.execPath,
    [
      '--require',
      '../esbuild-local-fs.cjs',
      'node_modules/wrangler/bin/wrangler.js',
      'd1',
      'execute',
      'DB',
      '--local',
      '--config',
      'wrangler.jsonc',
      '--command',
      `DELETE FROM planners WHERE user_id IN (SELECT 'grove:' || id FROM grove_user WHERE email IN ('${email}','${isolatedEmail}') AND name='ARC Phase Two QA'); DELETE FROM grove_user WHERE email IN ('${email}','${isolatedEmail}') AND name='ARC Phase Two QA'`,
    ],
    { encoding: 'utf8', env: { ...process.env, WRANGLER_WRITE_LOGS: 'false' } },
  );
  assert.equal(cleanup.status, 0, 'Local QA cleanup failed');
}
