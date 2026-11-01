import { spawnSync } from 'node:child_process';
import path from 'node:path';
const { chromium } = await import(
  process.env.GROVE_PLAYWRIGHT_MODULE || 'playwright'
);
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
fs.mkdirSync('work', { recursive: true });
const origin = 'http://localhost:3000',
  now = new Date('2026-11-02T03:30:00Z'),
  today = '2026-11-02';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
const email = `v11-${randomBytes(8).toString('hex')}@grove.test`,
  password = randomBytes(24).toString('base64url');
const newEmail = email.replace('v11-', 'v11-new-');
fs.writeFileSync('work/v11-test-account.json', JSON.stringify({ email }));
try {
  const seed = await browser.newContext();
  const response = await seed.request.post(origin + '/api/auth/sign-up/email', {
    headers: { Origin: origin },
    data: { email, password, name: 'V11 review' },
  });
  assert.equal(response.status(), 200);
  const initial = await (
    await seed.request.get(origin + '/api/planner')
  ).json();
  initial.state.tasks = [
    {
      id: 'urgent',
      title: 'Java assignment',
      subject: 'Java',
      due: today,
      priority: 'high',
      done: false,
    },
    {
      id: 'old',
      title: 'COA revision',
      subject: 'COA',
      due: '2026-11-01',
      priority: 'medium',
      done: false,
    },
  ];
  initial.state.academy.subjects = [
    {
      id: 'java',
      name: 'Java',
      code: 'CS',
      semester: 'III',
      credits: 4,
      color: 2,
      topics: [],
    },
  ];
  initial.state.academy.events = [
    {
      id: 'class',
      title: 'Java class',
      kind: 'class',
      date: today,
      endDate: today,
      subjectId: 'java',
      time: '09:30',
      duration: 60,
      location: '',
      notes: '',
    },
  ];
  initial.state.days[today] = [
    { id: 'existing', title: 'Lunch', s: 11, e: 12, color: 1 },
  ];
  assert.equal(
    (
      await seed.request.put(origin + '/api/planner', {
        headers: { Origin: origin },
        data: { state: initial.state, revision: initial.revision },
      })
    ).status(),
    200,
  );
  await seed.close();
  const desktop = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const page = await desktop.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(now);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        cancel() {},
        speak(u) {
          window.__spoken = u.text;
          queueMicrotask(() => u.onend?.());
        },
      },
    });
  });
  await page.goto(origin + '/welcome', { timeout: 90000 });
  await page.getByRole('textbox', { name: 'Email address' }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Step into your space' }).click();
  await page.waitForURL('**/?pilot=1');
  await page.getByRole('heading', { name: 'Your next best steps' }).waitFor();
  assert(
    await page.getByRole('heading', { name: 'Good morning, V11.' }).isVisible(),
  );
  await page
    .getByRole('button', {
      name: 'Use college, DSA, Python/AI and career starting goals',
    })
    .click();
  await page.getByLabel('Monday start', { exact: true }).fill('09:00');
  await page.getByLabel('Monday end', { exact: true }).fill('13:00');
  await page.getByLabel('Monday end', { exact: true }).press('Tab');
  await page.getByLabel('Post-exam learning begins').fill('2026-11-15');
  await page
    .getByRole('button', { name: 'Save planning setup', exact: true })
    .click();
  await page.getByText('Saved', { exact: true }).waitFor();
  let persisted = await (
    await desktop.request.get(origin + '/api/planner')
  ).json();
  assert.equal(persisted.state.dailyPilot.preferences.goals.length, 8);
  assert.equal(
    persisted.state.academy.subjects.find((s) => s.id === 'java').credits,
    4,
  );
  const revision = persisted.revision;
  await page.getByRole('button', { name: 'Plan my day', exact: true }).click();
  await page
    .getByRole('heading', { name: 'Review your recommendations' })
    .waitFor();
  assert.equal(
    (await (await desktop.request.get(origin + '/api/planner')).json())
      .revision,
    revision,
  );
  const choices = page.locator('.pilot-proposed-block input');
  for (const check of await choices.all()) await check.uncheck();
  await choices.first().check();
  await page
    .getByRole('button', { name: 'Save selected sessions (1)', exact: true })
    .click();
  await page.getByText('Saved', { exact: true }).waitFor();
  persisted = await (await desktop.request.get(origin + '/api/planner')).json();
  assert.equal(persisted.state.days[today].length, 2);
  assert(persisted.state.days[today].some((b) => b.id === 'existing'));
  assert(persisted.state.tasks.every((t) => !t.done));
  assert.equal(
    persisted.state.tasks.find((t) => t.id === 'old').due,
    '2026-11-01',
  );
  await page
    .getByRole('button', { name: 'Plan next 7 days', exact: true })
    .click();
  await page
    .getByRole('heading', { name: 'Review your recommendations' })
    .waitFor();
  assert(
    !(await page
      .getByRole('checkbox', {
        name: `Select Java assignment on ${today}`,
        exact: true,
      })
      .count()),
  );
  await page.screenshot({ path: 'work/v11-desktop.png', fullPage: true });
  await page
    .getByRole('button', { name: 'Listen to briefing', exact: true })
    .click();
  const spoken = await page.evaluate(() => window.__spoken);
  assert(spoken.includes('available for focus today'));
  assert(spoken.includes('First recommended action:'));
  assert(!spoken.includes('brief.dueToday'));
  await page.clock.setFixedTime(new Date('2026-11-02T13:30:00Z'));
  await page.getByRole('heading', { name: 'Good evening, V11.' }).waitFor();
  const manifestResponse = await desktop.request.get(
    origin + '/manifest.webmanifest',
  );
  const manifest = await manifestResponse.json();
  assert.equal(manifest.start_url, '/?pilot=1');
  assert.equal(manifest.display, 'standalone');
  for (const size of [192, 512]) {
    const icon = await desktop.request.get(origin + `/icon-${size}.png`);
    assert.equal(icon.status(), 200);
    const bytes = await icon.body();
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
  const cdp = await desktop.newCDPSession(page);
  await cdp.send('Page.enable');
  const inspected = await cdp.send('Page.getAppManifest');
  assert.equal(inspected.errors.length, 0);
  const mobile = await browser.newContext({
    storageState: await desktop.storageState(),
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  });
  const phone = await mobile.newPage();
  await phone.clock.setFixedTime(now);
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto(origin + '/?pilot=1');
  await phone.getByRole('heading', { name: 'Your next best steps' }).waitFor();
  assert.equal(await phone.locator('.pilot-voice:visible').count(), 0);
  await phone
    .getByRole('button', { name: 'Planning setup', exact: true })
    .click();
  assert.equal(
    await phone.getByLabel('Monday start', { exact: true }).inputValue(),
    '09:00',
  );
  assert.equal(
    await phone.getByLabel('Post-exam learning begins').inputValue(),
    '2026-11-15',
  );
  assert(
    await phone.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await phone
    .getByRole('button', { name: 'Planning setup', exact: true })
    .click();
  await phone
    .getByRole('button', { name: 'Plan next 7 days', exact: true })
    .click();
  await phone
    .getByRole('heading', { name: 'Review your recommendations' })
    .waitFor();
  assert(
    await phone.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await phone.screenshot({ path: 'work/v11-mobile.png', fullPage: true });
  assert.deepEqual(errors, []);
  await mobile.close();
  await desktop.close();
  const fresh = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  assert.equal(
    (
      await fresh.request.post(origin + '/api/auth/sign-up/email', {
        headers: { Origin: origin },
        data: { email: newEmail, password, name: 'V11 review' },
      })
    ).status(),
    200,
  );
  const first = await fresh.newPage();
  await first.clock.setFixedTime(now);
  first.on('pageerror', (e) => errors.push(e.message));
  await first.goto(origin + '/?pilot=1');
  await first.getByRole('heading', { name: 'Your next best steps' }).waitFor();
  await first
    .getByRole('button', { name: 'Open today’s clock', exact: true })
    .click();
  assert(
    (
      await first.locator('canvas.schedule-clock').getAttribute('aria-label')
    ).includes('Unsaved example'),
  );
  await first.getByRole('button', { name: 'DailyPilot', exact: true }).click();
  await first
    .getByRole('button', {
      name: 'Use college, DSA, Python/AI and career starting goals',
    })
    .click();
  await first
    .getByRole('button', { name: 'Save planning setup', exact: true })
    .click();
  await first.getByText('Saved', { exact: true }).waitFor();
  await first.getByRole('button', { name: 'Plan my day', exact: true }).click();
  const freshChoices = first.locator('.pilot-proposed-block input');
  for (const choice of await freshChoices.all()) await choice.uncheck();
  await freshChoices.first().check();
  const firstTitle = await first
    .locator('.pilot-proposed-block strong')
    .first()
    .innerText();
  await first
    .getByRole('button', { name: 'Save selected sessions (1)', exact: true })
    .click();
  await first.getByText('Saved', { exact: true }).waitFor();
  await first
    .getByRole('button', { name: 'Open today’s clock', exact: true })
    .click();
  assert(
    !(
      await first.locator('canvas.schedule-clock').getAttribute('aria-label')
    ).includes('Unsaved example'),
  );
  await first.locator('.timeline-row').filter({ hasText: firstTitle }).click();
  await first
    .getByRole('button', { name: 'Remove block', exact: true })
    .click();
  await first.getByText('Saved', { exact: true }).waitFor();
  assert(
    !(
      await first.locator('canvas.schedule-clock').getAttribute('aria-label')
    ).includes('Unsaved example'),
    'examples must not return after deleting an accepted plan',
  );
  assert.deepEqual(errors, []);
  await fresh.close();
  console.log(
    'PASS: genuinely new account example day is replaced by an accepted weekly session and never reappears after deleting that block.',
  );
  console.log(
    'PASS: sign-in opens DailyPilot, personalized briefing, setup and college subjects, read-only preview, selected-only save, original task deadlines/completions preserved, no duplicate task blocks, cross-context persisted settings, desktop/mobile layout, optional voice text, manifest and PNG icons, Chromium manifest inspection.',
  );
} finally {
  await browser.close();
  const cleanup = spawnSync(
    process.execPath,
    [
      'node_modules/wrangler/bin/wrangler.js',
      'd1',
      'execute',
      'DB',
      '--local',
      '--config',
      'wrangler.jsonc',
      '--command',
      `DELETE FROM planners WHERE user_id IN (SELECT 'grove:' || id FROM grove_user WHERE email IN ('${email}','${newEmail}') AND name='V11 review'); DELETE FROM grove_user WHERE email IN ('${email}','${newEmail}') AND name='V11 review'`,
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        WRANGLER_WRITE_LOGS: 'false',
        XDG_CONFIG_HOME:
          process.env.XDG_CONFIG_HOME || path.resolve('work/test-cli-profile'),
      },
    },
  );
  if (cleanup.status !== 0) {
    console.error(
      'Local browser-test fixture cleanup failed; see work/v11-test-account.json.',
    );
    process.exitCode = 1;
  } else console.log('Disposable local browser-test account removed.');
}
