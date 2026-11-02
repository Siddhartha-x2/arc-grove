// No application shell, API, authentication or private planner caching.
const CACHE = 'grove-reconnect-v1';
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add('/offline.html'))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', (event) => {
  if (
    event.request.mode === 'navigate' &&
    new URL(event.request.url).origin === self.location.origin
  ) {
    event.respondWith(
      fetch(event.request).catch(async () => {
        const cached = await (await caches.open(CACHE)).match('/offline.html');
        // Cloudflare canonicalizes .html URLs. A redirected cached response
        // cannot satisfy a navigation with redirect mode "manual".
        return new Response(
          cached ? cached.body : 'Grove is offline. Reconnect and try again.',
          {
            status: 200,
            headers: {
              'Content-Type': cached
                ? 'text/html; charset=utf-8'
                : 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          },
        );
      }),
    );
  }
});
