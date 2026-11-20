import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createCompanion } from './local-ai-companion.mjs';
const { chromium } = await import(
  process.env.GROVE_PLAYWRIGHT_MODULE || 'playwright'
);
const origin = 'https://grove.studyhaven.workers.dev';
let code = '';
const companion = createCompanion({
  apiKey: process.env.GROVE_LM_API_KEY || '',
  log: (message) => {
    const match = message.match(/code: (\d{8})/);
    if (match) code = match[1];
  },
});
await companion.listen();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const results = { browser: browser.version(), origin, browserErrors: [] };
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') results.browserErrors.push(m.text());
  });
  await page.goto(origin + '/welcome', { waitUntil: 'domcontentloaded' });
  results.permissions = await page.evaluate(async () => {
    const result = {};
    for (const name of ['loopback-network', 'local-network']) {
      try {
        result[name] = (await navigator.permissions.query({ name })).state;
      } catch {
        result[name] = 'unsupported';
      }
    }
    return result;
  });
  await page.evaluate((pairCode) => {
    const b = document.createElement('button');
    b.textContent = 'Test local connection';
    b.style.cssText = 'position:fixed;top:5px;left:5px;z-index:99999';
    b.onclick = async () => {
      try {
        const r = await fetch('http://127.0.0.1:43177/pair', {
          method: 'POST',
          headers: { 'X-Grove-Pair-Code': pairCode },
          credentials: 'omit',
          targetAddressSpace: 'loopback',
        });
        window.poc = { status: r.status, body: await r.json() };
      } catch (e) {
        window.poc = { error: e.message };
      }
    };
    document.body.append(b);
  }, code);
  await page
    .getByRole('button', { name: 'Test local connection', exact: true })
    .click();
  await page.waitForFunction(() => !!window.poc, null, { timeout: 15_000 });
  const initial = await page.evaluate(() => window.poc);
  results.withoutPermission = initial.status || initial.error;
  const cdp = await browser.newBrowserCDPSession();
  const { browserContextIds } = await cdp.send('Target.getBrowserContexts');
  for (const name of ['loopback-network', 'local-network-access']) {
    try {
      await cdp.send('Browser.setPermission', {
        permission: { name },
        setting: 'granted',
        origin,
        browserContextId: browserContextIds[0],
      });
      results.grantMethod = name;
      break;
    } catch {
      /* Chromium versions use different permission descriptors. */
    }
  }
  assert(
    results.grantMethod,
    'Could not exercise the normal browser permission grant.',
  );
  await page.evaluate(() => {
    window.poc = null;
  });
  await page
    .getByRole('button', { name: 'Test local connection', exact: true })
    .click();
  await page.waitForFunction(() => !!window.poc, null, { timeout: 15_000 });
  const paired = await page.evaluate(() => window.poc);
  if (paired.status !== 200) console.log(JSON.stringify(results, null, 2));
  assert.equal(paired.status, 200, JSON.stringify(paired));
  const token = paired.body.token;
  results.authorizedConnection = await page.evaluate(async (token) => {
    const r = await fetch('http://127.0.0.1:43177/status', {
      headers: { Authorization: `Bearer ${token}` },
      targetAddressSpace: 'loopback',
      credentials: 'omit',
    });
    return { http: r.status, status: await r.json() };
  }, token);
  assert.equal(results.authorizedConnection.http, 200);
  results.missingAuthentication = (
    await fetch('http://127.0.0.1:43177/status', {
      headers: { Origin: origin },
    })
  ).status;
  results.untrustedOrigin = (
    await fetch('http://127.0.0.1:43177/status', {
      headers: {
        Origin: 'https://untrusted.invalid',
        Authorization: `Bearer ${token}`,
      },
    })
  ).status;
  assert.equal(results.missingAuthentication, 401);
  assert.equal(results.untrustedOrigin, 403);
  await page.evaluate(async (token) => {
    await fetch('http://127.0.0.1:43177/disconnect', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
      targetAddressSpace: 'loopback',
    });
  }, token);
  results.revokedToken = (
    await fetch('http://127.0.0.1:43177/status', {
      headers: { Origin: origin, Authorization: `Bearer ${token}` },
    })
  ).status;
  assert.equal(results.revokedToken, 401);
  fs.writeFileSync(
    'work/v12-connection-poc.json',
    JSON.stringify(results, null, 2),
  );
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
  companion.server.closeAllConnections();
  await new Promise((resolve) => companion.server.close(resolve));
}
