// Local candidate only. Never register real startup or seed a production account.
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
const email = `startup-${randomBytes(8).toString('hex')}@grove.test`,
  password = randomBytes(24).toString('base64url');
const browser = isolateCompanion(
  await chromium.launch({ channel: 'chrome', headless: true }),
  TEST_PORT,
);
const skipCache = process.env.GROVE_SKIP_SW_CACHE === '1';
const dir = 'work/startup-review';
fs.mkdirSync(dir, { recursive: true });
let modelMode = 'offline',
  statusCalls = 0,
  inference = 0,
  writes = 0;
const makeCompanion = () =>
  createCompanion({
    port: TEST_PORT,
    development: true,
    log: () => {},
    fetchImpl: async (url, options) => {
      if (url.endsWith('/v1/chat/completions')) inference++;
      statusCalls++;
      if (modelMode === 'offline')
        throw new Error('Injected slow LM Studio startup');
      return fetch(url, options);
    },
  });
let companion = makeCompanion();
await companion.listen();
const report = { checks: [], voiceSimulation: [], nativeVoice: null };
let page;
try {
  const seed = await browser.newContext({ ignoreHTTPSErrors: true });
  const signup = await seed.request.post(origin + '/api/auth/sign-up/email', {
    headers: { Origin: origin },
    data: { email, password, name: 'Startup QA' },
  });
  assert.equal(signup.status(), 200);
  const user = (await signup.json()).user;
  const stored = await (await seed.request.get(origin + '/api/planner')).json();
  stored.state.tasks = [
    {
      id: 'startup-project',
      title: 'Submit internship project',
      subject: 'Projects',
      due: '2026-11-02',
      priority: 'high',
      done: false,
    },
    {
      id: 'startup-dsa',
      title: 'Practice graphs',
      subject: 'DSA',
      due: '2026-11-05',
      priority: 'medium',
      done: false,
    },
  ];
  stored.state.days['2026-11-02'] = [
    { id: 'startup-sleep', title: 'Sleep', s: 0, e: 7, color: 0 },
    {
      id: 'startup-project-time',
      title: 'Project work',
      s: 9,
      e: 10,
      color: 2,
      taskId: 'startup-project',
    },
  ];
  stored.state.dailyPilot = {
    examMode: false,
    history: [],
    checkins: [],
    preferences: {
      availability: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        start: 1080,
        end: 1200,
      })),
      sessionMinutes: 25,
      breakMinutes: 5,
      dailyLimitMinutes: 120,
      examPriority: 'off',
      postExamDate: '',
      goals: [
        {
          id: 'qa-dsa',
          title: 'DSA practice',
          subject: 'DSA',
          category: 'dsa',
          weeklySessions: 3,
        },
        {
          id: 'qa-project',
          title: 'Internship project',
          subject: 'Projects',
          category: 'projects',
          weeklySessions: 3,
        },
      ],
    },
  };
  assert.equal(
    (
      await seed.request.put(origin + '/api/planner', {
        headers: { Origin: origin },
        data: { state: stored.state, revision: stored.revision },
      })
    ).status(),
    200,
  );
  await seed.close();
  const desktop = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 1440, height: 1000 },
  });
  const events = [];
  await desktop.exposeBinding('recordVoice', (_, event) => events.push(event));
  await desktop.addInitScript(
    ({ scope }) => {
      const key = `grove.voice.v1.${scope}`;
      if (!localStorage.getItem(key))
        localStorage.setItem(
          key,
          JSON.stringify({ enabled: true, automatic: true }),
        );
      const nativeSpeech = window.speechSynthesis;
      window.__voiceMode = 'success';
      Object.defineProperty(window, 'speechSynthesis', {
        value: {
          cancel() {},
          getVoices: () => nativeSpeech.getVoices(),
          addEventListener: nativeSpeech.addEventListener.bind(nativeSpeech),
          removeEventListener: nativeSpeech.removeEventListener.bind(nativeSpeech),
          speak(u) {
            window.recordVoice('attempt');
            if (window.__voiceMode === 'blocked') {
              queueMicrotask(() => u.onerror?.({ error: 'not-allowed' }));
              return;
            }
            if (window.__voiceMode === 'silent') return;
            queueMicrotask(() => {
              u.onstart?.();
              if (window.__voiceMode !== 'long')
                setTimeout(() => u.onend?.(), 20);
            });
          },
        },
      });
    },
    { scope: user.id },
  );
  page = await desktop.newPage();
  page.setDefaultTimeout(20000);
  await page.clock.setFixedTime(new Date('2026-11-02T03:30:00Z'));
  page.on('request', (r) => {
    if (r.url().endsWith('/api/planner') && r.method() === 'PUT') writes++;
  });
  const pair = companion.startupPairing();
  const handoff = `#grove-startup=${'a'.repeat(32)}&expires=${Date.parse('2026-11-02T03:35:00Z')}&pair=${pair.code}`;
  await page.goto(origin + '/?pilot=1' + handoff);
  await page.waitForURL('**/welcome');
  assert.equal(new URL(page.url()).hash, '');
  assert.equal(
    (
      await page.evaluate(() =>
        JSON.parse(sessionStorage.getItem('grove.startup.v1')),
      )
    ).code,
    pair.code,
  );
  await page.getByRole('textbox', { name: 'Email address' }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Step into your space' }).click();
  await page.waitForURL('**/?pilot=1');
  await page
    .getByText(
      'ARC is waiting for LM Studio or Qwen. Your normal priorities are ready.',
      { exact: true },
    )
    .waitFor();
  modelMode = 'real';
  await page
    .getByText('ARC was ready at its last check.', { exact: true })
    .waitFor({ timeout: 25000 });
  assert(statusCalls >= 2);
  assert.equal(inference, 0);
  assert.equal(writes, 0);
  assert.equal(
    (
      await page.evaluate(() =>
        JSON.parse(sessionStorage.getItem('grove.startup.v1')),
      )
    ).code,
    undefined,
  );
  assert.equal(await page.locator('canvas.schedule-clock').count(), 1);
  await page.getByRole('button', { name: 'Replay', exact: true }).waitFor();
  assert.equal(events.length, 1);
  report.checks.push(
    'Signed-out startup hash scrubbed before login; handoff survives sign-in; one-time pairing recovers slow LM Studio; real Qwen status; no inference or task writes at startup.',
  );
  await page.screenshot({
    path: dir + '/desktop-home.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.screenshot({
    path: dir + '/desktop-home-viewport.png',
    animations: 'disabled',
  });
  companion.server.closeAllConnections();
  await new Promise((resolve) => companion.server.close(resolve));
  await page.getByRole('button', { name: 'ARC', exact: true }).click();
  // Since ARC Phase 1 the dialog opens on Briefing; Advice is one tab over.
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Advice & connection', exact: true })
    .first()
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Ask ARC', exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByText(/Cannot reach your laptop companion/)
    .waitFor();
  assert.equal(writes, 0);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Close', exact: true })
    .click();
  companion = makeCompanion();
  await companion.listen();
  const fresh = companion.startupPairing();
  await page.goto(
    origin +
      '/welcome#grove-startup=' +
      'c'.repeat(32) +
      '&expires=' +
      Date.parse('2026-11-02T03:35:00Z') +
      '&pair=' +
      fresh.code,
  );
  await page
    .getByText('ARC was ready at its last check.', { exact: true })
    .waitFor();
  assert.equal(inference, 0);
  assert.equal(writes, 0);
  assert.equal(events.length, 1);
  report.checks.push(
    'Companion crash shows a safe connection error; no writes; a fresh launcher handoff reconnects without repeating the daily voice.',
  );
  await page
    .getByRole('button', { name: 'Today’s schedule', exact: true })
    .click();
  assert((await page.locator('#home-schedule').getAttribute('open')) !== null);
  await page
    .getByRole('button', { name: 'Alternative plan', exact: true })
    .click();
  await page
    .getByRole('heading', { name: 'Review your recommendations', exact: true })
    .waitFor();
  assert.equal(writes, 0);
  await page.reload();
  await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
  await page.waitForTimeout(400);
  assert.equal(events.length, 1);
  await page.evaluate(() => (window.__voiceMode = 'blocked'));
  await page.getByRole('button', { name: 'Listen', exact: true }).click();
  await page
    .getByText(
      'Your browser blocked automatic speech. Select Replay, or opt into Windows voice in Settings.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await page.getByText('Briefing finished', { exact: true }).count(),
    0,
  );
  await page.evaluate(() => (window.__voiceMode = 'long'));
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  await page
    .getByRole('button', { name: 'Stop briefing', exact: true })
    .click();
  await page.getByRole('button', { name: 'Mute', exact: true }).click();
  assert.equal(
    await page.getByRole('button', { name: 'Mute', exact: true }).count(),
    0,
  );
  await page.reload();
  await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
  assert.equal(events.length, 3);
  await page.evaluate(
    (scope) => localStorage.removeItem(`grove.voice.completed.v2.${scope}`),
    user.id,
  );
  await page.reload();
  await page.getByRole('button', { name: 'Listen', exact: true }).click();
  await page.getByRole('button', { name: 'Replay', exact: true }).waitFor();
  assert.equal(
    events.length,
    4,
    'Re-enabling voice manually must not also trigger an automatic replay',
  );
  await page.reload();
  await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
  assert.equal(events.length, 4);
  report.voiceSimulation = [
    'one automatic attempt',
    'refresh deduplication',
    'blocked playback is reported without false success',
    'Replay',
    'Stop',
    'Mute persists',
    'manual re-enable suppresses duplicate automatic playback',
  ];
  if (process.env.GROVE_SKIP_NATIVE_VOICE !== '1') {
    const native = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1280, height: 900 },
    });
    await native.request.post(origin + '/api/auth/sign-in/email', {
      headers: { Origin: origin },
      data: { email, password },
    });
    const voicePage = await native.newPage();
    await voicePage.goto(origin);
    await voicePage
      .getByRole('button', { name: 'Listen', exact: true })
      .click();
    await voicePage.waitForTimeout(1000);
    const nativeStarted =
      (await voicePage
        .getByText('Speaking briefing', { exact: true })
        .count()) > 0;
    console.log(
      'Native voice probe: waiting for completion or a truthful playback error.',
    );
    await voicePage
      .waitForFunction(
        () =>
          document.querySelector('.startup-voice .sr-only')?.textContent ===
            'Briefing finished' ||
          !!document.querySelector('.startup-voice-error'),
        null,
        { timeout: 90000 },
      )
      .catch(() => {});
    report.nativeVoice = {
      started:
        nativeStarted ||
        (await voicePage
          .getByText('Speaking briefing', { exact: true })
          .count()) > 0,
      finished:
        (await voicePage
          .getByText('Briefing finished', { exact: true })
          .count()) > 0,
      error: (await voicePage.locator('.startup-voice-error').count())
        ? await voicePage.locator('.startup-voice-error').textContent()
        : null,
      audibleOutputNotMeasured: true,
    };
    fs.writeFileSync(
      dir + '/voice-results.json',
      JSON.stringify(report.nativeVoice, null, 2),
    );
    await native.close();
  } else {
    report.nativeVoice = {
      skippedForThisRun: true,
      priorEvidence: 'work/startup-review/native-https-voice.json',
    };
  }
  if (!skipCache) {
    await page.evaluate(async () => {
      await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) =>
          setTimeout(
            () =>
              reject(
                new Error(
                  'Service worker unavailable: use trusted localhost HTTP for self-signed TLS QA.',
                ),
              ),
            5000,
          ),
        ),
      ]);
      const cache = await caches.open('grove-reconnect-v1');
      const keys = await cache.keys();
      if (
        keys.length !== 1 ||
        new URL(keys[0].url).pathname !== '/offline.html'
      )
        throw new Error('Unexpected cache contents');
    });
  }
  await page.reload();
  await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
  await page
    .getByRole('textbox', { name: 'Quick task for today', exact: true })
    .waitFor();
  await desktop.setOffline(true);
  await page
    .getByRole('textbox', { name: 'Quick task for today' })
    .fill('Must not save offline');
  await page
    .getByRole('button', { name: 'Add quick task', exact: true })
    .click();
  await page
    .getByText(
      'Could not reach Grove. This change was not saved. Reconnect and try again.',
      { exact: true },
    )
    .first()
    .waitFor();
  if (!skipCache) {
    await page.goto(origin + '/?pilot=1');
    await page
      .getByRole('heading', {
        name: 'We’ll pick up when you’re connected.',
        exact: true,
      })
      .waitFor();
    await page.screenshot({ path: dir + '/offline.png' });
    await desktop.setOffline(false);
    await page.getByRole('link', { name: 'Try Grove again' }).click();
    await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
  } else {
    await page.screenshot({ path: dir + '/offline-open-planner.png' });
    await desktop.setOffline(false);
    await page.reload();
    await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
  }
  const after = await (
    await desktop.request.get(origin + '/api/planner')
  ).json();
  assert.deepEqual(after.state.tasks, stored.state.tasks);
  report.checks.push(
    skipCache
      ? 'Schedule and alternative plan are reviewable; offline saves roll back; online return retains tasks. Cold-navigation cache tested separately on localhost HTTP.'
      : 'Schedule and alternative plan are reviewable; offline saves roll back; public-only cached reconnect page; online return retains saved tasks.',
  );
  const phone = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
  });
  await phone.request.post(origin + '/api/auth/sign-in/email', {
    headers: { Origin: origin },
    data: { email, password },
  });
  const mobile = await phone.newPage();
  let loopback = 0;
  mobile.on('request', (r) => {
    if (r.url().startsWith('http://127.0.0.1:43177')) loopback++;
  });
  const mobilePair = companion.startupPairing();
  await mobile.goto(
    origin +
      '/?pilot=1#grove-startup=' +
      'b'.repeat(32) +
      '&expires=' +
      (Date.now() + 300000) +
      '&pair=' +
      mobilePair.code,
  );
  await mobile.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
  assert.equal(loopback, 0);
  assert.equal(await mobile.locator('.ux-voice:visible').count(), 0);
  await mobile.screenshot({
    path: dir + '/mobile-home.png',
    fullPage: true,
    animations: 'disabled',
  });
  await mobile.screenshot({
    path: dir + '/mobile-home-viewport.png',
    animations: 'disabled',
  });
  assert(
    await mobile.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  report.checks.push(
    'Mobile retains cloud tasks and Time-first clock; startup link never triggers loopback or voice.',
  );
  await phone.close();
  await desktop.close();
  fs.writeFileSync(dir + '/results.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error(error);
  if (page && !page.isClosed())
    await page
      .screenshot({ path: dir + '/failure.png', fullPage: true })
      .catch(() => {});
  throw error;
} finally {
  await browser.close();
  companion.server.closeAllConnections();
  await new Promise((r) => companion.server.close(r));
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
      `DELETE FROM planners WHERE user_id IN (SELECT 'grove:' || id FROM grove_user WHERE email='${email}' AND name='Startup QA'); DELETE FROM grove_user WHERE email='${email}' AND name='Startup QA'`,
    ],
    { encoding: 'utf8', env: { ...process.env, WRANGLER_WRITE_LOGS: 'false' } },
  );
  assert.equal(cleanup.status, 0, 'Local startup QA cleanup failed');
}
