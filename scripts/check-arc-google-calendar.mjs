// ARC's Google Calendar connector with simulated Google endpoints only.
// No Google page is opened, no account is used, no real token exists.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGoogleCalendar, CALENDAR_SCOPE, CALLBACK_PATH } from '../arc/connectors/google-calendar.mjs';
import { createArcService } from '../arc/service.mjs';
import { dayWindow } from '../arc/core/time.mjs';
import { freePort } from './test-loopback.mjs';
import { fixtureModel } from './arc-fixture-model.mjs';

const CLIENT = 'synthetic.apps.googleusercontent.com';
let mode = 'normal',
  pages = [],
  refreshes = 0,
  exchanges = 0,
  lastEventsUrl = null,
  clock = Date.parse('2026-11-04T03:30:00Z');
const waits = [],
  revokes = [];
const fake = async (url, init = {}) => {
  if (url === 'https://oauth2.googleapis.com/token') {
    const body = new URLSearchParams(init.body);
    assert.equal(body.get('client_id'), CLIENT);
    if (body.get('grant_type') === 'authorization_code') {
      exchanges++;
      assert(body.get('code_verifier').length >= 43, 'PKCE verifier sent');
      assert.match(body.get('redirect_uri'), new RegExp(`^http://127\\.0\\.0\\.1:\\d+${CALLBACK_PATH}$`));
    } else {
      assert.equal(body.get('grant_type'), 'refresh_token');
      refreshes++;
      if (mode === 'revoked') return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    return Response.json({
      access_token: 'synthetic-access-' + (exchanges + refreshes),
      ...(body.get('grant_type') === 'authorization_code' ? { refresh_token: 'synthetic-refresh' } : {}),
      expires_in: 3600,
      token_type: 'Bearer',
      scope: mode === 'broad' ? CALENDAR_SCOPE + ' https://www.googleapis.com/auth/calendar' : CALENDAR_SCOPE,
    });
  }
  if (url === 'https://oauth2.googleapis.com/revoke') {
    revokes.push(new URLSearchParams(init.body).get('token'));
    return new Response(null, { status: 200 });
  }
  assert(url.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events'), 'primary calendar only: ' + url);
  assert(!init.method || init.method === 'GET', 'read-only');
  assert.match(init.headers.Authorization, /^Bearer synthetic-access-/);
  lastEventsUrl = new URL(url);
  const next = pages.shift();
  if (typeof next === 'number') return new Response('{}', { status: next, headers: next === 429 ? { 'retry-after': '1' } : {} });
  return Response.json(next ?? { items: [] });
};
const memStore = () => {
  let v = null;
  return { read: async () => structuredClone(v), write: async (x) => (v = structuredClone(x)), remove: async () => (v = null), peek: () => v };
};
const call = async (g, url, { host, ip = '127.0.0.1' } = {}) => {
  const out = { status: 0, text: '' };
  await g.callback(
    { url, method: 'GET', headers: { host }, socket: { remoteAddress: ip } },
    { setHeader() {}, writeHead: (n) => (out.status = n), end: (t) => (out.text = t) },
  );
  return out;
};

// ---- Disabled by default --------------------------------------------------------
{
  const g = createGoogleCalendar({ port: 43199, store: memStore(), fetchImpl: () => assert.fail('no network while disabled') });
  assert.equal((await g.status()).state, 'not-authorized');
  assert.match((await g.status()).message, /disabled until the owner approves/);
  assert.throws(() => g.begin(), /disabled/);
  await assert.rejects(g.listEvents('2026-11-04', 'Asia/Kolkata'), /not connected/);
  assert.equal(createGoogleCalendar({ enabled: true, clientId: 'not-a-google-client', port: 1, store: memStore() }).configured, false);
}

// ---- Enabled with synthetic Google -----------------------------------------------
const port = 43199,
  host = `127.0.0.1:${port}`;
const store = memStore();
let g = createGoogleCalendar({ enabled: true, clientId: CLIENT, port, store, fetchImpl: fake, now: () => clock, wait: async (ms) => waits.push(ms) });
const begin = g.begin();
const auth = new URL(begin.authorizationUrl);
assert.equal(auth.origin + auth.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
assert.equal(auth.searchParams.get('scope'), CALENDAR_SCOPE, 'exactly one read-only scope');
assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
assert.equal(auth.searchParams.get('access_type'), 'offline');
assert.equal(auth.searchParams.get('redirect_uri'), `http://${host}${CALLBACK_PATH}`);
assert(!/gmail|drive|contacts|calendar(?!\.events\.readonly)/i.test(auth.searchParams.get('scope').replace('https://www.googleapis.com/auth/', '')));
const state = auth.searchParams.get('state');
const good = `${CALLBACK_PATH}?state=${state}&code=synthetic-code`;
assert.equal((await call(g, `${CALLBACK_PATH}?state=wrong&code=x`, { host })).status, 400, 'unknown state');
assert.equal((await call(g, good, { host: 'evil.example' })).status, 400, 'wrong Host');
assert.equal((await call(g, good, { host, ip: '192.0.2.9' })).status, 400, 'non-loopback peer');
const ok = await call(g, good, { host });
assert.equal(ok.status, 200);
assert.match(ok.text, /Read-only Google Calendar connected to ARC/);
assert.equal((await call(g, good, { host })).status, 400, 'callback is one-use');
assert.deepEqual(Object.keys(store.peek()).sort(), ['refreshToken', 'scope'], 'only the refresh token and scope are stored');
assert.equal((await g.status()).state, 'connected');

// Broader scope from Google is refused and nothing is stored.
{
  const s2 = memStore();
  const g2 = createGoogleCalendar({ enabled: true, clientId: CLIENT, port, store: s2, fetchImpl: fake });
  mode = 'broad';
  const st = new URL(g2.begin().authorizationUrl).searchParams.get('state');
  assert.equal((await call(g2, `${CALLBACK_PATH}?state=${st}&code=c`, { host })).status, 400);
  assert.equal(s2.peek(), null);
  mode = 'normal';
  // Declined consent.
  const st2 = new URL(g2.begin().authorizationUrl).searchParams.get('state');
  assert.equal((await call(g2, `${CALLBACK_PATH}?state=${st2}&error=access_denied`, { host })).status, 400);
  g2.close();
}

// Day windows in the requested zone, fields, pagination, recurrence, cancelled, free.
pages = [
  {
    items: [
      { id: 'r_1', summary: 'Standup', start: { dateTime: '2026-11-04T10:00:00+05:30' }, end: { dateTime: '2026-11-04T10:15:00+05:30' } },
      { id: 'gone', status: 'cancelled' },
      { id: 'free', summary: 'Optional', transparency: 'transparent', start: { dateTime: '2026-11-04T12:00:00+05:30' }, end: { dateTime: '2026-11-04T13:00:00+05:30' } },
    ],
    nextPageToken: 'p2',
  },
  { items: [{ id: 'all', summary: 'Holiday', start: { date: '2026-11-04' }, end: { date: '2026-11-05' } }] },
];
const events = await g.listEvents('2026-11-04', 'Asia/Kolkata');
assert.deepEqual(events.map((e) => e.id), ['r_1', 'free', 'all']);
assert.equal(events.find((e) => e.id === 'free').busy, false);
assert.equal(events.find((e) => e.id === 'all').allDay, true);
assert.equal(lastEventsUrl.searchParams.get('timeZone'), 'Asia/Kolkata');
assert.equal(lastEventsUrl.searchParams.get('singleEvents'), 'true');
assert(!/description|attendees/.test(lastEventsUrl.searchParams.get('fields')));
pages = [{ items: [] }];
await g.listEvents('2026-03-08', 'America/New_York');
const [n0] = dayWindow('2026-03-08', 'America/New_York');
assert.equal(lastEventsUrl.searchParams.get('timeMin'), new Date(n0).toISOString());
assert.equal((Date.parse(lastEventsUrl.searchParams.get('timeMax')) - Date.parse(lastEventsUrl.searchParams.get('timeMin'))) / 3600000, 23, 'DST day is 23 hours');
await assert.rejects(g.listEvents('2026-11-04', 'Mars/Olympus'), /Invalid/);

// Expired access token refreshes; 401 forces one refresh; bounded retry; rate limit.
const before = refreshes;
clock += 2 * 3600000;
pages = [{ items: [] }];
await g.listEvents('2026-11-04', 'Asia/Kolkata');
assert.equal(refreshes, before + 1, 'refresh after expiry');
pages = [401, { items: [] }];
await g.listEvents('2026-11-04', 'Asia/Kolkata');
assert.equal(refreshes, before + 2, '401 forces one refresh');
pages = [429, { items: [] }];
waits.length = 0;
await g.listEvents('2026-11-04', 'Asia/Kolkata');
assert.deepEqual(waits, [1000]);
pages = [429, 429, 429];
await assert.rejects(g.listEvents('2026-11-04', 'Asia/Kolkata'), (e) => e.code === 'rate-limited');
pages = [{ items: [{ id: 'naive', summary: 'x', start: { dateTime: '2026-11-04T10:00:00' }, end: { dateTime: '2026-11-04T11:00:00' } }] }];
await assert.rejects(g.listEvents('2026-11-04', 'Asia/Kolkata'), /unsupported dates/);
pages = Array.from({ length: 5 }, () => ({ items: [], nextPageToken: 'more' }));
await assert.rejects(g.listEvents('2026-11-04', 'Asia/Kolkata'), /pagination/);

// Restart: a new instance with the same store reconnects by refreshing.
g.close();
g = createGoogleCalendar({ enabled: true, clientId: CLIENT, port, store, fetchImpl: fake, now: () => clock, wait: async () => {} });
assert.equal((await g.status()).state, 'connected');
pages = [{ items: [] }];
const r0 = refreshes;
await g.listEvents('2026-11-04', 'Asia/Kolkata');
assert.equal(refreshes, r0 + 1, 'no access token survives a restart; refresh token does');

// Revoked at Google: credentials removed, honest error.
mode = 'revoked';
g.close();
g = createGoogleCalendar({ enabled: true, clientId: CLIENT, port, store, fetchImpl: fake, now: () => clock });
await assert.rejects(g.listEvents('2026-11-04', 'Asia/Kolkata'), (e) => e.code === 'not-authorized');
assert.equal(store.peek(), null);
mode = 'normal';

// Disconnect: remote revoke, local removal, no further refresh, pending sign-in voided.
{
  const st = new URL(g.begin().authorizationUrl).searchParams.get('state');
  await call(g, `${CALLBACK_PATH}?state=${st}&code=c2`, { host });
  const pendingState = new URL(g.begin().authorizationUrl).searchParams.get('state');
  const d = await g.disconnect();
  assert.equal(d.revoked, true);
  assert.equal(revokes.at(-1), 'synthetic-refresh');
  assert.equal(store.peek(), null);
  const rr = refreshes;
  await assert.rejects(g.listEvents('2026-11-04', 'Asia/Kolkata'), (e) => e.code === 'not-authorized');
  assert.equal(refreshes, rr, 'no refresh after disconnect');
  assert.equal((await call(g, `${CALLBACK_PATH}?state=${pendingState}&code=late`, { host })).status, 400, 'sign-in started before disconnect cannot complete');
  assert.equal(store.peek(), null);
}
g.close();

// ---- Inside the ARC service ------------------------------------------------------
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-gcal-'));
const sport = await freePort();
const service = await createArcService({
  dataDir,
  port: sport,
  model: fixtureModel(),
  googleOptions: { enabled: true, clientId: CLIENT, fetchImpl: fake },
  // The synthetic events are on 2026-11-04: use the test clock, not today's date.
  now: () => clock,
});
await service.listen();
const control = JSON.parse(fs.readFileSync(path.join(dataDir, 'control.json'), 'utf8'));
const arc = async (method, route, body) =>
  (await fetch(`http://127.0.0.1:${sport}${route}`, {
    method,
    headers: { Authorization: `Bearer ${control.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })).json();
try {
  assert.equal((await arc('GET', '/v1/status')).connectors['google-calendar'].state, 'not-authorized');
  const { authorizationUrl } = await arc('POST', '/v1/connectors/google-calendar/connect');
  const st = new URL(authorizationUrl).searchParams.get('state');
  assert.equal(new URL(authorizationUrl).searchParams.get('redirect_uri'), `http://127.0.0.1:${sport}${CALLBACK_PATH}`);
  // The browser redirect has no control token; only the callback path accepts that.
  assert.equal((await fetch(`http://127.0.0.1:${sport}/v1/status`)).status, 403);
  const cb = await fetch(`http://127.0.0.1:${sport}${CALLBACK_PATH}?state=${st}&code=svc`);
  assert.equal(cb.status, 200);
  assert.equal((await arc('GET', '/v1/status')).connectors['google-calendar'].state, 'connected');
  assert.equal((await arc('GET', '/v1/status')).connectors.grove.state, 'not-connected', 'independent of Grove');
  pages = [{ items: [{ id: 'e1', summary: 'Synthetic seminar', start: { dateTime: '2026-11-04T10:30:00+05:30' }, end: { dateTime: '2026-11-04T11:30:00+05:30' } }] }];
  assert.match((await arc('POST', '/v1/message', { text: 'show my calendar for 2026-11-04' })).reply, /Synthetic seminar/);
  pages = [{ items: [{ id: 'e1', summary: 'Synthetic seminar', start: { dateTime: '2026-11-04T10:30:00+05:30' }, end: { dateTime: '2026-11-04T11:30:00+05:30' } }] }];
  const brief = await arc('POST', '/v1/message', { text: '/today' });
  assert.match(brief.reply, /Calendar: /);
  assert.match(brief.reply, /Not included: Grove tasks \(not connected\)/);
  assert(!/Google Calendar \(/.test(brief.reply), 'Calendar included');
  // Credentials at rest are DPAPI-protected on Windows; never in the audit log.
  const credDir = path.join(dataDir, 'credentials');
  const raw = fs.readdirSync(credDir).map((f) => fs.readFileSync(path.join(credDir, f)).toString('latin1')).join('');
  if (process.platform === 'win32') assert(!raw.includes('synthetic-refresh'));
  assert(!fs.readFileSync(path.join(dataDir, 'audit.jsonl'), 'utf8').includes('synthetic-'));
  const d = await arc('DELETE', '/v1/connectors/google-calendar');
  assert.equal(d.disconnected, true);
  assert.equal((await arc('GET', '/v1/status')).connectors['google-calendar'].state, 'not-authorized');
} finally {
  await service.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
// Disabled service refuses to start a sign-in.
{
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-gcal-off-'));
  const p2 = await freePort();
  const off = await createArcService({ dataDir: dir2, port: p2, model: fixtureModel(), googleOptions: { enabled: false } });
  await off.listen();
  const c2 = JSON.parse(fs.readFileSync(path.join(dir2, 'control.json'), 'utf8'));
  const r = await fetch(`http://127.0.0.1:${p2}/v1/connectors/google-calendar/connect`, { method: 'POST', headers: { Authorization: `Bearer ${c2.token}` } });
  assert.equal(r.status, 409);
  await off.close();
  fs.rmSync(dir2, { recursive: true, force: true });
}
console.log('PASS: ARC Google Calendar connector — disabled by default; exact read-only scope, PKCE S256, one-use state, loopback Host/peer callback; broader scope and declined consent refused; only refresh token stored (DPAPI in ARC); zone day windows incl. 23-hour DST day; pagination, recurrence, cancelled, transparent, all-day; refresh on expiry and 401; bounded retry and rate limit; restart reconnects; revoked grant removed; disconnect revokes and stops refresh and voids pending sign-in; callback is the only tokenless route; briefing includes Calendar; independent of Grove. All Google endpoints simulated.');
