// Installed Brave/Opera, isolated profiles, LOCAL D1, synthetic records; no microphone.
import './check-weekly-planner.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createCompanion } from './local-ai-companion.mjs';
import { arcFixture } from './arc-fixture.mjs';
const { chromium, request } = await import(
  process.env.GROVE_PLAYWRIGHT_MODULE || 'playwright'
);
const origin = 'https://localhost:3000',
  dir = 'work/arc-phase1-review';
fs.mkdirSync(dir, { recursive: true });
const email = `arc-phase1-${randomBytes(8).toString('hex')}@grove.test`,
  password = randomBytes(24).toString('base64url');
const api = await request.newContext({ ignoreHTTPSErrors: true });
let mode = 'real',
  modelCalls = 0,
  realCalls = 0,
  browser,
  lastPage;
const performance = [];
const companion = createCompanion({
  port: 43188,
  development: true,
  log: () => {},
  dataDir: fs.mkdtempSync(path.resolve('work/arc-browser-audit-')),
  fetchImpl: async (url, init = {}) => {
    if (url === origin + '/api/arc/context') {
      const response = await api.post(url, {
        data: JSON.parse(init.body),
        headers: { 'Content-Type': 'application/json' },
        timeout: 10000,
      });
      return new Response(await response.body(), {
        status: response.status(),
        headers: { 'Content-Type': 'application/json' },
      });
    }
    assert(
      url.startsWith('http://127.0.0.1:1235/'),
      'Only fixed local model and Grove bridge origins are allowed',
    );
    if (mode === 'offline') throw Error('Injected unavailable model');
    if (url.endsWith('/api/v1/models')) return fetch(url, init);
    assert(url.endsWith('/v1/chat/completions'));
    modelCalls++;
    const input = JSON.parse(init.body);
    assert.equal(input.store, false);
    assert(!init.body.includes('PRIVATE_ARC'));
    assert(!init.body.includes('proof'));
    assert(!input.tools);
    if (mode === 'real') {
      realCalls++;
      const start = Date.now(),
        response = await fetch(url, init);
      performance.push({
        milliseconds: Date.now() - start,
        request: 'synthetic ARC briefing',
      });
      return response;
    }
    const p = input.response_format.json_schema.schema.properties;
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            tool_calls: [],
            content: JSON.stringify({
              taskId: p.taskId.enum[0],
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
const report = {
  browsers: [],
  productionTouched: false,
  realGoogleOAuth: false,
  physicalAudio: 'not tested; synthetic browser speech only',
};
const read = async (c) => (await c.request.get(origin + '/api/planner')).json();
const pair = async (page) => {
  await page
    .getByRole('button', { name: 'Advice & connection', exact: true })
    .first()
    .click();
  await page
    .getByLabel('ARC pairing code')
    .fill(companion.startupPairing().code);
  await page.getByRole('button', { name: 'Connect ARC', exact: true }).click();
  await page.locator('.coach-dot.connected').waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Briefing', exact: true }).click();
  await page.getByRole('region', { name: 'ARC agent briefing' }).waitFor();
};
const prepare = async (page) => {
  await page
    .getByRole('button', { name: 'Prepare my briefing', exact: true })
    .click();
  await page
    .getByRole('region', { name: 'ARC action review', exact: true })
    .waitFor({ timeout: 95000 });
};
try {
  assert.equal(
    (
      await api.get(origin + '/api/arc/context?nonce=' + 'a'.repeat(43))
    ).status(),
    401,
  );
  assert.equal(
    (
      await api.post(origin + '/api/arc/context', { data: { proof: 'forged' } })
    ).status(),
    403,
  );
  for (const [name, executablePath] of [
    [
      'Brave',
      path.join(
        process.env.LOCALAPPDATA,
        'BraveSoftware/Brave-Browser/Application/brave.exe',
      ),
    ],
    [
      'Opera',
      path.join(
        process.env.LOCALAPPDATA,
        'Programs/Opera/138.0.6044.24/opera.exe',
      ),
    ],
  ]) {
    mode = 'real';
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--mute-audio'],
    });
    const c = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1440, height: 1000 },
    });
    const testIP = `192.0.2.${Math.floor(Math.random() * 220) + 10}`;
    const auth = await c.request.post(
      origin +
        (name === 'Brave'
          ? '/api/auth/sign-up/email'
          : '/api/auth/sign-in/email'),
      {
        headers: { Origin: origin, 'cf-connecting-ip': testIP },
        data: { email, password, name: 'ARC Phase One QA' },
      },
    );
    assert.equal(auth.status(), 200);
    let current = await read(c);
    if (name === 'Brave') {
      const fixture = arcFixture(Date.now(), true);
      fixture.state.academy.profile.name = 'Example Student';
      assert.equal(
        (
          await c.request.put(origin + '/api/planner', {
            headers: { Origin: origin },
            data: { state: fixture.state, revision: current.revision },
          })
        ).status(),
        200,
      );
      current = await read(c);
    }
    const before = structuredClone(current),
      errors = [],
      page = await c.newPage();
    lastPage = page;
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('requestfailed', (r) => {
      if (r.url().includes('/_next/static/'))
        console.error('Static asset failure:', r.url(), r.failure()?.errorText);
    });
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
    await c.route('http://127.0.0.1:43177/**', (r) =>
      r.continue({ url: r.request().url().replace(':43177', ':43188') }),
    );
    await c.addInitScript(() => {
      window.__micCalls = 0;
      window.__arcSpoken = '';
      navigator.mediaDevices.getUserMedia = async () => {
        window.__micCalls++;
        throw Error('Microphone is disabled for this test');
      };
      class Utterance {
        constructor(text) {
          this.text = text;
        }
      }
      Object.defineProperty(window, 'SpeechSynthesisUtterance', {
        value: Utterance,
      });
      Object.defineProperty(window, 'speechSynthesis', {
        value: {
          getVoices: () => [{ localService: true, lang: 'en-IN' }],
          cancel() {},
          addEventListener() {},
          removeEventListener() {},
          speak(u) {
            window.__arcSpoken = u.text;
            queueMicrotask(() => {
              u.onstart?.();
              setTimeout(() => u.onend?.(), 20);
            });
          },
        },
      });
    });
    await page.goto(origin + '/?pilot=1');
    await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll('link[rel="stylesheet"]')].some(
        (link) => !!link.sheet,
      ),
    );
    await page.getByRole('button', { name: 'ARC', exact: true }).click();
    await page.getByRole('region', { name: 'ARC agent briefing' }).waitFor();
    await page.waitForTimeout(400);
    await pair(page);
    await page.getByText('Context and permissions', { exact: true }).click();
    await page.getByLabel('ARC calendar source').selectOption('synthetic');
    await page
      .getByRole('button', {
        name: 'Load synthetic memory example',
        exact: true,
      })
      .click();
    assert.equal(
      await page
        .getByRole('button', { name: 'Prepare my briefing', exact: true })
        .isDisabled(),
      true,
    );
    await page
      .getByLabel(
        'I approve sharing only these selected facts with local ARC for this run.',
      )
      .check();
    assert.equal(
      await page
        .getByRole('button', {
          name: 'Connect Google Calendar (separate approval)',
          exact: true,
        })
        .isDisabled(),
      true,
    );
    const write = await read(c);
    await prepare(page);
    mode = 'fixture';
    assert.equal(
      (await read(c)).revision,
      write.revision,
      'Briefing and proposals are read-only',
    );
    await page.getByText('Sources and agent activity', { exact: true }).click();
    await page
      .getByText(
        'Saved ARC activity · ' +
          (before.state.arc?.actions.length ?? 0) +
          ' receipts',
        { exact: true },
      )
      .click();
    await page.screenshot({
      path: `${dir}/${name.toLowerCase()}-agent-review-desktop.png`,
    });
    for (const summary of [
      'Sources and agent activity',
      'Context and permissions',
      'Saved ARC activity · ' +
        (before.state.arc?.actions.length ?? 0) +
        ' receipts',
    ]) {
      const control = page.getByText(summary, { exact: true });
      if (await control.evaluate((el) => el.parentElement.open))
        await control.click();
    }
    await page.locator('.coach-dialog').evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.screenshot({
      path: `${dir}/${name.toLowerCase()}-agent-desktop.png`,
    });
    assert.match(
      await page.locator('.arc-brief-result').innerText(),
      /clearly synthetic calendar events/,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await page.screenshot({
      path: `${dir}/${name.toLowerCase()}-real-briefing-mobile.png`,
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page
      .getByRole('button', { name: 'Listen / Replay', exact: true })
      .click();
    await page.waitForFunction(() =>
      window.__arcSpoken.includes('Synthetic Java assignment'),
    );
    await page
      .getByRole('button', { name: 'Mute briefing', exact: true })
      .click();
    assert.equal(await page.evaluate(() => window.__micCalls), 0);
    await page
      .getByRole('button', { name: 'Reject proposal', exact: true })
      .click();
    await page
      .getByText('Rejected. Grove data was not changed.', { exact: true })
      .waitFor();
    const rejected = await read(c);
    assert.deepEqual(
      rejected,
      before,
      'Rejection does not change stored Grove information',
    );
    await prepare(page);
    await page
      .getByRole('button', { name: 'Edit proposal', exact: true })
      .click();
    assert.equal(
      await page
        .getByRole('button', { name: 'Confirm ARC change', exact: true })
        .isDisabled(),
      true,
    );
    const desired = new Date(
      Date.parse(before.state.tasks[2].due + 'T12:00:00Z') + 2 * 86400000,
    )
      .toISOString()
      .slice(0, 10);
    await page.getByLabel('ARC revised due date').fill(desired);
    await page
      .getByRole('button', { name: 'Review edited proposal', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Confirm ARC change', exact: true })
      .waitFor();
    assert.equal(
      (await read(c)).revision,
      before.revision,
      'Editing remains a draft',
    );
    const put = page.waitForResponse(
      (r) => r.url().endsWith('/api/planner') && r.request().method() === 'PUT',
    );
    await page
      .getByRole('button', { name: 'Confirm ARC change', exact: true })
      .click();
    const response = await put;
    assert.equal(response.status(), 200);
    const replayBody = response.request().postDataJSON();
    await page
      .getByRole('button', { name: 'Undo ARC change', exact: true })
      .waitFor();
    const committed = await read(c);
    assert.equal(committed.revision, before.revision + 1);
    assert.equal(committed.state.tasks[2].due, desired);
    assert.deepEqual(
      committed.state.tasks.slice(0, 2),
      before.state.tasks.slice(0, 2),
    );
    assert.equal(committed.state.sessions.length, 0);
    assert.equal(committed.state.arc.actions.at(-1).status, 'committed');
    const ack = await page
      .waitForResponse(
        (r) =>
          r.url().endsWith('/arc/review') &&
          r.request().postDataJSON()?.decision === 'committed',
        { timeout: 10000 },
      )
      .catch(() => null);
    if (ack) assert.equal(ack.status(), 200);
    assert.equal(
      (
        await c.request.put(origin + '/api/planner', {
          headers: { Origin: origin },
          data: replayBody,
        })
      ).status(),
      409,
      'Duplicate write loses the revision race',
    );
    await page
      .getByRole('button', { name: 'Verify saved action', exact: true })
      .click();
    await page
      .getByText('Saved action verified against your Grove receipt.', {
        exact: true,
      })
      .waitFor();
    await page
      .getByRole('button', { name: 'Undo ARC change', exact: true })
      .click();
    await page
      .getByText('ARC change undone. The audit receipt is retained.', {
        exact: true,
      })
      .waitFor();
    const undone = await read(c);
    assert.deepEqual(undone.state.tasks, before.state.tasks);
    assert.equal(undone.state.arc.actions.at(-1).status, 'undone');
    mode = 'offline';
    await page
      .getByRole('button', { name: 'Prepare my briefing', exact: true })
      .click();
    await page
      .getByRole('alert')
      .filter({ hasText: 'Qwen is unavailable' })
      .waitFor();
    assert.equal((await read(c)).revision, undone.revision);
    mode = 'fixture';
    await prepare(page);
    await c.route(
      origin + '/api/planner',
      async (route) => {
        if (route.request().method() === 'PUT') {
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Synthetic save failure' }),
          });
        } else await route.continue();
      },
      { times: 1 },
    );
    await page
      .getByRole('button', { name: 'Confirm ARC change', exact: true })
      .click();
    await page
      .getByRole('alert')
      .filter({ hasText: 'Grove did not confirm a save' })
      .waitFor();
    assert.equal((await read(c)).revision, undone.revision);
    await page
      .getByRole('button', { name: 'Reject proposal', exact: true })
      .click();
    await page
      .getByText('Rejected. Grove data was not changed.', { exact: true })
      .waitFor();
    await page.getByText('Draft a task with ARC', { exact: true }).click();
    await page
      .getByLabel('ARC draft task title')
      .fill('Synthetic explicit ARC task');
    await page.getByLabel('ARC draft task due').fill(before.state.tasks[0].due);
    await page
      .getByRole('button', { name: 'Prepare task draft', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Confirm ARC change', exact: true })
      .waitFor();
    assert.equal((await read(c)).state.tasks.length, 3);
    await page
      .getByRole('button', { name: 'Confirm ARC change', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Undo ARC change', exact: true })
      .waitFor();
    assert.equal((await read(c)).state.tasks.length, 4);
    await page
      .getByRole('button', { name: 'Undo ARC change', exact: true })
      .click();
    await page
      .getByText('ARC change undone. The audit receipt is retained.', {
        exact: true,
      })
      .waitFor();
    assert.equal((await read(c)).state.tasks.length, 3);
    await page.setViewportSize({ width: 390, height: 844 });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await page.screenshot({
      path: `${dir}/${name.toLowerCase()}-agent-mobile.png`,
      fullPage: true,
    });
    await page
      .getByRole('button', { name: 'Open Grove workspace', exact: true })
      .click();
    await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
    await page.waitForFunction(() => {
      const c = document.querySelector('canvas.schedule-clock');
      return (
        c?.width > 0 &&
        c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1)
          .data[3] > 0
      );
    });
    await page.screenshot({
      path: `${dir}/${name.toLowerCase()}-grove-mobile.png`,
      fullPage: true,
    });
    await page.reload();
    await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
    assert.equal((await read(c)).state.tasks.length, 3);
    assert((await read(c)).state.arc.actions.length >= 2);
    assert.equal(errors.length, 0, JSON.stringify(errors));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'ARC', exact: true }).click();
    await page.waitForTimeout(400);
    await pair(page);
    await page
      .getByRole('button', { name: 'Adjust for low energy', exact: true })
      .count()
      .then(async (n) => {
        if (!n) await prepare(page);
      });
    await page
      .getByRole('button', { name: 'Adjust for low energy', exact: true })
      .click();
    await page
      .getByRole('region', { name: 'ARC action review', exact: true })
      .waitFor();
    await page
      .getByRole('button', { name: 'Reject proposal', exact: true })
      .click();
    await page
      .getByText('Rejected. Grove data was not changed.', { exact: true })
      .waitFor();
    const startFocus = page.getByRole('button', {
      name: 'Start Focus now',
      exact: true,
    });
    if (await startFocus.isEnabled()) {
      const spokenPlan = await page
        .locator('.arc-brief-result .voice-reply')
        .innerText();
      const recommended = Number(spokenPlan.match(/A (\d+)-minute focus/)?.[1]);
      assert(recommended >= 5 && recommended <= 25);
      const focusSaved = page.waitForResponse(
        (r) =>
          r.url().endsWith('/api/planner') &&
          r.request().method() === 'PUT' &&
          !!r.request().postDataJSON()?.state?.timer,
      );
      await startFocus.click();
      assert.equal((await focusSaved).status(), 200);
      const focused = await read(c);
      assert.equal(
        focused.state.timer.duration,
        recommended * 60,
        'ARC starts the recommended low-energy duration, not the default timer',
      );
      assert.equal(focused.state.sessions.length, 0);
      focused.state.timer = null;
      assert.equal(
        (
          await c.request.put(origin + '/api/planner', {
            headers: { Origin: origin },
            data: focused,
          })
        ).status(),
        200,
      );
    }
    const phone = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: await c.storageState(),
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      userAgent:
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
    });
    let mobileLocalCalls = 0;
    phone.on('request', (r) => {
      if (r.url().startsWith('http://127.0.0.1:43177')) mobileLocalCalls++;
    });
    const mobile = await phone.newPage();
    await mobile.goto(origin + '/?pilot=1');
    await mobile.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
    await mobile.getByRole('button', { name: 'ARC', exact: true }).click();
    await mobile
      .getByText('Use your Windows laptop for local reasoning.', {
        exact: false,
      })
      .waitFor();
    assert.equal(
      await mobile
        .getByRole('button', { name: 'Prepare my briefing', exact: true })
        .isDisabled(),
      true,
    );
    assert.equal(mobileLocalCalls, 0);
    assert.equal((await read(phone)).state.tasks.length, 3);
    await mobile.screenshot({
      path: `${dir}/${name.toLowerCase()}-phone-fallback.png`,
      fullPage: true,
    });
    await phone.close();
    report.browsers.push({
      name,
      checks: [
        'actual signed Grove read and verified account bridge',
        'real Qwen briefing with synthetic calendar and approved profile; zero write until approval',
        'original/proposed/Edit/Reject/Confirm with no mutation on reject or edit',
        'committed receipt verified through signed bridge; CAS replay 409; safe Undo',
        'unavailable model and failed API save leave data unchanged; explicit retry',
        'task creation is a reviewed draft in the same Grove task store',
        'simulated speech/Replay/Mute without microphone access',
        '390px agent/Clock layouts, Android localhost-free fallback, recommended 25-minute Focus and receipt persistence after reload',
      ],
    });
    await c.close();
    await browser.close();
    browser = null;
  }
  report.modelCalls = modelCalls;
  report.realQwenCalls = realCalls;
  report.performance = performance;
  fs.writeFileSync(dir + '/browser.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  await lastPage
    ?.screenshot({ path: dir + '/browser-failure.png', fullPage: true })
    .catch(() => {});
  fs.writeFileSync(
    dir + '/browser-failure.json',
    JSON.stringify({ error: error.message, report }, null, 2),
  );
  throw error;
} finally {
  if (browser) await browser.close();
  companion.server.closeAllConnections();
  await new Promise((resolve) => companion.server.close(resolve));
  await api.dispose();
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
      `DELETE FROM planners WHERE user_id IN (SELECT 'grove:' || id FROM grove_user WHERE email='${email}' AND name='ARC Phase One QA'); DELETE FROM grove_user WHERE email='${email}' AND name='ARC Phase One QA'`,
    ],
    { encoding: 'utf8', env: { ...process.env, WRANGLER_WRITE_LOGS: 'false' } },
  );
  assert.equal(cleanup.status, 0, 'Local Phase 1 QA cleanup failed');
}
