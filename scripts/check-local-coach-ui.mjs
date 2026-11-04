// Local Grove only; real Qwen + synthetic data. Fault modes are explicitly injected.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createCompanion } from './local-ai-companion.mjs';
import { freePort, isolateCompanion } from './test-loopback.mjs';
const TEST_PORT = await freePort();
const { chromium } = await import(
  process.env.GROVE_PLAYWRIGHT_MODULE || 'playwright'
);
const origin = process.env.GROVE_TEST_ORIGIN || 'http://localhost:3000';
assert(['localhost', '127.0.0.1'].includes(new URL(origin).hostname));
const email = `coach-${randomBytes(8).toString('hex')}@grove.test`,
  password = randomBytes(24).toString('base64url');
const credentials = { email, password, name: 'Coach QA' };
const inference = [];
let code = '',
  mode = 'real',
  network = 0;
const companion = createCompanion({
  port: TEST_PORT,
  development: true,
  lmPort: 1235,
  apiKey: process.env.GROVE_LM_API_KEY || '',
  log: (s) => {
    const m = s.match(/code: (\d{8})/);
    if (m) code = m[1];
  },
  fetchImpl: async (url, init) => {
    if (mode === 'offline') throw new Error('Injected unavailable upstream');
    if (url.endsWith('/v1/chat/completions')) {
      inference.push(JSON.parse(init.body));
      if (mode === 'slow')
        return new Promise((_, reject) =>
          init.signal.addEventListener(
            'abort',
            () => reject(init.signal.reason),
            { once: true },
          ),
        );
      if (mode === 'invalid' || mode === 'draft') {
        const content =
          mode === 'invalid'
            ? 'invalid JSON'
            : JSON.stringify({
                summary: 'A small draft to review.',
                actions: [
                  {
                    taskId: null,
                    title: 'Outline a linear regression lesson',
                    reason: 'A practical first step toward the learning goal.',
                    minutes: 25,
                    steps: ['List the core concepts.'],
                  },
                ],
              });
        return new Response(
          'data: ' +
            JSON.stringify({
              choices: [{ delta: { content }, finish_reason: 'stop' }],
            }) +
            '\n\ndata: [DONE]\n\n',
        );
      }
    }
    const response = await fetch(url, init);
    if (url.endsWith('/v1/chat/completions') && mode === 'real')
      void response
        .clone()
        .text()
        .then((text) =>
          fs.writeFileSync('work/local-ai-review/real-stream.txt', text),
        );
    return response;
  },
});
await companion.listen();
const browser = isolateCompanion(
  await chromium.launch({ channel: 'chrome', headless: true }),
  TEST_PORT,
);
fs.mkdirSync('work/local-ai-review', { recursive: true });
const results = { checks: [], realAdvice: null };
const desktop = await browser.newContext({
  ignoreHTTPSErrors: true,
  viewport: { width: 1440, height: 1000 },
});
const read = async () =>
  (await desktop.request.get(origin + '/api/planner')).json();
let page;
try {
  const sign = await desktop.request.post(origin + '/api/auth/sign-up/email', {
    headers: { Origin: origin },
    data: credentials,
  });
  assert.equal(sign.status(), 200);
  const loaded = await read(),
    s = loaded.state;
  s.tasks = [
    {
      id: 'coach-java',
      title: 'Finish the Java assignment',
      subject: 'Java',
      due: '2026-11-03',
      priority: 'high',
      done: false,
    },
    {
      id: 'coach-dsa',
      title: 'Practise two tree problems',
      subject: 'DSA',
      due: '2026-11-06',
      priority: 'medium',
      done: false,
    },
  ];
  s.notes = 'PRIVATE_NOTE_EXCLUDED';
  s.academy.profile.name = 'Alex';
  s.academy.profile.roll = 'PRIVATE_PROFILE_EXCLUDED';
  s.dailyPilot = {
    examMode: true,
    checkins: [
      { date: '2026-11-02', energy: 'low', note: 'PRIVATE_CHECKIN_EXCLUDED' },
    ],
    history: [],
  };
  assert.equal(
    (
      await desktop.request.put(origin + '/api/planner', {
        headers: { Origin: origin },
        data: { state: s, revision: loaded.revision },
      })
    ).status(),
    200,
  );
  page = await desktop.newPage();
  await page.clock.setFixedTime(new Date('2026-11-02T03:30:00Z'));
  let writes = 0;
  page.on('request', (r) => {
    if (r.url().startsWith('http://127.0.0.1:43177')) network++;
    if (r.url().endsWith('/api/planner') && r.method() === 'PUT') writes++;
  });
  await page.goto(origin);
  await page
    .getByRole('button', { name: 'ARC', exact: true })
    .waitFor({ state: 'visible' });
  await page
    .getByRole('button', { name: 'Open ARC', exact: true })
    .click();
  // Since ARC Phase 1 the dialog opens on Briefing; Advice is one tab over.
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Advice & connection', exact: true })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByText('ARC’s local model is not connected', { exact: true })
    .waitFor();
  assert.equal(network, 0);
  results.checks.push(
    'no loopback requests or permission prompts on load/open',
  );
  await dialog.getByLabel('ARC pairing code').fill(code);
  await dialog
    .getByRole('button', { name: 'Connect ARC', exact: true })
    .click();
  await dialog
    .getByRole('button', { name: 'Ask ARC', exact: true })
    .waitFor();
  await dialog
    .getByRole('button', { name: 'Ask ARC', exact: true })
    .click();
  await dialog
    .getByRole('region', { name: 'ARC recommendation' })
    .waitFor({ timeout: 95000 });
  results.realAdvice = await dialog
    .getByRole('region', { name: 'ARC recommendation' })
    .innerText();
  assert.equal(writes, 0);
  assert.deepEqual((await read()).state, s);
  const input = JSON.parse(inference[0].messages[1].content);
  assert.equal(input.context.tasks[0].id, 'coach-java');
  assert(!JSON.stringify(input).includes('PRIVATE_'));
  assert(!JSON.stringify(input).includes(email));
  assert.equal(inference[0].reasoning_effort, 'none');
  assert.equal(inference[0].store, false);
  results.checks.push(
    'real streamed Qwen advice with minimal relevant context; no automatic planner writes',
  );
  await page.screenshot({ path: 'work/local-ai-review/desktop-coach.png' });
  await dialog
    .getByRole('button', { name: 'Use on Home', exact: true })
    .first()
    .click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(writes, 0);
  await page.screenshot({ path: 'work/local-ai-review/desktop-home.png' });
  await page.getByRole('button', { name: 'ARC', exact: true }).click();
  // Since ARC Phase 1 the dialog opens on Briefing; Advice is one tab over.
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Advice & connection', exact: true })
    .first()
    .click();
  await dialog
    .getByRole('button', { name: 'Modify', exact: true })
    .first()
    .click();
  await page.getByRole('heading', { name: 'Edit task', exact: true }).waitFor();
  assert.equal(writes, 0);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Close', exact: true })
    .click();
  await page.getByRole('button', { name: 'ARC', exact: true }).click();
  // Since ARC Phase 1 the dialog opens on Briefing; Advice is one tab over.
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Advice & connection', exact: true })
    .first()
    .click();
  await dialog.getByRole('button', { name: 'Reject', exact: true }).click();
  assert.equal(writes, 0);
  results.checks.push(
    'accept selects Home without saving; Modify opens existing editor; Reject changes no data',
  );
  mode = 'invalid';
  await dialog
    .getByRole('button', { name: 'Ask ARC', exact: true })
    .click();
  await dialog
    .getByRole('alert')
    .filter({ hasText: 'invalid JSON' })
    .waitFor({ timeout: 15000 });
  assert.equal(writes, 0);
  mode = 'slow';
  await dialog
    .getByRole('button', { name: 'Ask ARC', exact: true })
    .click();
  await dialog
    .getByRole('button', { name: 'Cancel request', exact: true })
    .click();
  await dialog
    .getByText('Cancelled. Nothing was changed.', { exact: true })
    .waitFor();
  assert.equal(writes, 0);
  mode = 'offline';
  await dialog
    .getByRole('button', { name: 'Ask ARC', exact: true })
    .click();
  await dialog
    .getByRole('button', { name: 'Check connection', exact: true })
    .waitFor({ timeout: 10000 });
  mode = 'real';
  await dialog
    .getByRole('button', { name: 'Check connection', exact: true })
    .click();
  await dialog
    .getByRole('button', { name: 'Ask ARC', exact: true })
    .waitFor();
  results.checks.push(
    'invalid replies, cancellation and unavailable model preserve planner; reconnect succeeds',
  );
  await dialog
    .getByRole('button', { name: 'Ask ARC', exact: true })
    .click();
  await dialog
    .getByRole('region', { name: 'ARC recommendation' })
    .waitFor({ timeout: 95000 });
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/planner') && r.request().method() === 'PUT',
  );
  await dialog
    .getByRole('button', { name: 'Start Focus', exact: true })
    .first()
    .click();
  assert.equal((await saved).status(), 200);
  const focused = (await read()).state;
  assert.equal(focused.timer.task, 'Finish the Java assignment');
  assert.deepEqual(focused.tasks, s.tasks);
  assert.equal(focused.sessions.length, s.sessions.length);
  results.checks.push(
    'Start Focus uses existing persisted timer without inventing completion or study sessions',
  );
  mode = 'draft';
  await page.getByRole('button', { name: 'ARC', exact: true }).click();
  // Since ARC Phase 1 the dialog opens on Briefing; Advice is one tab over.
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Advice & connection', exact: true })
    .first()
    .click();
  await dialog
    .getByLabel('ARC request', { exact: true })
    .selectOption('breakdown');
  await dialog
    .getByRole('button', { name: 'Ask ARC', exact: true })
    .click();
  await dialog
    .getByRole('button', { name: 'Review draft task', exact: true })
    .waitFor();
  const beforeDraftWrites = writes;
  await dialog
    .getByRole('button', { name: 'Review draft task', exact: true })
    .click();
  await page
    .getByRole('heading', { name: 'One thing to get done', exact: true })
    .waitFor();
  assert.equal(writes, beforeDraftWrites);
  const draftSaved = page.waitForResponse(
    (r) => r.url().endsWith('/api/planner') && r.request().method() === 'PUT',
  );
  await page.getByRole('button', { name: 'Save task', exact: true }).click();
  assert.equal((await draftSaved).status(), 200);
  assert(
    (await read()).state.tasks.some(
      (t) => t.title === 'Outline a linear regression lesson',
    ),
  );
  results.checks.push(
    'fixture draft recommendation opens the existing editor and persists only after explicit Save',
  );
  mode = 'real';
  await page.getByRole('button', { name: 'ARC', exact: true }).click();
  // Since ARC Phase 1 the dialog opens on Briefing; Advice is one tab over.
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Advice & connection', exact: true })
    .first()
    .click();
  await dialog.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await dialog.getByLabel('ARC pairing code').fill(code);
  await dialog
    .getByRole('button', { name: 'Connect ARC', exact: true })
    .click();
  await dialog
    .getByRole('button', { name: 'Ask ARC', exact: true })
    .waitFor();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'ARC', exact: true }).click();
  // Since ARC Phase 1 the dialog opens on Briefing; Advice is one tab over.
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Advice & connection', exact: true })
    .first()
    .click();
  await dialog.getByLabel('ARC pairing code').waitFor();
  assert.equal((await read()).state.timer.id, focused.timer.id);
  assert.equal(
    await page.evaluate(() =>
      [...Object.values(localStorage), ...Object.values(sessionStorage)].some(
        (v) => v.includes('Bearer '),
      ),
    ),
    false,
  );
  results.checks.push(
    'disconnect/re-pair, session-only pairing and persisted Grove data across reload',
  );
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/156.0 Mobile Safari/537.36',
    ignoreHTTPSErrors: true,
  });
  assert.equal(
    (
      await mobile.request.post(origin + '/api/auth/sign-in/email', {
        headers: { Origin: origin },
        data: { email, password },
      })
    ).status(),
    200,
  );
  const phone = await mobile.newPage();
  await phone.clock.setFixedTime(new Date('2026-11-02T03:30:00Z'));
  let mobileLocal = 0;
  phone.on('request', (r) => {
    if (r.url().startsWith('http://127.0.0.1:43177')) mobileLocal++;
  });
  await phone.goto(origin);
  await phone.getByRole('button', { name: 'ARC', exact: true }).click();
  // Since ARC Phase 1 the dialog opens on Briefing; Advice is one tab over.
  await phone
    .getByRole('dialog')
    .getByRole('button', { name: 'Advice & connection', exact: true })
    .first()
    .click();
  await phone
    .getByText('ARC on your laptop, when you need it.', { exact: true })
    .waitFor();
  assert.equal(mobileLocal, 0);
  assert.equal(
    await phone.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await phone.screenshot({ path: 'work/local-ai-review/mobile-fallback.png' });
  await phone
    .getByRole('dialog')
    .getByRole('button', { name: 'Close', exact: true })
    .click();
  await phone.screenshot({ path: 'work/local-ai-review/mobile-home.png' });
  results.checks.push(
    'mobile fallback makes no loopback requests; shared account data and responsive Home remain available',
  );
  await mobile.close();
  fs.writeFileSync(
    'work/local-ai-review/results.json',
    JSON.stringify(results, null, 2),
  );
  console.log(JSON.stringify(results, null, 2));
} catch (e) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: 'work/local-ai-review/failure.png' });
    console.error((await page.locator('body').innerText()).slice(-3000));
  }
  throw e;
} finally {
  await browser.close();
  companion.server.closeAllConnections();
  await new Promise((resolve) => companion.server.close(resolve));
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
      `DELETE FROM planners WHERE user_id IN (SELECT 'grove:' || id FROM grove_user WHERE email='${email}' AND name='Coach QA'); DELETE FROM grove_user WHERE email='${email}' AND name='Coach QA'`,
    ],
    { encoding: 'utf8', env: { ...process.env, WRANGLER_WRITE_LOGS: 'false' } },
  );
  assert.equal(
    cleanup.status,
    0,
    'Could not clean up the local synthetic account.',
  );
}
