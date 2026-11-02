'use client';
import { useEffect, useState } from 'react';
export default function StartupBridge() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    queueMicrotask(update);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    // Cache only a public, static reconnect page. Never cache auth or planner responses.
    if ('serviceWorker' in navigator)
      void navigator.serviceWorker.register('/sw.js').catch(() => {});
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return offline ? (
    <output className="startup-offline">
      You’re offline. Keep reviewing this page; changes need a connection. Your
      saved Grove data is safe.{' '}
      <button onClick={() => window.location.reload()}>Reconnect</button>
    </output>
  ) : null;
}
