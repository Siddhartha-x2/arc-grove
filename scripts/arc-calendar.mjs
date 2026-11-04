import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import {
  validArcCalendar,
  arcDate,
  arcDayWindow,
  ARC_PLANNER_ZONE,
} from '../lib/arc-contract.ts';
import { setTimeout as delay } from 'node:timers/promises';
export const CALENDAR_SCOPE =
  'https://www.googleapis.com/auth/calendar.events.readonly';
const TOKEN = 'https://oauth2.googleapis.com/token',
  REVOKE = 'https://oauth2.googleapis.com/revoke';
const scopeOK = (scope) =>
  typeof scope === 'string' &&
  scope.split(/\s+/).filter(Boolean).length === 1 &&
  scope === CALENDAR_SCOPE;
export function createCalendarStore(dataDir) {
  const file = (account) =>
    path.join(
      dataDir,
      'arc-calendar-' +
        createHash('sha256').update(account).digest('hex') +
        '.dpapi',
    );
  const children = new Set();
  const crypt = (operation, value) =>
    new Promise((resolve, reject) => {
      if (process.platform !== 'win32' || !dataDir || !path.isAbsolute(dataDir))
        return reject(
          new Error('Windows private credential storage is unavailable.'),
        );
      const env = {
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        USERPROFILE: process.env.USERPROFILE,
      };
      const child = spawn(
        path.join(
          process.env.SystemRoot,
          'System32/WindowsPowerShell/v1.0/powershell.exe',
        ),
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-WindowStyle',
          'Hidden',
          '-File',
          fileURLToPath(new URL('./calendar-secrets.ps1', import.meta.url)),
        ],
        {
          windowsHide: true,
          shell: false,
          stdio: ['pipe', 'pipe', 'ignore'],
          env,
        },
      );
      children.add(child);
      let output = '';
      const timer = setTimeout(() => child.kill(), 5000);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (s) => {
        output += s;
        if (output.length > 64000) child.kill();
      });
      child.once('error', () => {});
      child.stdin.on('error', () => {});
      child.once('close', (code) => {
        children.delete(child);
        clearTimeout(timer);
        if (code !== 0 || !output || !/^[\w+/=\r\n]+$/.test(output))
          reject(new Error('Windows credential protection failed.'));
        else resolve(output);
      });
      child.stdin.end(JSON.stringify({ operation, value, directory: dataDir }));
    });
  return {
    async read(account) {
      try {
        return JSON.parse(
          Buffer.from(
            await crypt('unprotect', await fs.readFile(file(account), 'utf8')),
            'base64',
          ).toString('utf8'),
        );
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw new Error(
          'Saved Calendar credentials are unavailable; reconnect explicitly.',
        );
      }
    },
    async write(account, value) {
      const encrypted = await crypt(
        'protect',
        Buffer.from(JSON.stringify(value)).toString('base64'),
      );
      const target = file(account),
        temporary = target + '.' + randomBytes(6).toString('hex') + '.tmp';
      await fs.writeFile(temporary, encrypted, { mode: 0o600, flag: 'wx' });
      await fs.rename(temporary, target);
    },
    async remove(account) {
      await fs.unlink(file(account)).catch((e) => {
        if (e.code !== 'ENOENT') throw e;
      });
    },
    close() {
      for (const child of children) child.kill();
    },
  };
}
export function googleCalendarRecords(items) {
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
  if (!validArcCalendar(events))
    throw new Error(
      'Calendar returned unsupported dates or excessive events. Free time was not inferred.',
    );
  return events;
}
export function createArcCalendar({
  enabled = false,
  clientId = '',
  clientSecret = '',
  port = 43177,
  store,
  fetchImpl = fetch,
  now = Date.now,
  wait = (ms, signal) => delay(ms, undefined, { signal }),
} = {}) {
  const pending = new Map(),
    cache = new Map(),
    connected = new Set(),
    refreshing = new Map();
  const lifecycle = new AbortController();
  const epochs = new Map(),
    writes = new Map();
  const epoch = (a) => epochs.get(a) ?? 0;
  const serialize = async (a, operation) => {
    const next = (writes.get(a) ?? Promise.resolve())
      .catch(() => {})
      .then(operation);
    writes.set(a, next);
    try {
      return await next;
    } finally {
      if (writes.get(a) === next) writes.delete(a);
    }
  };
  const saveTokens = (a, value, version, allowed = () => true) =>
    serialize(a, async () => {
      if (epoch(a) !== version || lifecycle.signal.aborted || !allowed())
        throw new Error('Calendar authorization ended.');
      await store.write(a, value);
      if (epoch(a) !== version || lifecycle.signal.aborted || !allowed()) {
        await store.remove(a);
        throw new Error('Calendar authorization ended.');
      }
    });
  const redirect = `http://127.0.0.1:${port}/arc/calendar/oauth/callback`;
  const configured =
    enabled &&
    /^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId) &&
    !!store;
  const request = async (url, init = {}) =>
    fetchImpl(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.any([
        lifecycle.signal,
        init.signal ?? AbortSignal.timeout(10000),
      ]),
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
      throw new Error(
        'Google returned invalid or excessive permissions. Credentials were not accepted.',
      );
    const refresh = data.refresh_token ?? old?.refreshToken;
    if (typeof refresh !== 'string' || !refresh || refresh.length > 8192)
      throw new Error(
        'Offline Calendar consent is incomplete. Reconnect explicitly.',
      );
    return {
      accessToken: data.access_token,
      refreshToken: refresh,
      expiresAt: now() + data.expires_in * 1000,
      scope: CALENDAR_SCOPE,
    };
  };
  async function credentials(account, signal, force = false) {
    const version = epoch(account);
    const old = cache.get(account) ?? (await store.read(account));
    if (!old)
      throw new Error(
        'Google Calendar is not connected for this Grove account.',
      );
    if (!scopeOK(old.scope))
      throw new Error(
        'Stored Calendar permissions are not read-only. Reconnect with ARC.',
      );
    if (!force && old.accessToken && old.expiresAt > now() + 60000) {
      cache.set(account, old);
      connected.add(account);
      return old;
    }
    if (refreshing.has(account)) return refreshing.get(account);
    const promise = (async () => {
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
        cache.delete(account);
        connected.delete(account);
        if (response.status === 400 || response.status === 401)
          await store.remove(account);
        throw new Error(
          'Calendar access expired or was revoked. Reconnect explicitly.',
        );
      }
      const next = validateTokens(await response.json(), old);
      await saveTokens(
        account,
        {
          refreshToken: next.refreshToken,
          scope: next.scope,
        },
        version,
      );
      cache.set(account, next);
      connected.add(account);
      return next;
    })();
    refreshing.set(account, promise);
    try {
      return await promise;
    } finally {
      refreshing.delete(account);
    }
  }
  return {
    async connection(account) {
      let saved = false;
      if (configured && account && !connected.has(account))
        saved = !!(await store.read(account));
      return {
        enabled: !!configured,
        connected: !!account && connected.has(account),
        saved,
        scope: CALENDAR_SCOPE,
        status: !configured
          ? 'disabled: separate authorization approval and desktop OAuth configuration required'
          : account && connected.has(account)
            ? 'connected'
            : saved
              ? 'saved credentials; refresh not checked yet'
              : 'not connected for this Grove account',
      };
    },
    async begin(account, token) {
      if (!configured)
        throw new Error(
          'Real Google OAuth is disabled. Separate approval and desktop client configuration are required.',
        );
      const state = randomBytes(32).toString('base64url'),
        verifier = randomBytes(48).toString('base64url');
      for (const [key, value] of pending)
        if (value.expires < now()) pending.delete(key);
      for (const [key, value] of pending)
        if (value.token === token) {
          value.revoked = true;
          pending.delete(key);
        }
      if (pending.size >= 8)
        throw new Error(
          'Too many pending Calendar authorizations. Finish or cancel one first.',
        );
      pending.set(state, {
        account,
        token,
        verifier,
        expires: now() + 300000,
        version: epoch(account),
      });
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirect,
        response_type: 'code',
        scope: CALENDAR_SCOPE,
        state,
        code_challenge: createHash('sha256')
          .update(verifier)
          .digest('base64url'),
        code_challenge_method: 'S256',
        access_type: 'offline',
        prompt: 'consent',
      }).toString();
      return { authorizationUrl: url.toString(), scope: CALENDAR_SCOPE };
    },
    async callback(req, res) {
      if (!req.url?.startsWith('/arc/calendar/oauth/callback')) return false;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      try {
        if (
          req.method !== 'GET' ||
          req.headers.host !== `127.0.0.1:${port}` ||
          !['127.0.0.1', '::ffff:127.0.0.1'].includes(
            req.socket.remoteAddress,
          ) ||
          req.url.length > 6000
        )
          throw new Error('Invalid callback.');
        const url = new URL(req.url, redirect);
        if (url.pathname !== '/arc/calendar/oauth/callback')
          throw new Error('Invalid callback.');
        const state = url.searchParams.get('state'),
          p = pending.get(state);
        if (!configured || !p || p.used || p.expires < now())
          throw new Error('Expired Calendar authorization.');
        p.used = true;
        const code = url.searchParams.get('code');
        if (url.searchParams.has('error') || !code || code.length > 2048)
          throw new Error('Calendar authorization was declined.');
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
        if (!response.ok)
          throw new Error('Calendar authorization exchange failed.');
        const value = validateTokens(await response.json());
        if (
          p.revoked ||
          lifecycle.signal.aborted ||
          p.version !== epoch(p.account)
        )
          throw new Error('Authorization session ended.');
        await saveTokens(
          p.account,
          {
            refreshToken: value.refreshToken,
            scope: value.scope,
          },
          p.version,
          () => !p.revoked,
        );
        cache.set(p.account, value);
        connected.add(p.account);
        pending.delete(state);
        res.writeHead(200);
        res.end(
          'Read-only Google Calendar connected to your Grove account. Return to ARC.',
        );
      } catch {
        res.writeHead(400);
        res.end(
          'Calendar authorization failed or expired. Return to ARC and explicitly reconnect.',
        );
      }
      return true;
    },
    async events(account, date, signal, timeZone = ARC_PLANNER_ZONE) {
      const version = epoch(account);
      if (!configured || !arcDate(date) || timeZone !== ARC_PLANNER_ZONE)
        throw new Error(
          'Real Google Calendar is disabled. Select clearly labeled synthetic events or no external calendar.',
        );
      const all = [];
      let page = '';
      for (let i = 0; i < 4; i++) {
        let c = await credentials(account, signal);
        const url = new URL(
          'https://www.googleapis.com/calendar/v3/calendars/primary/events',
        );
        url.search = new URLSearchParams({
          // One local planner day in its IANA zone (23/24/25 hours across DST).
          timeMin: new Date(arcDayWindow(date, timeZone)[0]).toISOString(),
          timeMax: new Date(arcDayWindow(date, timeZone)[1]).toISOString(),
          timeZone,
          singleEvents: 'true',
          orderBy: 'startTime',
          maxResults: '96',
          fields:
            'items(id,summary,start,end,status,transparency),nextPageToken',
          ...(page ? { pageToken: page } : {}),
        }).toString();
        const read = () =>
          request(url.toString(), {
            headers: { Authorization: 'Bearer ' + c.accessToken },
            signal,
          });
        let response = await read();
        if (response.status === 401) {
          c = await credentials(account, signal, true);
          response = await read();
        }
        // Bounded retry for rate limits and transient Google errors; never unbounded.
        for (
          let retry = 0;
          retry < 2 && [429, 500, 502, 503, 504].includes(response.status);
          retry++
        ) {
          const after = Number(response.headers.get('retry-after'));
          await wait(
            Number.isFinite(after) && after > 0
              ? Math.min(after * 1000, 4000)
              : 500 * 2 ** retry,
            signal,
          );
          if (version !== epoch(account))
            throw new Error(
              'Calendar was disconnected. Prepare a fresh briefing.',
            );
          response = await read();
        }
        if (response.status === 429)
          throw new Error(
            'Google Calendar is rate limiting requests. No free time was assumed; try again shortly.',
          );
        if (!response.ok)
          throw new Error(
            'Calendar could not refresh. No free time was assumed.',
          );
        const data = await response.json();
        if (version !== epoch(account))
          throw new Error(
            'Calendar was disconnected. Prepare a fresh briefing.',
          );
        if (!Array.isArray(data.items) || all.length + data.items.length > 96)
          throw new Error(
            'Calendar exceeds this briefing’s bounded event limit.',
          );
        all.push(...data.items);
        page = data.nextPageToken ?? '';
        if (!page) return googleCalendarRecords(all);
      }
      throw new Error('Calendar pagination exceeded the briefing limit.');
    },
    async disconnect(account) {
      if (!configured) throw new Error('Google Calendar is disabled.');
      const refreshInFlight = refreshing.has(account);
      epochs.set(account, epoch(account) + 1);
      for (const [state, p] of pending)
        if (p.account === account) {
          p.revoked = true;
          pending.delete(state);
        }
      const saved = cache.get(account) ?? (await store.read(account));
      cache.delete(account);
      connected.delete(account);
      await serialize(account, () => store.remove(account));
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
      cache.delete(account);
      connected.delete(account);
      return {
        disconnected: true,
        revoked,
        message: revoked
          ? 'Calendar access revoked.'
          : 'Local credentials removed; remote revocation could not be confirmed. Review Google account permissions.',
      };
    },
    revokeSession(token) {
      for (const [state, p] of pending)
        if (p.token === token) {
          p.revoked = true;
          pending.delete(state);
        }
    },
    close() {
      lifecycle.abort();
      for (const p of pending.values()) p.revoked = true;
      pending.clear();
      cache.clear();
      connected.clear();
      store?.close();
    },
  };
}
