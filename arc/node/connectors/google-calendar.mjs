// Google Calendar for ARC: read-only events of the primary calendar, owned by
// the local ARC profile (not by Grove). Ported from the tested companion code
// (the retired Grove companion copy): PKCE + one-use state, loopback-only callback,
// exact single scope on grant and refresh, refresh-token in DPAPI, bounded
// reads with retry, and disconnect that stops refreshes and revokes remotely.
// Disabled unless explicitly enabled with a Desktop OAuth client (owner approval).
import { randomBytes, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { dayWindow, validZone } from '../core/time.mjs';

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly';
export const CALLBACK_PATH = '/oauth/google/callback';
const TOKEN = 'https://oauth2.googleapis.com/token',
  REVOKE = 'https://oauth2.googleapis.com/revoke',
  EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const SECRET = 'google-calendar';
const scopeOK = (scope) => typeof scope === 'string' && scope === CALENDAR_SCOPE;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (d) => typeof d === 'string' && DATE.test(d) && new Date(d + 'T12:00:00Z').toISOString().slice(0, 10) === d;
const instant = (v) => typeof v === 'string' && v.length <= 40 && /^\d{4}-\d\d-\d\dT/.test(v) && /(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v));
export function validEvents(v) {
  return (
    Array.isArray(v) &&
    v.length <= 96 &&
    new Set(v.map((e) => e?.id)).size === v.length &&
    v.every(
      (e) =>
        typeof e.id === 'string' &&
        !!e.id &&
        e.id.length <= 160 &&
        typeof e.title === 'string' &&
        e.title.length <= 200 &&
        typeof e.allDay === 'boolean' &&
        typeof e.busy === 'boolean' &&
        (e.allDay ? validDate(e.start) && validDate(e.end) : instant(e.start) && instant(e.end)) &&
        Date.parse(e.end) > Date.parse(e.start),
    )
  );
}
export function googleEvents(items) {
  const events = items
    .filter((e) => e.status !== 'cancelled')
    .map((e) => ({
      id: e.id,
      title: String(e.summary || 'Calendar event').slice(0, 200),
      start: e.start?.dateTime || e.start?.date,
      end: e.end?.dateTime || e.end?.date,
      allDay: !!e.start?.date,
      busy: e.transparency !== 'transparent',
      source: 'google',
    }));
  if (!validEvents(events))
    throw new Error('Calendar returned unsupported dates or too many events. Free time was not inferred.');
  return events;
}
// Credential store on top of ARC's DPAPI secrets: only {refreshToken, scope}.
export const calendarStore = (secrets) => ({
  async read() {
    const raw = await secrets.get(SECRET);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error('Saved Calendar credentials are unreadable; reconnect explicitly.');
    }
  },
  write: (value) => secrets.set(SECRET, JSON.stringify(value)),
  remove: () => secrets.remove(SECRET),
});

export function createGoogleCalendar({
  enabled = false,
  clientId = '',
  clientSecret = '',
  port,
  store,
  fetchImpl = fetch,
  now = Date.now,
  wait = (ms, signal) => delay(ms, undefined, { signal }),
} = {}) {
  const lifecycle = new AbortController();
  const pending = new Map();
  let cache = null,
    refreshing = null,
    epoch = 0,
    writes = Promise.resolve();
  const configured = enabled && /^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId) && !!store && Number.isInteger(port);
  const redirect = `http://127.0.0.1:${port}${CALLBACK_PATH}`;
  const serialize = (op) => {
    const next = writes.catch(() => {}).then(op);
    writes = next;
    return next;
  };
  // A write that lost a race with disconnect is rolled back, never kept.
  const saveTokens = (value, version, allowed = () => true) =>
    serialize(async () => {
      if (epoch !== version || lifecycle.signal.aborted || !allowed()) throw new Error('Calendar authorization ended.');
      await store.write(value);
      if (epoch !== version || lifecycle.signal.aborted || !allowed()) {
        await store.remove();
        throw new Error('Calendar authorization ended.');
      }
    });
  const request = (url, init = {}) =>
    fetchImpl(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.any([lifecycle.signal, init.signal ?? AbortSignal.timeout(10000)]),
    });
  const validateTokens = (data, old) => {
    if (
      (data.token_type && data.token_type !== 'Bearer') ||
      !scopeOK(data.scope ?? old?.scope) ||
      typeof data.access_token !== 'string' ||
      data.access_token.length > 8192 ||
      !Number.isFinite(data.expires_in) ||
      data.expires_in <= 0 ||
      data.expires_in > 86400
    )
      throw new Error('Google returned invalid or broader permissions. Credentials were not accepted.');
    const refresh = data.refresh_token ?? old?.refreshToken;
    if (typeof refresh !== 'string' || !refresh || refresh.length > 8192)
      throw new Error('Offline Calendar consent is incomplete. Reconnect explicitly.');
    return { accessToken: data.access_token, refreshToken: refresh, expiresAt: now() + data.expires_in * 1000, scope: CALENDAR_SCOPE };
  };
  async function credentials(signal, force = false) {
    const version = epoch;
    const old = cache ?? (await store.read());
    if (!old) throw Object.assign(new Error('Google Calendar is not connected.'), { code: 'not-authorized' });
    if (!scopeOK(old.scope)) throw new Error('Stored Calendar permissions are not read-only. Reconnect.');
    if (!force && old.accessToken && old.expiresAt > now() + 60000) return old;
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const response = await request(TOKEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          ...(clientSecret ? { client_secret: clientSecret } : {}),
          refresh_token: old.refreshToken,
          grant_type: 'refresh_token',
        }),
        signal,
      });
      if (!response.ok) {
        cache = null;
        if (response.status === 400 || response.status === 401) await store.remove();
        throw Object.assign(new Error('Calendar access expired or was revoked. Reconnect explicitly.'), { code: 'not-authorized' });
      }
      const next = validateTokens(await response.json(), old);
      await saveTokens({ refreshToken: next.refreshToken, scope: next.scope }, version);
      cache = next;
      return next;
    })();
    try {
      return await refreshing;
    } finally {
      refreshing = null;
    }
  }
  return {
    configured,
    async status() {
      if (!configured)
        return { state: 'not-authorized', scope: CALENDAR_SCOPE, message: 'Google Calendar sign-in is disabled until the owner approves it.' };
      const saved = cache ? true : !!(await store.read().catch(() => null));
      return saved
        ? { state: 'connected', scope: CALENDAR_SCOPE }
        : { state: 'not-authorized', scope: CALENDAR_SCOPE, message: 'Google Calendar is not connected. Connect it explicitly.' };
    },
    begin() {
      if (!configured) throw new Error('Google Calendar sign-in is disabled until the owner approves it.');
      for (const [k, v] of pending) if (v.expires < now()) pending.delete(k);
      if (pending.size >= 4) throw new Error('Too many pending Calendar sign-ins. Finish or wait for one.');
      const state = randomBytes(32).toString('base64url'),
        verifier = randomBytes(48).toString('base64url');
      pending.set(state, { verifier, expires: now() + 300000, version: epoch });
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirect,
        response_type: 'code',
        scope: CALENDAR_SCOPE,
        state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        access_type: 'offline',
        prompt: 'consent',
      }).toString();
      return { authorizationUrl: url.toString(), scope: CALENDAR_SCOPE };
    },
    // Google redirects the user's browser here; checked by one-use state, PKCE,
    // exact loopback Host and loopback peer instead of ARC's control token.
    async callback(req, res) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      try {
        if (
          req.method !== 'GET' ||
          req.headers.host !== `127.0.0.1:${port}` ||
          !['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
          (req.url ?? '').length > 6000
        )
          throw new Error('Invalid callback.');
        const url = new URL(req.url, redirect);
        if (url.pathname !== CALLBACK_PATH) throw new Error('Invalid callback.');
        const state = url.searchParams.get('state'),
          p = pending.get(state);
        if (!configured || !p || p.used || p.expires < now()) throw new Error('Expired Calendar authorization.');
        p.used = true;
        pending.delete(state);
        const code = url.searchParams.get('code');
        if (url.searchParams.has('error') || !code || code.length > 2048) throw new Error('Declined.');
        const response = await request(TOKEN, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            ...(clientSecret ? { client_secret: clientSecret } : {}),
            code,
            code_verifier: p.verifier,
            redirect_uri: redirect,
            grant_type: 'authorization_code',
          }),
        });
        if (!response.ok) throw new Error('Exchange failed.');
        const value = validateTokens(await response.json());
        if (lifecycle.signal.aborted || p.version !== epoch) throw new Error('Authorization ended.');
        await saveTokens({ refreshToken: value.refreshToken, scope: value.scope }, p.version);
        cache = value;
        res.writeHead(200);
        res.end('Read-only Google Calendar connected to ARC. You can close this tab.');
      } catch {
        res.writeHead(400);
        res.end('Calendar sign-in failed or expired. Return to ARC and connect again explicitly.');
      }
    },
    async listEvents(date, timeZone, signal = AbortSignal.timeout(20000)) {
      const version = epoch;
      if (!configured) throw Object.assign(new Error('Google Calendar is not connected.'), { code: 'not-authorized' });
      if (!validDate(date) || !validZone(timeZone)) throw new Error('Invalid Calendar date or time zone.');
      const [t0, t1] = dayWindow(date, timeZone);
      const all = [];
      let page = '';
      for (let i = 0; i < 4; i++) {
        let c = await credentials(signal);
        const url = new URL(EVENTS);
        url.search = new URLSearchParams({
          timeMin: new Date(t0).toISOString(),
          timeMax: new Date(t1).toISOString(),
          timeZone,
          singleEvents: 'true',
          orderBy: 'startTime',
          maxResults: '96',
          fields: 'items(id,summary,start,end,status,transparency),nextPageToken',
          ...(page ? { pageToken: page } : {}),
        }).toString();
        const read = () => request(url.toString(), { headers: { Authorization: 'Bearer ' + c.accessToken }, signal });
        let response = await read();
        if (response.status === 401) {
          c = await credentials(signal, true);
          response = await read();
        }
        for (let retry = 0; retry < 2 && [429, 500, 502, 503, 504].includes(response.status); retry++) {
          const after = Number(response.headers.get('retry-after'));
          await wait(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 4000) : 500 * 2 ** retry, signal);
          if (version !== epoch) throw new Error('Calendar was disconnected.');
          response = await read();
        }
        if (response.status === 429)
          throw Object.assign(new Error('Google Calendar is rate limiting requests. Try again shortly.'), { code: 'rate-limited' });
        if (!response.ok) throw Object.assign(new Error('Google Calendar is unavailable. No free time was assumed.'), { code: 'unavailable' });
        const data = await response.json();
        if (version !== epoch) throw new Error('Calendar was disconnected.');
        if (!Array.isArray(data.items) || all.length + data.items.length > 96)
          throw new Error('Calendar exceeds the bounded event limit for one day.');
        all.push(...data.items);
        page = data.nextPageToken ?? '';
        if (!page) return googleEvents(all);
      }
      throw new Error('Calendar pagination exceeded the limit for one day.');
    },
    async disconnect() {
      const refreshInFlight = !!refreshing;
      epoch++;
      for (const p of pending.values()) p.used = true;
      pending.clear();
      const saved = cache ?? (await store.read().catch(() => null));
      cache = null;
      await serialize(() => store.remove());
      let revoked = !saved;
      try {
        if (saved) {
          const r = await request(REVOKE, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: saved.refreshToken }),
          });
          revoked = r.ok && !refreshInFlight;
        }
      } catch {
        revoked = false;
      }
      return {
        disconnected: true,
        revoked,
        message: revoked
          ? 'Google Calendar disconnected and access revoked.'
          : 'Local Calendar credentials removed; Google revocation could not be confirmed. Review your Google account permissions.',
      };
    },
    close() {
      lifecycle.abort();
      pending.clear();
      cache = null;
    },
  };
}
