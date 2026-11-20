// Test-only helpers: run a test companion on a free loopback port and send the
// page's fixed companion URL (127.0.0.1:43177) to it, so browser suites never
// bind or contact the live startup companion.
import net from 'node:net';
export const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
// Every context created from this browser routes 43177 to the test port.
export function isolateCompanion(browser, port) {
  if (port === 43177) throw new Error('Test companion must not use 43177');
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const context = await newContext(...args);
    await context.route('http://127.0.0.1:43177/**', (r) =>
      r.continue({ url: r.request().url().replace(':43177', ':' + port) }),
    );
    return context;
  };
  return browser;
}
