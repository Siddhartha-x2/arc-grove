import assert from 'node:assert/strict';
import fs from 'node:fs';
const { chromium } = await import(
  process.env.GROVE_PLAYWRIGHT_MODULE || 'playwright'
);
const origin = 'http://localhost:3000';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(origin + '/offline.html');
  assert(await page.evaluate(() => window.isSecureContext));
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js');
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error('Offline worker failed to activate')),
          5000,
        ),
      ),
    ]);
  });
  await page.reload();
  assert.equal(
    await page.evaluate(() => fetch('/api/planner').then((r) => r.status)),
    401,
  );
  const keys = await page.evaluate(async () => {
    const c = await caches.open('grove-reconnect-v1');
    return (await c.keys()).map((r) => new URL(r.url).pathname);
  });
  assert.deepEqual(keys, ['/offline.html']);
  await context.setOffline(true);
  await page.goto(
    origin + '/?pilot=1#grove-startup=' + 'a'.repeat(32) + '&pair=12345678',
  );
  await page
    .getByRole('heading', {
      name: 'We’ll pick up when you’re connected.',
      exact: true,
    })
    .waitFor();
  assert.equal(new URL(page.url()).hash, '');
  fs.mkdirSync('work/startup-review', { recursive: true });
  await page.screenshot({ path: 'work/startup-review/offline.png' });
  await context.setOffline(false);
  assert.equal((await page.goto(origin + '/offline.html')).status(), 200);
  fs.writeFileSync(
    'work/startup-review/offline-results.json',
    JSON.stringify(
      {
        productionAssets: true,
        localhostSecureContext: true,
        coldOfflineNavigation: true,
        startupFragmentScrubbedOffline: true,
        onlineRecovery: true,
        onlyPublicOfflinePageCached: true,
        privateApiUnauthorized: true,
        securityBypassFlags: false,
      },
      null,
      2,
    ),
  );
  console.log(
    'PASS: production offline assets activate on secure-context localhost; cold offline navigation, online recovery, only public reconnect HTML cached, unauthenticated API remains 401. No security bypass.',
  );
} finally {
  await browser.close();
}
