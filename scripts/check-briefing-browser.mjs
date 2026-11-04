import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createCompanion } from './local-ai-companion.mjs';
import { createWindowsSpeech } from './windows-speech.mjs';
const { chromium } = await import(
  process.env.GROVE_PLAYWRIGHT_MODULE || 'playwright'
);
const origin = 'https://localhost:3000',
  dir = 'work/automatic-voice-review';
fs.mkdirSync(dir, { recursive: true });
const email = `briefing-${randomBytes(8).toString('hex')}@grove.test`,
  password = randomBytes(24).toString('base64url');
const report = {
  browsers: [],
  syntheticOnly: true,
  physicalSpeakersAndMic: 'not tested',
  productionTouched: false,
};
const companion = createCompanion({
  port: 43184,
  development: true,
  windowsSpeech: createWindowsSpeech({ silentTest: true }),
  log: () => {},
});
const handoff = (pair = '') =>
  `#grove-startup=${randomBytes(16).toString('hex')}&expires=${Date.now() + 300000}${pair ? `&pair=${pair}` : ''}`;
const installMock = async (context, scope, prefs = {}, mode = 'success') => {
  await context.addInitScript(
    ({ scope, prefs, mode }) => {
      if (location.origin !== 'https://localhost:3000') return;
      const key = `grove.voice.v1.${scope}`;
      if (!localStorage.getItem(key))
        localStorage.setItem(
          key,
          JSON.stringify({ enabled: true, automatic: true, ...prefs }),
        );
      window.__voiceMode = mode;
      window.__say = [];
      window.__cancel = 0;
      window.__mic = 0;
      window.__voiceReady = mode !== 'delayed';
      navigator.mediaDevices.getUserMedia = async () => {
        window.__mic++;
        throw Error('Microphone disabled in synthetic checks');
      };
      const events = new EventTarget();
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
          cancel() {
            window.__cancel++;
          },
          getVoices() {
            return window.__voiceReady
              ? [
                  {
                    localService: true,
                    lang: 'en-IN',
                    name: 'Synthetic local voice',
                  },
                ]
              : [];
          },
          addEventListener: events.addEventListener.bind(events),
          removeEventListener: events.removeEventListener.bind(events),
          speak(u) {
            window.__say.push(u.text);
            if (window.__voiceMode === 'blocked') {
              setTimeout(() => u.onerror?.({ error: 'not-allowed' }), 10);
              return;
            }
            if (window.__voiceMode === 'end-only') {
              setTimeout(() => u.onend?.(), 10);
              return;
            }
            if (window.__voiceMode === 'silent') return;
            setTimeout(() => {
              u.onstart?.();
              if (window.__voiceMode !== 'long')
                setTimeout(() => u.onend?.(), 150);
            }, 10);
          },
        },
      });
      window.__readyVoices = () => {
        window.__voiceReady = true;
        events.dispatchEvent(new Event('voiceschanged'));
      };
    },
    { scope, prefs, mode },
  );
};
let browser, user, lastPage;
await companion.listen();
try {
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
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--mute-audio'],
    });
    const summary = { name, checks: [], nativeAutoplay: null, errors: [] };
    const testIP = `192.0.2.${Math.floor(Math.random() * 240) + 10}`;
    const seed = await browser.newContext({
      ignoreHTTPSErrors: true,
      extraHTTPHeaders: { 'cf-connecting-ip': testIP },
    });
    if (!user) {
      const signup = await seed.request.post(
        origin + '/api/auth/sign-up/email',
        {
          headers: { Origin: origin },
          data: { email, password, name: 'Briefing QA' },
        },
      );
      assert.equal(signup.status(), 200);
      user = (await signup.json()).user;
    } else
      assert.equal(
        (
          await seed.request.post(origin + '/api/auth/sign-in/email', {
            headers: { Origin: origin },
            data: { email, password },
          })
        ).status(),
        200,
      );
    const storageState = await seed.storageState();
    await seed.close();
    const contexts = [];
    const context = async ({
      prefs = {},
      mode = 'success',
      signedIn = true,
    } = {}) => {
      const c = await browser.newContext({
        ignoreHTTPSErrors: true,
        viewport: { width: 1440, height: 1000 },
        ...(signedIn ? { storageState } : {}),
      });
      contexts.push(c);
      await installMock(c, user.id, prefs, mode);
      await c.route(origin + '/api/auth/**', (r) =>
        r.continue({
          headers: { ...r.request().headers(), 'cf-connecting-ip': testIP },
        }),
      );
      await c.route('http://127.0.0.1:43177/**', (r) =>
        r.continue({ url: r.request().url().replace(':43177', ':43184') }),
      );
      const cdp = await browser.newBrowserCDPSession();
      const { browserContextIds } = await cdp.send('Target.getBrowserContexts');
      for (const permission of ['loopback-network', 'local-network-access'])
        try {
          await cdp.send('Browser.setPermission', {
            permission: { name: permission },
            setting: 'granted',
            origin,
            browserContextId: browserContextIds.at(-1),
          });
        } catch {}
      return c;
    };
    const open = async (c, h = handoff()) => {
      const p = await c.newPage();
      p.on('pageerror', (e) => summary.errors.push(e.message));
      await p.goto(origin + '/?pilot=1' + h);
      await p.locator('.startup-voice').waitFor();
      lastPage = p;
      return p;
    };
    const count = (p) => p.evaluate(() => window.__say.length);
    const completed = (p) =>
      p.evaluate(
        (s) => localStorage.getItem(`grove.voice.completed.v2.${s}`),
        user.id,
      );
    const done = (p) =>
      p.waitForFunction(
        (s) => localStorage.getItem(`grove.voice.completed.v2.${s}`) !== null,
        user.id,
      );
    // Real browser synthesis: no user activation, no autoplay override, muted output.
    const probeContext = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState,
    });
    const probe = await probeContext.newPage();
    await probe.goto(origin + '/?pilot=1');
    const probeCdp = await probeContext.newCDPSession(probe);
    const probeResult = await probeCdp.send('Runtime.evaluate', {
      userGesture: false,
      awaitPromise: true,
      returnByValue: true,
      expression: `(async()=>{
   const synth=speechSynthesis;
   let voices=synth.getVoices();
   if(!voices.length){await new Promise(resolve=>{const t=setTimeout(resolve,3500);synth.addEventListener('voiceschanged',()=>{clearTimeout(t);resolve();},{once:true});});voices=synth.getVoices();}
   return await new Promise(resolve=>{
    const result={activation:navigator.userActivation.hasBeenActive,voices:voices.filter(v=>v.localService).length};
    const u=new SpeechSynthesisUtterance('Grove synthetic muted autoplay probe.');u.volume=0;
    const timer=setTimeout(()=>{synth.cancel();resolve({...result,event:'no-start-timeout'});},8500);
    u.onstart=()=>{clearTimeout(timer);synth.cancel();resolve({...result,event:'started'});};
    u.onerror=e=>{clearTimeout(timer);resolve({...result,event:'error',error:e.error});};synth.speak(u);
   });
  })()`,
    });
    summary.nativeAutoplay = probeResult.result.value;
    await probeContext.close();
    console.log(
      name,
      'native muted autoplay probe',
      JSON.stringify(summary.nativeAutoplay),
    );
    let c = await context({ mode: 'blocked' }),
      p = await open(c);
    await p
      .getByText('Your browser blocked automatic speech.', { exact: false })
      .waitFor();
    assert.equal(await completed(p), null);
    assert.equal(await count(p), 1);
    await p.reload();
    await p.locator('.startup-voice').waitFor();
    await p.waitForTimeout(700);
    assert.equal(
      await count(p),
      0,
      'Same blocked handoff never loops after refresh',
    );
    await p.goto('about:blank');
    await p.goto(origin + '/?pilot=1' + handoff());
    await p
      .getByText('Your browser blocked automatic speech.', { exact: false })
      .waitFor();
    assert.equal(await completed(p), null);
    await p.evaluate(() => (window.__voiceMode = 'success'));
    await p.locator('.ux-voice').click();
    await done(p);
    assert.equal(await count(p), 2);
    await p.goto('about:blank');
    await p.goto(origin + '/?pilot=1' + handoff());
    await p.locator('.startup-voice').waitFor();
    await p.waitForTimeout(700);
    assert.equal(await count(p), 0);
    summary.checks.push(
      'Blocked playback leaves daily completion empty; refresh cannot loop; new launch can retry; explicit Replay completes; completed day suppresses later automatic speech',
    );
    await c.close();
    c = await context({ mode: 'long' });
    p = await open(c);
    await p.getByText('Speaking briefing', { exact: true }).waitFor();
    assert.equal(await completed(p), null);
    const second = await open(c);
    await second.waitForTimeout(500);
    assert.equal(await count(second), 0, 'Web Lock excludes simultaneous tabs');
    await p.locator('.ux-voice').click();
    await p.waitForTimeout(100);
    assert.equal(await completed(p), null);
    await p.goto('about:blank');
    await p.goto(origin + '/?pilot=1' + handoff());
    await p.locator('.startup-voice').waitFor();
    await p.waitForTimeout(600);
    assert.equal(
      await count(p),
      0,
      'Intentional Stop suppresses further automatic audio today',
    );
    await p.evaluate(() => (window.__voiceMode = 'long'));
    await p.locator('.ux-voice').click();
    await p.getByText('Speaking briefing', { exact: true }).waitFor();
    await p.getByRole('button', { name: 'Mute', exact: true }).click();
    assert.equal(await completed(p), null);
    summary.checks.push(
      'Start alone never marks completion; concurrent tabs excluded; Stop cancels and prevents automatic repeat; Mute cancels without completion',
    );
    await c.close();
    for (const { prefs, label } of [
      { prefs: { enabled: false }, label: 'laptop voice is off' },
      { prefs: { automatic: false }, label: 'automatic briefing is off' },
      { prefs: { volume: 0 }, label: 'volume is zero' },
    ]) {
      c = await context({ prefs });
      p = await open(c);
      await p
        .getByText(`Voice status: disabled: ${label}`, { exact: true })
        .waitFor();
      assert.equal(await count(p), 0);
      await c.close();
    }
    c = await context({ mode: 'delayed' });
    p = await open(c);
    await p
      .getByText('Voice status: waiting-for-voices', { exact: true })
      .waitFor();
    assert.equal(await count(p), 0);
    await p.evaluate(() => window.__readyVoices());
    await done(p);
    assert.equal(await count(p), 1);
    await c.close();
    c = await context({ mode: 'end-only' });
    p = await open(c);
    await p.locator('.startup-voice-error').waitFor();
    assert.equal(await completed(p), null);
    await c.close();
    c = await context({ mode: 'silent' });
    p = await open(c);
    await p.locator('.startup-voice-error').waitFor({ timeout: 12000 });
    assert.equal(await completed(p), null);
    await c.close();
    summary.checks.push(
      'Separate voice/automatic switches, zero volume, delayed voices, end-without-start and no-start watchdog are diagnosed without false completion',
    );
    c = await context();
    await c.addInitScript(() =>
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (window.__visible ? 'visible' : 'hidden'),
      }),
    );
    p = await open(c);
    await p
      .getByText('Voice status: waiting: Grove is in the background', {
        exact: true,
      })
      .waitFor();
    assert.equal(await count(p), 0);
    await p.evaluate(() => {
      window.__visible = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await done(p);
    await c.close();
    summary.checks.push(
      'Hidden page waits for visibility before attempting speech',
    );
    c = await context({ signedIn: false });
    p = await c.newPage();
    await p.goto('about:blank');
    await p.goto(origin + '/?pilot=1' + handoff());
    await p.waitForURL('**/welcome');
    assert.equal(new URL(p.url()).hash, '');
    await p.getByRole('textbox', { name: 'Email address' }).fill(email);
    await p.getByLabel('Password', { exact: true }).fill(password);
    await p
      .getByRole('button', { name: 'Step into your space', exact: true })
      .click();
    await p.locator('.startup-voice').waitFor();
    await done(p);
    assert.equal(await count(p), 1);
    await c.close();
    summary.checks.push(
      'Fresh signed-out startup survives sign-in and speaks exactly once after account/preferences/briefing are ready',
    );
    // Browser speech blocked while paired: one click switches to Windows voice.
    c = await context({ mode: 'blocked' });
    p = await open(c, handoff(companion.startupPairing().code));
    await p
      .getByText('Your browser blocked automatic speech.', { exact: false })
      .waitFor();
    assert.equal(await completed(p), null);
    const blockedAttempts = await count(p);
    await p
      .getByRole('button', { name: 'Use Windows voice and play', exact: true })
      .click();
    await done(p);
    assert.equal(
      await count(p),
      blockedAttempts,
      'Windows fallback does not retry browser speech',
    );
    assert.equal(
      await p.evaluate(
        (s) => JSON.parse(localStorage.getItem(`grove.voice.v1.${s}`)).output,
        await p.evaluate(() =>
          Object.keys(localStorage)
            .find((k) => k.startsWith('grove.voice.v1.'))
            .slice('grove.voice.v1.'.length),
        ),
      ),
      'windows',
    );
    await c.close();
    summary.checks.push(
      'Blocked browser speech with a paired companion offers Use Windows voice and play; one click completes through Windows synthesis and saves that output',
    );
    c = await context({ prefs: { output: 'windows' } });
    p = await open(c, handoff(companion.startupPairing().code));
    await done(p);
    assert.equal(
      await count(p),
      0,
      'Explicit Windows output never invokes browser speech',
    );
    await p.locator('.startup-voice-diagnostics summary').click();
    await p.screenshot({ path: `${dir}/${name.toLowerCase()}-desktop.png` });
    assert.equal(await p.evaluate(() => window.__mic), 0);
    await p.setViewportSize({ width: 390, height: 844 });
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await p.screenshot({
      path: `${dir}/${name.toLowerCase()}-mobile-layout.png`,
      fullPage: true,
    });
    summary.checks.push(
      'Opt-in Windows route pairs, uses real installed synthesis into RAM, streams start/end and completes without browser speech or mic access; desktop/390px layout fits',
    );
    await c.close();
    assert.equal(summary.errors.length, 0, JSON.stringify(summary.errors));
    report.browsers.push(summary);
    await browser.close();
    browser = null;
  }
  fs.writeFileSync(`${dir}/results.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (e) {
  const pageState =
    lastPage && !lastPage.isClosed()
      ? await lastPage
          .locator('.startup-voice')
          .innerText()
          .catch(() => null)
      : null;
  await lastPage?.screenshot({ path: `${dir}/failure.png` }).catch(() => {});
  fs.writeFileSync(
    `${dir}/failure.json`,
    JSON.stringify({ message: e.message, pageState, report }, null, 2),
  );
  throw e;
} finally {
  if (browser) await browser.close();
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
      `DELETE FROM planners WHERE user_id IN (SELECT 'grove:' || id FROM grove_user WHERE email='${email}' AND name='Briefing QA'); DELETE FROM grove_user WHERE email='${email}' AND name='Briefing QA'`,
    ],
    { encoding: 'utf8', env: { ...process.env, WRANGLER_WRITE_LOGS: 'false' } },
  );
  assert.equal(cleanup.status, 0, 'Local-only QA cleanup failed');
}
