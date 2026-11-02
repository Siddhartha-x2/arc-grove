export type StartupHandoff = { id: string; expiresAt: number; code?: string };
export const STARTUP_KEY = 'grove.startup.v1';
export function validStartup(
  value: unknown,
  now: number,
): value is StartupHandoff {
  if (!value || typeof value !== 'object') return false;
  const h = value as StartupHandoff;
  return (
    /^[a-f0-9]{32}$/.test(h.id) &&
    Number.isSafeInteger(h.expiresAt) &&
    h.expiresAt > now &&
    h.expiresAt <= now + 360_000 &&
    (h.code === undefined || /^\d{8}$/.test(h.code))
  );
}
// Self-contained: serialized into <head> to scrub the fragment before sign-in,
// resource loading or analytics. No bearer token or account data is stored.
export const startupScript = `(() => {
  if (!window.location.hash.startsWith('#grove-startup=')) return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  const id = params.get('grove-startup') || '';
  const expiresAt = Number(params.get('expires'));
  const code = params.get('pair') || undefined;
  if (!/^[a-f0-9]{32}$/.test(id) || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + 360000 || (code && !/^[0-9]{8}$/.test(code))) return;
  try { window.sessionStorage.setItem('grove.startup.v1', JSON.stringify({ id, expiresAt, code })); } catch {}
})();`;
export function readStartup(): StartupHandoff | null {
  try {
    const data: unknown = JSON.parse(
      sessionStorage.getItem(STARTUP_KEY) || 'null',
    );
    if (validStartup(data, Date.now())) return data;
    sessionStorage.removeItem(STARTUP_KEY);
  } catch {}
  return null;
}
export function consumeStartupCode() {
  const handoff = readStartup();
  if (handoff)
    try {
      sessionStorage.setItem(
        STARTUP_KEY,
        JSON.stringify({ id: handoff.id, expiresAt: handoff.expiresAt }),
      );
    } catch {}
}
export function windowsLaptop() {
  return (
    /Win/i.test(navigator.platform) &&
    !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches
  );
}
