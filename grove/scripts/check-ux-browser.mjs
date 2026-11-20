// Local-only end-to-end checks. Synthetic accounts are removed in finally.
const { chromium } = await import(
  process.env.GROVE_PLAYWRIGHT_MODULE || 'playwright'
);
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import './check-weekly-planner.mjs';
const { defaultPreferences } =
  await import('../work/workflow-tests/weekly-planner.mjs');
const origin = process.env.GROVE_TEST_ORIGIN || 'http://localhost:3000';
assert(
  ['localhost', '127.0.0.1'].includes(new URL(origin).hostname),
  'Run UX verification locally; never seed a production account.',
);
const now = new Date('2026-11-02T03:30:00Z'),
  today = '2026-11-02';
const credentials = {
  email: `ux-${randomBytes(8).toString('hex')}@grove.test`,
  password: randomBytes(24).toString('base64url'),
  name: 'Alex Morgan',
};
const freshEmail = credentials.email.replace('ux-', 'ux-new-');
fs.mkdirSync('work/ux-review', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const testHeaders = {
  'cf-connecting-ip': `192.0.2.${1 + (randomBytes(1)[0] % 253)}`,
};
const errors = [];
let activePage = null;
const read = async (context) =>
  (await context.request.get(origin + '/api/planner')).json();
async function saved(page, action) {
  const response = page.waitForResponse(
    (r) => r.url().endsWith('/api/planner') && r.request().method() === 'PUT',
  );
  const [result] = await Promise.all([response, action()]);
  assert.equal(result.status(), 200);
  await page.waitForFunction(
    () =>
      document.querySelector('.save-status')?.textContent?.includes('Saved'),
    null,
    { timeout: 15000 },
  );
}
async function navigate(page, name) {
  const label =
    page.viewportSize().width < 768 ? 'Mobile navigation' : 'Main navigation';
  await page
    .getByRole('navigation', { name: label, exact: true })
    .getByRole('button', { name, exact: true })
    .click();
}
async function noOverflow(page) {
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    `Horizontal overflow on ${await page.locator('h1').innerText()}`,
  );
}
async function capture(page, name, fullPage = true) {
  const dismiss = page.getByRole('button', {
    name: 'Dismiss message',
    exact: true,
  });
  if (await dismiss.isVisible()) await dismiss.click();
  await page
    .locator('[data-slot="dialog-overlay"], [data-slot="alert-dialog-overlay"]')
    .waitFor({ state: 'hidden', timeout: 5000 });
  await page.mouse.move(1, 1);
  await noOverflow(page);
  await page.screenshot({
    path: `work/ux-review/${name}.png`,
    fullPage,
    animations: 'disabled',
  });
}
try {
  const seed = await browser.newContext({
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: testHeaders,
  });
  assert.equal(
    (
      await seed.request.post(origin + '/api/auth/sign-up/email', {
        headers: { Origin: origin },
        data: credentials,
      })
    ).status(),
    200,
  );
  const initial = await read(seed);
  const s = initial.state;
  s.academy.profile.semester = 'III';
  s.tasks = [
    {
      id: 'ux-java',
      title: 'Finish the Java assignment',
      subject: 'Java',
      due: '2026-11-02',
      priority: 'high',
      done: false,
    },
    {
      id: 'ux-coa',
      title: 'Revise pipelining & memory',
      subject: 'COA',
      due: '2026-11-01',
      priority: 'high',
      done: false,
    },
    {
      id: 'ux-dsa',
      title: 'Practice two graph problems',
      subject: 'DSA',
      due: '2026-11-04',
      priority: 'medium',
      done: false,
    },
  ];
  s.academy.subjects = [
    {
      id: 'java',
      name: 'Java',
      code: 'CS301',
      semester: 'III',
      credits: 4,
      color: 2,
      topics: [
        {
          id: 'collections',
          title: 'Collections & generics',
          weight: 3,
          status: 'learning',
        },
      ],
    },
    {
      id: 'coa',
      name: 'COA',
      code: 'CS302',
      semester: 'III',
      credits: 4,
      color: 9,
      topics: [],
    },
  ];
  s.academy.events = [
    {
      id: 'ux-class',
      title: 'Java lecture',
      kind: 'class',
      date: '2026-11-02',
      endDate: '2026-11-02',
      subjectId: 'java',
      time: '09:30',
      duration: 60,
      location: 'Room 204',
      notes: '',
    },
    {
      id: 'ux-exam',
      title: 'COA internal assessment',
      kind: 'exam',
      date: '2026-11-05',
      endDate: '2026-11-05',
      subjectId: 'coa',
      time: '10:00',
      duration: 120,
      location: '',
      notes: '',
    },
  ];
  s.days['2026-11-02'] = [
    { id: 'sleep', title: 'Sleep', s: 0, e: 7, color: 0 },
    { id: 'morning', title: 'Morning routine', s: 7, e: 8, color: 6 },
    { id: 'lecture', title: 'Java lecture', s: 9.5, e: 10.5, color: 2 },
    { id: 'lunch', title: 'Lunch break', s: 12.5, e: 13.5, color: 1 },
    { id: 'walk', title: 'An evening walk', s: 17, e: 18, color: 4 },
    { id: 'revision', title: 'COA revision', s: 19, e: 20.5, color: 9 },
  ];
  s.dailyPilot = {
    examMode: false,
    checkins: [],
    history: [],
    preferences: {
      ...defaultPreferences(),
      dailyLimitMinutes: 300,
      availability: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        start: 540,
        end: 1260,
      })),
      goals: [],
    },
  };
  const response = await seed.request.put(origin + '/api/planner', {
    headers: { Origin: origin },
    data: { state: s, revision: initial.revision },
  });
  assert.equal(response.status(), 200, await response.text());
  await seed.close();
  const desktop = await browser.newContext({
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: testHeaders,
    viewport: { width: 1440, height: 1000 },
  });
  const page = await desktop.newPage();
  activePage = page;
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(now);
  await page.addInitScript(() => {
    const native = window.speechSynthesis;
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        cancel() {},
        getVoices: () => native.getVoices(),
        addEventListener: native.addEventListener.bind(native),
        removeEventListener: native.removeEventListener.bind(native),
        speak(u) {
          window.__spoken = u.text;
          queueMicrotask(() => {
            u.onstart?.();
            u.onend?.();
          });
        },
      },
    });
  });
  await page.goto(origin + '/welcome', { timeout: 90000 });
  await page
    .getByRole('textbox', { name: 'Email address' })
    .fill(credentials.email);
  await page.getByLabel('Password', { exact: true }).fill(credentials.password);
  await page.getByRole('button', { name: 'Step into your space' }).click();
  await page.waitForURL('**/?pilot=1');
  await page
    .getByRole('heading', { name: 'Let your day take shape.' })
    .waitFor();
  await page.locator('canvas.schedule-clock').waitFor();
  await page
    .getByRole('button', { name: 'Add quick task', exact: true })
    .waitFor();
  assert.equal(
    await page
      .getByRole('navigation', { name: 'Main navigation', exact: true })
      .getByRole('button')
      .count(),
    6,
  );
  assert.equal(await page.locator('.ux-priorities > li').count(), 3);
  assert.equal(await page.locator('.ux-mobile-next').isVisible(), false);
  assert.equal(
    await page.locator('.tf-greeting strong').innerText(),
    'Good morning, Alex.',
  );
  assert.equal(
    await page.getByRole('heading', { name: 'Clock', exact: true }).count(),
    1,
  );
  const clockCanvas = page.locator('canvas.schedule-clock');
  await page.waitForFunction(
    () => document.querySelector('canvas.schedule-clock')?.width > 0,
  );
  // Fast production loads can paint once with fallback fonts. Let the original
  // once-per-second canvas draw use loaded fonts before comparing exact pixels.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => setTimeout(resolve, 1100));
  });
  const clockBefore = await clockCanvas.evaluate((c) => c.toDataURL());
  await page.clock.setFixedTime(new Date(now.getTime() + 60000));
  await page.waitForFunction(
    (before) =>
      document.querySelector('canvas.schedule-clock')?.toDataURL() !== before,
    clockBefore,
    { timeout: 5000 },
  );
  await page.clock.setFixedTime(now);
  await page.waitForFunction(
    (before) =>
      document.querySelector('canvas.schedule-clock')?.toDataURL() === before,
    clockBefore,
    { timeout: 5000 },
  );
  console.log(
    'PASS: original clock canvas repaints as IST time advances, returns to the same rendering, and desktop has only one visible primary task surface.',
  );

  const before = await read(desktop);
  await capture(page, 'desktop-home');
  await capture(page, 'desktop-home-viewport', false);
  // The Home briefing stays (computed from tasks, no AI); the old companion features are gone.
  const briefing = page.getByRole('region', { name: 'DailyPilot briefing' });
  await briefing.waitFor();
  assert((await briefing.innerText()).includes('Revise pipelining'));
  for (const gone of ['Listen', 'Talk to Grove', 'Open Local Coach']) {
    assert.equal(await page.getByRole('button', { name: gone }).count(), 0, `${gone} should be removed`);
  }
  assert.equal(await page.locator('.tf-coach-card, .coach-trigger').count(), 0);
  console.log(
    'PASS: actual browser sign-in lands on unified Home; six destinations, preserved clock, priorities and the Home briefing, with no Local Coach, voice or companion controls.',
  );

  // Quick creation, full editor, completion/reopening, postponement, Undo.
  await page
    .getByRole('textbox', { name: 'Quick task for today' })
    .fill('Read DBMS chapter 4');
  await saved(page, () =>
    page.getByRole('button', { name: 'Add quick task', exact: true }).click(),
  );
  let current = await read(desktop);
  assert.equal(
    current.state.tasks.filter((t) => t.title === 'Read DBMS chapter 4').length,
    1,
  );
  assert.equal(
    current.state.tasks.find((t) => t.title === 'Read DBMS chapter 4').due,
    today,
  );
  const homeChoice = page
    .locator('.ux-briefing')
    .getByRole('combobox', { name: 'Choose a different task' });
  const choiceRevision = (await read(desktop)).revision;
  await homeChoice.selectOption('ux-dsa');
  assert.equal(
    await page.locator('.ux-lead-priority .ux-task-title').innerText(),
    'Practice two graph problems',
  );
  assert(
    (
      await page.locator('.ux-lead-priority .ux-priority-body > p').innerText()
    ).includes('Your choice.'),
  );
  assert.equal(
    (await read(desktop)).revision,
    choiceRevision,
    'Choosing a task must not rewrite saved priorities or plans',
  );
  await saved(page, () =>
    page
      .locator('.ux-lead-priority')
      .getByRole('button', { name: 'Complete', exact: true })
      .click(),
  );
  assert((await read(desktop)).state.tasks.find((t) => t.id === 'ux-dsa').done);
  await saved(page, () =>
    page.getByRole('button', { name: 'Undo', exact: true }).click(),
  );
  await saved(page, () =>
    page
      .locator('.ux-lead-priority')
      .getByRole('button', { name: 'Postpone', exact: true })
      .click(),
  );
  assert.equal(
    (await read(desktop)).state.tasks.find((t) => t.id === 'ux-dsa').due,
    '2026-11-05',
  );
  await saved(page, () =>
    page.getByRole('button', { name: 'Undo', exact: true }).click(),
  );
  await homeChoice.selectOption('');
  assert.equal(
    await page.locator('.ux-lead-priority .ux-task-title').innerText(),
    'Revise pipelining & memory',
  );
  console.log(
    'PASS: Home highlights the recommended existing task and reason; choosing any other open task is frontend-only; Complete/Postpone and Undo affect the chosen task correctly.',
  );
  await navigate(page, 'Tasks');
  const row = page
    .locator('.task-row')
    .filter({ hasText: 'Read DBMS chapter 4' });
  await row.locator('.task-main').click();
  await page
    .getByRole('dialog')
    .getByLabel('Task', { exact: true })
    .fill('Read DBMS chapter 4 and make notes');
  await page
    .getByRole('dialog')
    .getByLabel('Subject', { exact: true })
    .fill('DBMS');
  await saved(page, () =>
    page.getByRole('button', { name: 'Save task', exact: true }).click(),
  );
  const title = 'Read DBMS chapter 4 and make notes';
  await saved(page, () =>
    page
      .getByRole('checkbox', { name: `Mark ${title} complete`, exact: true })
      .click(),
  );
  assert((await read(desktop)).state.tasks.find((t) => t.title === title).done);
  await saved(page, () =>
    page.getByRole('button', { name: 'Undo', exact: true }).click(),
  );
  assert.equal(
    (await read(desktop)).state.tasks.find((t) => t.title === title).done,
    false,
  );
  await saved(page, () =>
    page
      .getByRole('button', { name: `Move ${title} to 2026-11-03`, exact: true })
      .click(),
  );
  assert.equal(
    (await read(desktop)).state.tasks.find((t) => t.title === title).due,
    '2026-11-03',
  );
  await saved(page, () =>
    page.getByRole('button', { name: 'Undo', exact: true }).click(),
  );
  current = await read(desktop);
  assert.equal(current.state.tasks.find((t) => t.title === title).due, today);
  assert.equal(
    current.state.dailyPilot.history.filter((h) => h.title === title).length,
    0,
  );
  await page
    .getByRole('textbox', { name: 'Search tasks' })
    .fill('unmatched query');
  assert(
    await page.getByText('No matching tasks.', { exact: true }).isVisible(),
  );
  await page
    .getByRole('button', { name: 'Clear filters', exact: true })
    .click();
  await capture(page, 'desktop-tasks');
  console.log(
    'PASS: quick-add saves once; full task editing, completion, postponement, safe Undo and clear filter/empty states use the existing task store.',
  );

  // Genuine sync conflict: another device updates the same account.
  const other = await browser.newContext({
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: testHeaders,
  });
  assert.equal(
    (
      await other.request.post(origin + '/api/auth/sign-in/email', {
        headers: { Origin: origin },
        data: credentials,
      })
    ).status(),
    200,
  );
  current = await read(other);
  current.state.notes = 'Cross-device revision protection marker';
  assert.equal(
    (
      await other.request.put(origin + '/api/planner', {
        headers: { Origin: origin },
        data: current,
      })
    ).status(),
    200,
  );
  await page.getByRole('button', { name: 'Add task', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByLabel('Task', { exact: true })
    .fill('Conflict must not silently save');
  const conflict = page.waitForResponse(
    (r) => r.url().endsWith('/api/planner') && r.request().method() === 'PUT',
  );
  await page.getByRole('button', { name: 'Save task', exact: true }).click();
  assert.equal((await conflict).status(), 409);
  assert(
    !(await read(desktop)).state.tasks.some(
      (t) => t.title === 'Conflict must not silently save',
    ),
  );
  await page.keyboard.press('Escape');
  await page
    .getByRole('button', { name: 'Reload planner', exact: true })
    .click();
  await page.waitForFunction(
    () =>
      document.querySelector('.save-status')?.textContent?.includes('Saved'),
    null,
    { timeout: 15000 },
  );
  assert.equal(
    (await read(desktop)).state.notes,
    'Cross-device revision protection marker',
  );
  console.log(
    'PASS: concurrent-device revision conflict returns 409, rolls back the attempted change, and reload preserves the other device’s data.',
  );

  // Planner preview is read-only; save only one selection; keep original blocks and deadlines.
  await navigate(page, 'Home');
  const previewRevision = (await read(desktop)).revision;
  await page.getByRole('button', { name: 'Plan my day', exact: true }).click();
  await page
    .getByRole('heading', { name: 'Review your recommendations' })
    .waitFor();
  assert.equal((await read(desktop)).revision, previewRevision);
  const choices = page.locator('.pilot-proposed-block input');
  assert((await choices.count()) > 0);
  for (const checkbox of await choices.all()) await checkbox.uncheck();
  const acceptedTitle = await page
    .locator('.pilot-proposed-block strong')
    .first()
    .innerText();
  await choices.first().check();
  await saved(page, () =>
    page
      .getByRole('button', { name: 'Save selected sessions (1)', exact: true })
      .click(),
  );
  current = await read(desktop);
  assert.equal(
    current.state.days[today].length,
    before.state.days[today].length + 1,
  );
  assert(current.state.days[today].some((b) => b.id === 'sleep'));
  assert.equal(
    current.state.tasks.find((t) => t.id === 'ux-coa').due,
    '2026-11-01',
  );
  assert(current.state.tasks.every((t) => !t.done));
  await page
    .getByRole('button', { name: 'Plan next 7 days', exact: true })
    .click();
  assert(
    !(
      await page.locator('.pilot-proposed-block strong').allTextContents()
    ).includes(acceptedTitle),
  );
  await capture(page, 'desktop-planner');
  await page
    .getByRole('button', { name: 'Discard preview', exact: true })
    .click();
  await page
    .getByRole('navigation', { name: 'Planner sections' })
    .getByRole('button', { name: 'Calendar', exact: true })
    .click();
  await page.getByRole('tab', { name: 'Month', exact: true }).click();
  await noOverflow(page);
  await page.getByRole('tab', { name: 'Week', exact: true }).click();
  await page.getByRole('button', { name: 'Add event', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByLabel('Title', { exact: true })
    .fill('Project review deadline');
  await saved(page, () =>
    page.getByRole('button', { name: 'Save details', exact: true }).click(),
  );
  assert(
    (await read(desktop)).state.academy.events.some(
      (e) => e.title === 'Project review deadline',
    ),
  );
  await capture(page, 'desktop-calendar');
  await page
    .getByRole('navigation', { name: 'Planner sections' })
    .getByRole('button', { name: 'Subjects', exact: true })
    .click();
  assert(await page.getByText('CS301', { exact: false }).first().isVisible());
  await page
    .getByRole('navigation', { name: 'Planner sections' })
    .getByRole('button', { name: 'Goals', exact: true })
    .click();
  await noOverflow(page);
  console.log(
    'PASS: Plan my day opens a review directly, does not write data until accepted, saves only checked sessions, preserves old deadlines, and calendar week/month/event creation and academic navigation work.',
  );

  // Clock remains editable both by pointer and by its keyboard-friendly schedule.
  await navigate(page, 'Home');
  const canvas = page.locator('canvas.schedule-clock');
  const box = await canvas.boundingBox();
  const angle = (3 / 24) * Math.PI * 2 - Math.PI / 2;
  await canvas.click({
    position: {
      x: box.width / 2 + Math.cos(angle) * box.width * 0.32,
      y: box.height / 2 + Math.sin(angle) * box.width * 0.32,
    },
  });
  assert.equal(
    await page.getByRole('dialog').getByLabel('Block name').inputValue(),
    'Sleep',
  );
  await page.keyboard.press('Escape');
  await page.locator('.ux-day-details > summary').click();
  await page
    .getByRole('button', { name: 'View full day', exact: true })
    .click();
  await page
    .locator('.timeline-row')
    .filter({ hasText: 'Morning routine' })
    .click();
  await page
    .getByRole('dialog')
    .getByLabel('Block name')
    .fill('Morning routine & breakfast');
  await saved(page, () =>
    page.getByRole('button', { name: 'Save block', exact: true }).click(),
  );
  assert(
    (await read(desktop)).state.days[today].some(
      (b) => b.title === 'Morning routine & breakfast',
    ),
  );
  await page.locator('.ux-day-details > summary').click();
  await page.locator('.ux-checkin > summary').click();
  await page.getByLabel('Today’s energy', { exact: true }).selectOption('low');
  await saved(page, () =>
    page.getByRole('button', { name: 'Save check-in', exact: true }).click(),
  );
  assert.equal(await page.locator('.ux-priorities > li').count(), 2);
  await page
    .getByLabel('Today’s energy', { exact: true })
    .selectOption('steady');
  await saved(page, () =>
    page.getByRole('button', { name: 'Save check-in', exact: true }).click(),
  );
  await page.locator('.ux-checkin > summary').click();
  console.log(
    'PASS: original clock pointer selection and schedule keyboard alternative edit the same blocks; energy check-in adjusts the priority shortlist.',
  );

  // Focus is one click from a task and survives navigation. Completing it records once.
  await page.getByRole('button', { name: 'Start focus', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  assert((await read(desktop)).state.timer);
  await capture(page, 'desktop-focus');
  await saved(page, () =>
    page.getByRole('button', { name: 'Pause', exact: true }).click(),
  );
  await navigate(page, 'Tasks');
  await page
    .getByRole('button', { name: 'Continue focus session', exact: true })
    .click();
  await saved(page, () =>
    page.getByRole('button', { name: 'Resume', exact: true }).click(),
  );

  await page.clock.setFixedTime(new Date(now.getTime() + 60000));
  await page.waitForFunction(
    () =>
      document
        .querySelector('.timer-display')
        ?.textContent?.replace(/\s/g, '') !== '25:00',
    null,
    { timeout: 5000 },
  );
  const resetRevision = (await read(desktop)).revision;
  const resetTimerId = (await read(desktop)).state.timer.id;
  await page.getByRole('button', { name: 'Reset timer', exact: true }).click();
  await page.getByRole('alertdialog').waitFor();
  assert.equal((await read(desktop)).revision, resetRevision);
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  assert.equal((await read(desktop)).state.timer.id, resetTimerId);
  await page
    .getByRole('button', { name: 'Open focus view', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Focus session', exact: true })
    .waitFor();
  await page.keyboard.press('Escape');
  await page.clock.setFixedTime(new Date(now.getTime() + 26 * 60000));
  for (let i = 0; i < 40 && !(await read(desktop)).state.sessions.length; i++)
    await page.waitForTimeout(100);
  current = await read(desktop);
  assert.equal(current.state.sessions.length, 1);
  assert(
    current.state.tasks.every((t) => !t.done),
    'A focus session must not invent task completion',
  );
  await navigate(page, 'Progress');
  await capture(page, 'desktop-progress');
  await page
    .getByRole('navigation', { name: 'Progress sections' })
    .getByRole('button', { name: 'Study history', exact: true })
    .click();
  assert(
    await page
      .locator('.study-hub')
      .getByText(current.state.sessions[0].task, { exact: true })
      .first()
      .isVisible(),
  );
  for (const section of ['Attendance', 'Exams & marks', 'Wellbeing']) {
    await page
      .getByRole('navigation', { name: 'Progress sections' })
      .getByRole('button', { name: section, exact: true })
      .click();
    await noOverflow(page);
  }
  console.log(
    'PASS: task → Focus, pause/resume, navigation, distraction-free dialog, exactly one saved completed session, no fabricated task completions, and all Progress records remain reachable.',
  );

  // Original five themes and account tools remain, including light palettes.
  await navigate(page, 'Settings');
  await capture(page, 'desktop-settings');
  await page
    .getByRole('button', { name: 'Open planning setup', exact: true })
    .click();
  await page.getByRole('heading', { name: '1. When can you study?' }).waitFor();
  await page
    .getByRole('button', {
      name: 'Use college, DSA, Python/AI and career starting goals',
      exact: true,
    })
    .click();
  await page.getByLabel('Post-exam learning begins').fill('2026-11-15');
  await saved(page, () =>
    page
      .getByRole('button', { name: 'Save planning setup', exact: true })
      .click(),
  );
  current = await read(desktop);
  assert.equal(current.state.dailyPilot.preferences.goals.length, 8);
  assert.equal(
    current.state.academy.subjects.find((subject) => subject.id === 'java')
      .credits,
    4,
  );
  const manifest = await (
    await desktop.request.get(origin + '/manifest.webmanifest')
  ).json();
  assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons.filter((icon) => icon.type === 'image/png'))
    assert.equal((await desktop.request.get(origin + icon.src)).status(), 200);
  const cdp = await desktop.newCDPSession(page);
  assert.deepEqual((await cdp.send('Page.getAppManifest')).errors, []);
  await cdp.detach();
  await navigate(page, 'Settings');
  await page
    .getByRole('button', { name: 'Open account for Alex Morgan', exact: true })
    .last()
    .click();
  for (const theme of ['Minimal', 'Forest', 'Lavender', 'Midnight', 'Grove']) {
    await saved(page, () =>
      page.getByRole('radio', { name: new RegExp('^' + theme) }).check(),
    );
    assert.equal((await read(desktop)).state.theme, theme.toLowerCase());
    await page.keyboard.press('Escape');
    await navigate(page, 'Home');
    await capture(page, `time-first-${theme.toLowerCase()}`, false);
    await navigate(page, 'Settings');
    await page
      .getByRole('button', {
        name: 'Open account for Alex Morgan',
        exact: true,
      })
      .last()
      .click();
  }
  await page.keyboard.press('Escape');
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: 'Profile', exact: true })
    .click();
  await noOverflow(page);
  console.log(
    'PASS: planning setup opens directly from Settings, account tools remain available, and all five original palettes persist through the existing theme save path.',
  );

  const mobile = await browser.newContext({
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: testHeaders,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  });
  assert.equal(
    (
      await mobile.request.post(origin + '/api/auth/sign-in/email', {
        headers: { Origin: origin },
        data: credentials,
      })
    ).status(),
    200,
  );
  const phone = await mobile.newPage();
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.clock.setFixedTime(now);
  await phone.goto(origin + '/?pilot=1');
  await phone
    .getByRole('heading', { name: 'Let your day take shape.' })
    .waitFor();
  await phone
    .getByRole('button', { name: 'Add quick task', exact: true })
    .waitFor();
  assert.equal(await phone.locator('.ux-voice:visible').count(), 0);
  assert.equal((await read(mobile)).state.sessions.length, 1);
  assert.equal(
    (await read(mobile)).state.dailyPilot.preferences.goals.length,
    8,
  );
  assert.equal(
    (await read(mobile)).state.dailyPilot.preferences.postExamDate,
    '2026-11-15',
  );
  assert.equal(
    (await read(mobile)).state.notes,
    'Cross-device revision protection marker',
  );
  assert(
    await phone
      .getByRole('navigation', { name: 'Mobile navigation' })
      .isVisible(),
  );

  assert.equal(
    await phone.locator('.ux-briefing .ux-lead-priority').isVisible(),
    false,
  );
  for (const button of await phone
    .locator('.ux-mobile-next-actions button')
    .all())
    assert((await button.boundingBox()).height >= 44);
  assert.equal(
    await phone
      .locator('.ux-mobile-next select')
      .evaluate((e) => getComputedStyle(e).fontSize),
    '16px',
  );
  await capture(phone, 'mobile-home');
  await capture(phone, 'mobile-home-viewport', false);
  const mobileLead = phone.locator('.ux-mobile-next');
  await phone.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(
    await phone
      .locator('.ux-home-grid')
      .evaluate((e) => getComputedStyle(e).animationName),
    'none',
  );
  await phone.emulateMedia({ reducedMotion: 'no-preference' });
  const mobileClock = await phone
    .locator('canvas.schedule-clock')
    .boundingBox();
  const mobilePriority = await mobileLead.boundingBox();
  assert(
    mobileClock.y < mobilePriority.y,
    'Time-first mobile must show the actual clock before priorities',
  );
  const mobileChoice = mobileLead.getByRole('combobox', {
    name: 'Choose a different task',
  });
  const mobileChoiceRevision = (await read(mobile)).revision;
  await mobileChoice.selectOption('ux-dsa');
  assert.equal(
    await mobileLead.locator('strong').innerText(),
    'Practice two graph problems',
  );
  assert(
    (await mobileLead.locator('.ux-next-reason').innerText()).includes(
      'Your choice.',
    ),
  );
  assert.equal((await read(mobile)).revision, mobileChoiceRevision);
  await saved(phone, () =>
    mobileLead.getByRole('button', { name: 'Complete', exact: true }).click(),
  );
  assert((await read(mobile)).state.tasks.find((t) => t.id === 'ux-dsa').done);
  await saved(phone, () =>
    phone.getByRole('button', { name: 'Undo', exact: true }).click(),
  );
  await saved(phone, () =>
    mobileLead.getByRole('button', { name: 'Postpone', exact: true }).click(),
  );
  assert.equal(
    (await read(mobile)).state.tasks.find((t) => t.id === 'ux-dsa').due,
    '2026-11-05',
  );
  await saved(phone, () =>
    phone.getByRole('button', { name: 'Undo', exact: true }).click(),
  );
  await mobileChoice.selectOption('');
  console.log(
    'PASS: mobile Home exposes a reason, task chooser, one-click focus, Complete and Postpone together; chosen-task changes and Undo persist correctly.',
  );

  await saved(phone, () =>
    phone
      .getByRole('button', { name: 'Focus on next priority', exact: true })
      .click(),
  );
  await phone.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  await saved(phone, () =>
    phone.getByRole('button', { name: 'Pause', exact: true }).click(),
  );
  await saved(phone, () =>
    phone.getByRole('button', { name: 'Reset timer', exact: true }).click(),
  );
  assert.equal((await read(mobile)).state.sessions.length, 1);
  await navigate(phone, 'Home');
  await phone
    .getByRole('textbox', { name: 'Quick task for today' })
    .fill('Mobile task, synced to laptop');
  await saved(phone, () =>
    phone.getByRole('button', { name: 'Add quick task', exact: true }).click(),
  );
  await navigate(phone, 'Tasks');
  await saved(phone, () =>
    phone
      .getByRole('button', {
        name: 'Move Mobile task, synced to laptop to 2026-11-03',
        exact: true,
      })
      .click(),
  );
  await saved(phone, () =>
    phone.getByRole('button', { name: 'Undo', exact: true }).click(),
  );
  await saved(phone, () =>
    phone
      .getByRole('checkbox', {
        name: 'Mark Mobile task, synced to laptop complete',
        exact: true,
      })
      .click(),
  );
  await phone.getByRole('tab', { name: 'Completed', exact: true }).click();
  assert(
    await phone
      .getByRole('checkbox', {
        name: 'Mark Mobile task, synced to laptop incomplete',
        exact: true,
      })
      .isVisible(),
  );
  assert.equal(
    await phone.locator('.task-row.completed .task-focus').count(),
    0,
  );
  await capture(phone, 'mobile-tasks');
  await navigate(phone, 'Planner');
  await phone
    .getByRole('button', { name: 'Plan next 7 days', exact: true })
    .click();
  await capture(phone, 'mobile-planner');
  await phone
    .getByRole('navigation', { name: 'Planner sections' })
    .getByRole('button', { name: 'Calendar', exact: true })
    .click();
  assert(
    await phone
      .getByText('Swipe sideways to see every day.', { exact: true })
      .isVisible(),
  );
  await phone.locator('.calendar-cell').nth(6).click();
  assert.equal(
    await phone.locator('.calendar-cell').nth(6).getAttribute('aria-pressed'),
    'true',
  );
  assert(
    await phone.locator('.calendar-board').evaluate((e) => e.scrollLeft > 0),
  );
  await phone.locator('.calendar-cell').first().click();
  await capture(phone, 'mobile-calendar');
  await phone.getByRole('tab', { name: 'Month', exact: true }).click();
  await noOverflow(phone);
  await navigate(phone, 'Focus');
  await capture(phone, 'mobile-focus');
  await navigate(phone, 'Progress');
  await capture(phone, 'mobile-progress');
  await navigate(phone, 'Settings');
  await capture(phone, 'mobile-settings');
  // Minimum supported width and a tablet view must also fit.
  for (const width of [320, 768, 1024]) {
    await phone.setViewportSize({ width, height: 900 });
    await navigate(phone, 'Home');
    await noOverflow(phone);
  }
  await page.reload();
  await page
    .getByRole('heading', { name: 'Let your day take shape.' })
    .waitFor();
  assert(
    (await read(desktop)).state.tasks.find(
      (t) => t.title === 'Mobile task, synced to laptop',
    ).done,
  );
  console.log(
    'PASS: mobile task creation/completion/postponement/Undo, all six destinations, calendar/recommendations/focus, separate-device sign-in persistence, mobile voice hidden, and 320/390/768/1024/1440px layouts.',
  );

  // New-user demo stays frontend-only; adoption creates editable real blocks.
  const fresh = await browser.newContext({
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: testHeaders,
    viewport: { width: 390, height: 844 },
  });
  assert.equal(
    (
      await fresh.request.post(origin + '/api/auth/sign-up/email', {
        headers: { Origin: origin },
        data: { ...credentials, email: freshEmail },
      })
    ).status(),
    200,
  );
  const first = await fresh.newPage();
  first.on('pageerror', (e) => errors.push(e.message));
  await first.clock.setFixedTime(now);
  await first.goto(origin + '/');
  await first
    .getByText('Example day — make it yours', { exact: true })
    .waitFor();
  const freshInitial = await read(fresh);
  assert.equal(Object.keys(freshInitial.state.days).length, 0);
  await saved(first, () =>
    first.getByRole('button', { name: 'Use this plan', exact: true }).click(),
  );
  assert.equal((await read(fresh)).state.days[today].length, 6);
  await first.reload();
  await first
    .getByRole('button', { name: 'Add quick task', exact: true })
    .waitFor();
  assert.equal(
    await first
      .getByText('Example day — make it yours', { exact: true })
      .count(),
    0,
  );

  await first
    .getByRole('textbox', { name: 'Quick task for today' })
    .fill('My first real task');
  await saved(first, () =>
    first.getByRole('button', { name: 'Add quick task', exact: true }).click(),
  );
  assert(await first.locator('.ux-mobile-next').isVisible());
  assert.equal(
    await first.locator('.ux-briefing .ux-section-title').isVisible(),
    false,
  );
  await saved(first, () =>
    first
      .getByRole('button', { name: 'Focus on next priority', exact: true })
      .click(),
  );
  await first.clock.setFixedTime(new Date(now.getTime() + 60000));
  await first.waitForFunction(
    () =>
      document
        .querySelector('.timer-display')
        ?.textContent?.replace(/\s/g, '') !== '25:00',
    null,
    { timeout: 5000 },
  );
  await saved(first, () =>
    first.getByRole('button', { name: 'Pause', exact: true }).click(),
  );
  await first.getByRole('button', { name: 'Reset timer', exact: true }).click();
  await first.getByRole('alertdialog').waitFor();
  await saved(first, () =>
    first
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Confirm', exact: true })
      .click(),
  );
  assert.equal((await read(fresh)).state.timer, null);
  assert.equal((await read(fresh)).state.sessions.length, 0);
  assert.equal((await read(fresh)).state.tasks[0].done, false);
  await noOverflow(first);
  console.log(
    'PASS: mobile tap targets are at least 44px, form text avoids tiny inputs, a single-task Home has no empty secondary priorities, and reset confirmation preserves data on Cancel and completed history on Confirm.',
  );
  assert.deepEqual(errors, []);
  await fresh.close();
  await mobile.close();
  await other.close();
  await desktop.close();
  console.log(
    'PASS: genuinely new users see the temporary example, explicit adoption saves six real editable blocks, and it does not reappear after reload. No uncaught browser errors.',
  );
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({
      path: 'work/ux-review/failure.png',
      fullPage: true,
    });
    console.error((await activePage.locator('body').innerText()).slice(-4000));
  }
  throw error;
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
      `DELETE FROM planners WHERE user_id IN (SELECT 'grove:' || id FROM grove_user WHERE email IN ('${credentials.email}','${freshEmail}') AND name='Alex Morgan'); DELETE FROM grove_user WHERE email IN ('${credentials.email}','${freshEmail}') AND name='Alex Morgan'`,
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
    console.error('Local synthetic fixture cleanup failed.');
    process.exitCode = 1;
  } else console.log('Disposable local UX-test accounts removed.');
}
