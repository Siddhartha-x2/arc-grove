// Actual Brave/Opera executables, isolated profiles, LOCAL D1 only. getUserMedia is
// replaced with generated audio. Never grants microphone permission or uses a mic.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createCompanion } from './local-ai-companion.mjs';
import { freePort, isolateCompanion } from './test-loopback.mjs';
const TEST_PORT = await freePort();
const { chromium } = await import(
  process.env.GROVE_PLAYWRIGHT_MODULE || 'playwright'
);
const origin = process.env.GROVE_TEST_ORIGIN || 'https://localhost:3000';
assert.equal(new URL(origin).hostname, 'localhost');
const dir = 'work/voice-review';
fs.mkdirSync(dir, { recursive: true });
const credentials = {
  email: `voice-${randomBytes(8).toString('hex')}@grove.test`,
  password: randomBytes(24).toString('base64url'),
  name: 'Voice QA',
};
const browsers = [],
  contexts = [],
  pages = [];
let mode = 'real',
  inference = 0;
const companion = createCompanion({
  port: TEST_PORT,
  development: true,
  log: () => {},
  fetchImpl: async (url, init) => {
    if (mode === 'offline') throw new Error('Injected offline model');
    if (url.endsWith('/v1/chat/completions')) {
      inference++;
      const request = JSON.parse(init.body);
      assert.equal(request.store, false);
      assert(!init.body.includes(credentials.email));
      assert(!init.body.includes('PRIVATE_TEST'));
      assert(!init.body.includes('Alex Morgan'));
    }
    return fetch(url, init);
  },
});
const report = {
  syntheticAudioOnly: true,
  microphonePermissionGranted: false,
  physicalMicAndSpeakers: 'not tested by user preference',
  browsers: [],
  checks: [],
};
const read = async (context) =>
  (await context.request.get(origin + '/api/planner')).json();
const send = async (page, text) => {
  await page.bringToFront();
  await page.getByLabel('Your request / editable transcript').fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
};
const confirm = async (page) => {
  await page.bringToFront();
  const response = page.waitForResponse(
    (r) => r.url().endsWith('/api/planner') && r.request().method() === 'PUT',
  );
  await page
    .getByRole('button', { name: 'Confirm change', exact: true })
    .click();
  assert.equal((await response).status(), 200);
  await page
    .getByRole('button', { name: 'Undo last change', exact: true })
    .waitFor();
};
const pair = async (page) => {
  await page.bringToFront();
  await page
    .getByRole('button', { name: 'Advice & connection', exact: true })
    .click();
  await page
    .getByLabel('Local AI pairing code')
    .fill(companion.startupPairing().code);
  await page
    .getByRole('button', { name: 'Connect Local AI', exact: true })
    .click();
  await page.locator('.coach-dot.connected').waitFor({ timeout: 15000 });
  await page
    .getByRole('button', { name: 'Talk to Grove', exact: true })
    .last()
    .click();
};
const openVoice = async (page) => {
  await page.bringToFront();
  await page
    .getByRole('button', { name: 'Talk to Grove', exact: true })
    .first()
    .click();
  await page
    .getByRole('heading', { name: 'Talk it through.', exact: true })
    .waitFor();
};
const fixture = [...fs.readFileSync('work/speech-fixtures/0.wav')];
try {
  await companion.listen();
  const executables = [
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
  ];
  for (const [name, executablePath] of executables) {
    assert(
      fs.existsSync(executablePath),
      `${name} is not installed at the verified path`,
    );
    const browser = await chromium.launch({
      executablePath,
      headless: process.env.GROVE_VISIBLE_TESTS !== '1',
      args: ['--mute-audio'],
    });
    isolateCompanion(browser, TEST_PORT);
    browsers.push(browser);
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1440, height: 1000 },
    });
    contexts.push(context);
    const cdp = await browser.newBrowserCDPSession();
    const { browserContextIds } = await cdp.send('Target.getBrowserContexts');
    for (const permission of ['loopback-network', 'local-network-access']) {
      try {
        await cdp.send('Browser.setPermission', {
          permission: { name: permission },
          setting: 'granted',
          origin,
          browserContextId: browserContextIds.at(-1),
        });
      } catch {
        /* older Chromium may not implement this loopback-only permission */
      }
    }
    await context.addInitScript(
      ({ fixture }) => {
        window.__micCalls = 0;
        window.__denyMic = false;
        navigator.mediaDevices.getUserMedia = async () => {
          window.__micCalls++;
          if (window.__denyMic)
            throw new DOMException(
              'Synthetic denied permission',
              'NotAllowedError',
            );
          const audio = new AudioContext(),
            destination = audio.createMediaStreamDestination();
          const source = audio.createBufferSource();
          source.buffer = await audio.decodeAudioData(
            new Uint8Array(fixture).buffer,
          );
          source.connect(destination);
          source.start(audio.currentTime + 0.4);
          destination.stream.getTracks().forEach((track) => {
            const stop = track.stop.bind(track);
            track.stop = () => {
              stop();
              source.stop();
              void audio.close();
            };
          });
          return destination.stream;
        };
      },
      { fixture },
    );
    if (contexts.length === 1) {
      const signup = await context.request.post(
        origin + '/api/auth/sign-up/email',
        { headers: { Origin: origin }, data: credentials },
      );
      assert.equal(signup.status(), 200);
      const stored = await read(context),
        today = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date());
      stored.state.tasks = [
        {
          id: 'voice-java',
          title: 'Java revision',
          subject: 'Java',
          due: today,
          priority: 'high',
          done: false,
        },
        {
          id: 'voice-project',
          title: 'Portfolio project',
          subject: 'Projects',
          due: today,
          priority: 'medium',
          done: false,
        },
      ];
      stored.state.timer = null;
      stored.state.notes = 'PRIVATE_TEST_NOTES';
      stored.state.academy.profile.name = 'Alex Morgan';
      const save = await context.request.put(origin + '/api/planner', {
        headers: { Origin: origin },
        data: stored,
      });
      assert.equal(save.status(), 200);
    } else {
      const signIn = await context.request.post(
        origin + '/api/auth/sign-in/email',
        { headers: { Origin: origin }, data: credentials },
      );
      assert.equal(signIn.status(), 200);
    }
    const page = await context.newPage();
    pages.push(page);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin);
    await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__micCalls), 0);
    await page.waitForFunction(() => {
      const c = document.querySelector('canvas.schedule-clock');
      return (
        c &&
        c
          .getContext('2d')
          .getImageData(0, 0, c.width, c.height)
          .data.some((n, i) => i % 4 === 3 && n > 0)
      );
    });
    await page.waitForTimeout(1100);
    await page.screenshot({ path: `${dir}/${name.toLowerCase()}-home.png` });
    await openVoice(page);
    await pair(page);
    const before = await read(context);
    await page.getByRole('button', { name: 'Record', exact: true }).click();
    await page.getByRole('button', { name: /Stop recording/ }).waitFor();
    await page.waitForTimeout(2900);
    await page.screenshot({
      path: `${dir}/${name.toLowerCase()}-listening.png`,
    });
    await page.getByRole('button', { name: /Stop recording/ }).click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('#grove-voice-input')
          ?.value.includes('What should I work on today'),
      null,
      { timeout: 15000 },
    );
    assert.deepEqual(
      await read(context),
      before,
      'transcription cannot change planner data',
    );
    await page.screenshot({
      path: `${dir}/${name.toLowerCase()}-transcript.png`,
    });
    await page.bringToFront();
    if (name === 'Opera') {
      const metrics = await page.evaluate(async () => {
        const rows = [];
        for (let i = 0; i < 15; i++) {
          const button = document.querySelector(
              '.voice-input button[type=submit]',
            ),
            dialog = document.querySelector('[role=dialog]');
          const rect = button.getBoundingClientRect();
          rows.push({
            at: performance.now(),
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            disabled: button.disabled,
            visibility: document.visibilityState,
            phase: document.querySelector('.voice-phase')?.textContent,
            dialogHeight: dialog.getBoundingClientRect().height,
            animations: dialog.getAnimations().map((a) => a.playState),
          });
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        return rows;
      });
      fs.writeFileSync(
        `${dir}/opera-send-metrics.json`,
        JSON.stringify(metrics, null, 2),
      );
    }
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page
      .getByRole('button', { name: 'Confirm change', exact: true })
      .waitFor();
    assert.deepEqual(
      await read(context),
      before,
      'recommendations require confirmation',
    );
    await send(page, 'Make it 30 minutes instead');
    assert.match(
      await page.locator('.voice-confirm').innerText(),
      /30 minutes/,
    );
    await page.screenshot({
      path: `${dir}/${name.toLowerCase()}-confirmation.png`,
    });
    await page
      .getByRole('button', { name: 'Cancel change', exact: true })
      .click();
    assert.deepEqual(await read(context), before);
    await page.evaluate(() => {
      window.__denyMic = true;
    });
    await page.getByRole('button', { name: 'Record', exact: true }).click();
    await page
      .getByRole('alert')
      .filter({ hasText: /permission was denied/ })
      .waitFor();
    await page.evaluate(() => {
      window.__denyMic = false;
    });
    const permission = await page.evaluate(
      async () =>
        (await navigator.permissions.query({ name: 'microphone' })).state,
    );
    assert.notEqual(permission, 'granted');
    await page.getByLabel('Speak replies', { exact: true }).check();
    await page.getByRole('button', { name: 'Replay', exact: true }).click();
    await page.waitForFunction(
      () =>
        document.querySelector('.voice-playback output')?.textContent ===
        'Speaking',
      null,
      { timeout: 10000 },
    );
    const nativeTts =
      'Native local voice onstart observed; mute-audio launch flag requested, physical speakers not verified';
    await page.getByRole('button', { name: 'Stop / mute' }).click();
    await page.getByLabel('Speak replies', { exact: true }).uncheck();
    report.browsers.push({
      name,
      nativeTts,
      version: browser.version(),
      userAgent: await page.evaluate(() => navigator.userAgent),
      microphonePermission: permission,
      errors,
    });
  }
  const brave = pages[0];
  let opera = pages[1];
  const micCalls = await brave.evaluate(() => window.__micCalls);
  await opera.getByRole('button', { name: 'Record', exact: true }).click();
  await opera.getByRole('button', { name: /Stop recording/ }).waitFor();
  await brave.getByRole('button', { name: 'Record', exact: true }).click();
  await brave
    .getByRole('alert')
    .filter({ hasText: /Another Grove tab/ })
    .waitFor();
  assert.equal(
    await brave.evaluate(() => window.__micCalls),
    micCalls,
    'A second browser must not open a microphone',
  );
  await opera.close();
  const recoveryStarted = Date.now();
  while (true) {
    await brave.getByRole('button', { name: 'Record', exact: true }).click();
    await brave.bringToFront();
    await brave.waitForFunction(
      () =>
        [...document.querySelectorAll('.voice-assistant button')].some(
          (button) => button.textContent.includes('Stop recording'),
        ) || !!document.querySelector('.voice-error'),
      null,
      { timeout: 12000 },
    );
    if (await brave.getByRole('button', { name: /Stop recording/ }).isVisible())
      break;
    if (Date.now() - recoveryStarted > 25000)
      throw new Error('Closed-browser microphone lease did not recover');
    await brave.waitForTimeout(750);
  }
  await brave.getByRole('button', { name: 'Cancel', exact: true }).click();
  opera = await contexts[1].newPage();
  pages[1] = opera;
  opera.on('pageerror', (error) =>
    report.browsers[1].errors.push(error.message),
  );
  await opera.goto(origin);
  await opera.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
  await openVoice(opera);
  await pair(opera);
  report.checks.push(
    'Simultaneous Brave/Opera recording requests serialize before device access; closing the recording Opera tab releases the shared engine/lease and Brave recovers without another companion',
  );
  await send(brave, 'Add task Voice trial tomorrow');
  await send(opera, 'Add task Voice trial tomorrow');
  await confirm(brave);
  const duplicate = opera.waitForResponse(
    (r) => r.url().endsWith('/api/planner') && r.request().method() === 'PUT',
  );
  await opera
    .getByRole('button', { name: 'Confirm change', exact: true })
    .click();
  assert.equal((await duplicate).status(), 409);
  report.checks.push(
    'Duplicate add confirmations from separate browser sessions save one task only; stale second confirmation rejected by revision protection',
  );
  assert.equal(
    (await read(contexts[1])).state.tasks.filter(
      (t) => t.title === 'Voice trial',
    ).length,
    1,
  );
  await brave.getByRole('button', { name: 'Undo last change' }).click();
  await brave
    .locator('.voice-reply')
    .filter({ hasText: 'Change undone.' })
    .waitFor();
  assert.equal(
    (await read(contexts[1])).state.tasks.some(
      (t) => t.title === 'Voice trial',
    ),
    false,
  );
  await send(brave, 'Complete Java revision');
  await confirm(brave);
  assert.equal((await read(contexts[1])).state.tasks[0].done, true);
  await brave.getByRole('button', { name: 'Undo last change' }).click();
  await brave
    .locator('.voice-reply')
    .filter({ hasText: 'Change undone.' })
    .waitFor();
  await send(brave, 'Move Java revision to tomorrow');
  await confirm(brave);
  assert.equal((await read(contexts[1])).state.tasks[0].done, false);
  await brave.getByRole('button', { name: 'Undo last change' }).click();
  await brave
    .locator('.voice-reply')
    .filter({ hasText: 'Change undone.' })
    .waitFor();
  // Opera still has the old revision: its confirmed action must not overwrite Brave.
  await send(opera, 'Complete Java revision');
  const conflict = opera.waitForResponse(
    (r) => r.url().endsWith('/api/planner') && r.request().method() === 'PUT',
  );
  await opera.getByRole('button', { name: 'Confirm change' }).click();
  assert.equal((await conflict).status(), 409);
  assert.equal((await read(contexts[0])).state.tasks[0].done, false);
  await send(brave, 'Start focus on Java revision for 45 minutes');
  await confirm(brave);
  assert.equal((await read(contexts[1])).state.timer.duration, 2700);
  await send(brave, 'pause my session');
  await confirm(brave);
  assert.equal((await read(contexts[1])).state.timer.end, null);
  await send(brave, 'resume my session');
  await confirm(brave);
  assert((await read(contexts[1])).state.timer.end > Date.now());
  await send(brave, 'end my session');
  await confirm(brave);
  assert.equal((await read(contexts[1])).state.timer, null);
  await send(brave, 'Break Java revision into smaller steps');
  await brave
    .locator('.voice-reply')
    .filter({ hasText: 'Suggestion only' })
    .waitFor({ timeout: 95000 });
  assert(inference > 0);
  await brave.screenshot({ path: `${dir}/brave-real-qwen.png` });
  mode = 'offline';
  await send(brave, 'Break Java revision into smaller steps');
  await brave
    .getByRole('alert')
    .filter({ hasText: /Local AI is unavailable/ })
    .waitFor();
  mode = 'real';
  await send(brave, 'What should I work on today?');
  await brave.getByRole('button', { name: 'Cancel change' }).click();
  await brave.getByLabel('Speak replies', { exact: true }).check();
  await brave
    .waitForFunction(
      () =>
        speechSynthesis
          .getVoices()
          .some((v) => v.localService && /^en/i.test(v.lang)),
      null,
      { timeout: 10000 },
    )
    .catch(() => {});
  await brave.getByRole('button', { name: 'Replay', exact: true }).click();
  await brave.waitForTimeout(1500);
  report.nativeTts = await brave.locator('.voice-playback').innerText();
  await brave.getByRole('button', { name: 'Stop / mute' }).click();
  await brave.getByLabel('Speak replies', { exact: true }).uncheck();
  const preserved = await read(contexts[0]);
  assert.equal(preserved.state.notes, 'PRIVATE_TEST_NOTES');
  assert.equal(preserved.state.academy.profile.name, 'Alex Morgan');
  report.checks.push(
    'Actual Opera and Brave: synthetic AudioWorklet capture, local CPU ASR, editable transcript, no auto writes, pending action adjustment/cancel, denied-permission fallback; no actual mic grant',
  );
  report.checks.push(
    'Cloud-compatible local account in both browsers; completion, postponement, Undo, 45-minute focus start/pause/resume/end and optimistic 409 conflict protection',
  );
  report.checks.push(
    'Real Qwen advice from port 1235 with minimal synthetic context; injected unavailable-model fallback; no private notes/profile or automatic edits',
  );
  for (const page of pages) {
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Close', exact: true })
      .click();
    await page
      .getByRole('navigation', { name: 'Main navigation', exact: true })
      .getByRole('button', { name: 'Home', exact: true })
      .click();
    await page.reload();
    await page.getByRole('heading', { name: 'Clock', exact: true }).waitFor();
    await page.waitForTimeout(1300);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(1300);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({
      path: `${dir}/${pages.indexOf(page) === 0 ? 'brave' : 'opera'}-mobile-home.png`,
      fullPage: true,
    });
    await openVoice(page);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({
      path: `${dir}/${pages.indexOf(page) === 0 ? 'brave' : 'opera'}-mobile-assistant.png`,
    });
  }
  const phone = await browsers[0].newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36',
  });
  contexts.push(phone);
  await phone.request.post(origin + '/api/auth/sign-in/email', {
    headers: { Origin: origin },
    data: credentials,
  });
  const mobile = await phone.newPage();
  await mobile.goto(origin);
  await openVoice(mobile);
  assert.equal(
    await mobile.getByRole('button', { name: 'Record', exact: true }).count(),
    0,
  );
  await send(mobile, 'What should I work on today?');
  await mobile.getByRole('button', { name: 'Confirm change' }).waitFor();
  await mobile.screenshot({ path: `${dir}/mobile-text-assistant.png` });
  report.checks.push(
    '390px mobile layouts without overflow; Android text-only assistant with no microphone control; existing account persistence after page reload',
  );
  assert(report.browsers.every((b) => b.errors.length === 0));
  fs.writeFileSync(`${dir}/results.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  fs.writeFileSync(
    `${dir}/failure.json`,
    JSON.stringify({ message: error.message, report }, null, 2),
  );
  for (let i = 0; i < pages.length; i++)
    await pages[i]
      .screenshot({ path: `${dir}/failure-${i}.png` })
      .catch(() => {});
  throw error;
} finally {
  for (const browser of browsers) await browser.close().catch(() => {});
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
      `DELETE FROM planners WHERE user_id IN (SELECT 'grove:' || id FROM grove_user WHERE email='${credentials.email}' AND name='Voice QA'); DELETE FROM grove_user WHERE email='${credentials.email}' AND name='Voice QA'`,
    ],
    { encoding: 'utf8', env: { ...process.env, WRANGLER_WRITE_LOGS: 'false' } },
  );
  assert.equal(cleanup.status, 0, 'Local voice QA cleanup failed');
}
