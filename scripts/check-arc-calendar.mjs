// Google endpoints are entirely simulated. No authorization page/account is opened.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  createArcCalendar,
  createCalendarStore,
  CALENDAR_SCOPE,
  googleCalendarRecords,
} from './arc-calendar.mjs';
const records = new Map(),
  calls = [];
let now = Date.now(),
  mode = 'normal',
  refreshes = 0;
const store = {
  read: async (a) => records.get(a) ?? null,
  write: async (a, v) => records.set(a, structuredClone(v)),
  remove: async (a) => records.delete(a),
  close() {},
};
const fake = async (url, init = {}) => {
  calls.push({ url, method: init.method ?? 'GET' });
  if (url === 'https://oauth2.googleapis.com/token') {
    const body = new URLSearchParams(init.body);
    assert.equal(body.get('client_id'), 'synthetic.apps.googleusercontent.com');
    if (body.get('grant_type') === 'authorization_code') {
      assert(body.get('code_verifier').length >= 43);
      assert.equal(
        body.get('redirect_uri'),
        'http://127.0.0.1:43187/arc/calendar/oauth/callback',
      );
    } else {
      assert.equal(body.get('grant_type'), 'refresh_token');
      refreshes++;
      if (mode === 'revoked')
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    return Response.json({
      access_token: 'synthetic-access',
      refresh_token: 'synthetic-refresh',
      expires_in: 3600,
      token_type: 'Bearer',
      scope:
        mode === 'broad'
          ? CALENDAR_SCOPE + ' https://www.googleapis.com/auth/calendar'
          : CALENDAR_SCOPE,
    });
  }
  if (
    url.startsWith(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    )
  ) {
    assert.equal(init.headers.Authorization, 'Bearer synthetic-access');
    const u = new URL(url);
    assert.equal(u.searchParams.get('singleEvents'), 'true');
    assert(!u.searchParams.get('fields').includes('description'));
    assert.equal(u.searchParams.get('maxResults'), '96');
    return Response.json({
      items: [
        {
          id: 'event-1',
          summary: 'Synthetic authorized calendar fixture',
          start: { dateTime: '2026-11-04T10:00:00+05:30' },
          end: { dateTime: '2026-11-04T11:00:00+05:30' },
        },
        { id: 'cancelled', status: 'cancelled' },
      ],
    });
  }
  if (url === 'https://oauth2.googleapis.com/revoke') {
    if (mode === 'offline') throw Error('Synthetic revocation outage');
    return new Response(null, { status: 200 });
  }
  throw Error('Unexpected outbound endpoint');
};
const disabled = createArcCalendar({
  fetchImpl: () => {
    throw Error('OAuth must remain disabled');
  },
});
assert.equal((await disabled.connection()).enabled, false);
await assert.rejects(disabled.begin('grove:a', 't'), /disabled/);
disabled.close();
const calendar = createArcCalendar({
  enabled: true,
  clientId: 'synthetic.apps.googleusercontent.com',
  port: 43187,
  store,
  fetchImpl: fake,
  now: () => now,
});
const callback = async (
  url,
  { host = '127.0.0.1:43187', ip = '127.0.0.1' } = {},
) => {
  const result = { status: 0, text: '' },
    res = {
      setHeader() {},
      writeHead(n) {
        result.status = n;
      },
      end(s) {
        result.text = s;
      },
    };
  await calendar.callback(
    { url, method: 'GET', headers: { host }, socket: { remoteAddress: ip } },
    res,
  );
  return result;
};
try {
  const begin = await calendar.begin('grove:a', 'session-a'),
    url = new URL(begin.authorizationUrl);
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('scope'), CALENDAR_SCOPE);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert(!begin.authorizationUrl.includes('gmail'));
  assert(!begin.authorizationUrl.includes('drive'));
  assert.equal(
    (await callback('/arc/calendar/oauth/callback?state=wrong&code=fixture'))
      .status,
    400,
  );
  const query =
    '/arc/calendar/oauth/callback?state=' +
    url.searchParams.get('state') +
    '&code=fixture';
  assert.equal((await callback(query, { host: 'evil.test' })).status, 400);
  assert.equal((await callback(query, { ip: '192.0.2.2' })).status, 400);
  assert.equal((await callback(query)).status, 200);
  assert.equal(
    (await callback(query)).status,
    400,
    'OAuth callbacks are one-use',
  );
  assert.equal((await calendar.connection('grove:a')).connected, true);
  assert.equal((await calendar.connection('grove:b')).connected, false);
  assert(
    !Object.hasOwn(records.get('grove:a'), 'accessToken'),
    'Only encrypted refresh credentials are persisted',
  );
  const events = await calendar.events(
    'grove:a',
    '2026-11-04',
    new AbortController().signal,
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].source, 'google');
  await assert.rejects(
    calendar.events('grove:b', '2026-11-04', new AbortController().signal),
    /not connected/,
  );
  now += 3700000;
  await calendar.events('grove:a', '2026-11-04', new AbortController().signal);
  assert.equal(refreshes, 1);
  const pending = await calendar.begin('grove:b', 'session-b');
  calendar.revokeSession('session-b');
  assert.equal(
    (
      await callback(
        '/arc/calendar/oauth/callback?state=' +
          new URL(pending.authorizationUrl).searchParams.get('state') +
          '&code=fixture',
      )
    ).status,
    400,
  );
  mode = 'broad';
  const broad = await calendar.begin('grove:b', 'session-b');
  assert.equal(
    (
      await callback(
        '/arc/calendar/oauth/callback?state=' +
          new URL(broad.authorizationUrl).searchParams.get('state') +
          '&code=fixture',
      )
    ).status,
    400,
  );
  assert(!records.has('grove:b'));
  mode = 'revoked';
  now += 3700000;
  await assert.rejects(
    calendar.events('grove:a', '2026-11-04', new AbortController().signal),
    /revoked/,
  );
  assert(!records.has('grove:a'));
  mode = 'normal';
  const again = await calendar.begin('grove:a', 'session-a');
  await callback(
    '/arc/calendar/oauth/callback?state=' +
      new URL(again.authorizationUrl).searchParams.get('state') +
      '&code=fixture',
  );
  mode = 'offline';
  const disconnected = await calendar.disconnect('grove:a');
  assert.equal(disconnected.disconnected, true);
  assert.equal(disconnected.revoked, false);
  assert(!records.has('grove:a'));
  assert.throws(
    () =>
      googleCalendarRecords([
        { id: 'invalid', start: { dateTime: 'bad' }, end: { dateTime: 'bad' } },
      ]),
    /unsupported/,
  );
  assert.equal(
    googleCalendarRecords([
      {
        id: 'day',
        summary: 'All day',
        start: { date: '2026-11-04' },
        end: { date: '2026-11-05' },
      },
    ])[0].allDay,
    true,
  );
} finally {
  calendar.close();
}

// A disconnected account must not be resurrected by an in-flight refresh.
{
  const durable = new Map([
    [
      'grove:race',
      { refreshToken: 'synthetic-race-refresh', scope: CALENDAR_SCOPE },
    ],
  ]);
  let release, started;
  const gate = new Promise((r) => {
      release = r;
    }),
    begin = new Promise((r) => {
      started = r;
    });
  const race = createArcCalendar({
    enabled: true,
    clientId: 'synthetic.apps.googleusercontent.com',
    store: {
      read: async (a) => durable.get(a) || null,
      write: async (a, v) => durable.set(a, v),
      remove: async (a) => durable.delete(a),
      close() {},
    },
    fetchImpl: async (url) => {
      if (url === 'https://oauth2.googleapis.com/revoke')
        return new Response(null, { status: 200 });
      assert.equal(url, 'https://oauth2.googleapis.com/token');
      started();
      await gate;
      return Response.json({
        access_token: 'synthetic-late',
        refresh_token: 'synthetic-rotated',
        expires_in: 3600,
        scope: CALENDAR_SCOPE,
        token_type: 'Bearer',
      });
    },
  });
  const read = race.events(
    'grove:race',
    '2026-11-04',
    new AbortController().signal,
  );
  const failed = assert.rejects(read, /authorization ended/);
  await begin;
  const removed = await race.disconnect('grove:race');
  assert.equal(
    removed.revoked,
    false,
    'in-flight revocation is reported as uncertain',
  );
  release();
  await failed;
  assert(!durable.has('grove:race'));
  assert.equal((await race.connection('grove:race')).connected, false);
  race.close();
}
// Restart preserves only scoped refresh credentials and revalidates them.
{
  mode = 'normal';
  records.set('grove:restart', {
    refreshToken: 'synthetic-refresh',
    scope: CALENDAR_SCOPE,
  });
  const fresh = createArcCalendar({
    enabled: true,
    clientId: 'synthetic.apps.googleusercontent.com',
    store,
    fetchImpl: fake,
    now: () => now,
  });
  assert.equal((await fresh.connection('grove:restart')).saved, true);
  assert.equal(
    (
      await fresh.events(
        'grove:restart',
        '2026-11-04',
        new AbortController().signal,
      )
    ).length,
    1,
  );
  assert.equal((await fresh.connection('grove:restart')).connected, true);
  await fresh.disconnect('grove:restart');
  assert(!records.has('grove:restart'));
  fresh.close();
}
// Real Windows credential protection, with synthetic token values in a private test directory.
if (process.platform === 'win32') {
  const directory = fs.mkdtempSync(path.resolve('work/arc-dpapi-'));
  const ps = `$ErrorActionPreference='Stop';Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1');$d='${directory.replaceAll("'", "''")}';$a=Get-Acl -LiteralPath $d;$a.SetAccessRuleProtection($true,$false);foreach($r in @($a.Access)){[void]$a.RemoveAccessRuleSpecific($r)};$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;$i=[Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit';$p=[Security.AccessControl.PropagationFlags]::None;$allow=[Security.AccessControl.AccessControlType]::Allow;$a.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl',$i,$p,$allow)));$a.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier('S-1-5-18')),'FullControl',$i,$p,$allow)));Set-Acl -LiteralPath $d -AclObject $a`;
  const acl = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', ps],
    { windowsHide: true, encoding: 'utf8' },
  );
  assert.equal(acl.status, 0, 'Private test ACL setup');
  const protectedStore = createCalendarStore(directory),
    fixture = {
      refreshToken: 'synthetic-private-refresh-only',
      scope: CALENDAR_SCOPE,
    };
  try {
    await protectedStore.write('grove:a', fixture);
    assert.deepEqual(await protectedStore.read('grove:a'), fixture);
    assert.equal(await protectedStore.read('grove:b'), null);
    const bytes = fs.readFileSync(
      path.join(directory, fs.readdirSync(directory)[0]),
      'utf8',
    );
    assert(!bytes.includes('synthetic-private-refresh-only'));
    await protectedStore.remove('grove:a');
    assert.equal(await protectedStore.read('grove:a'), null);
  } finally {
    protectedStore.close();
  }
}
console.log(
  'PASS: disabled real OAuth, exact read-only scope, loopback/state/PKCE/one-use callback, account separation, refresh/revocation and truthful offline failures, calendar dates, and Windows DPAPI private-store round trip. All Google requests were fixtures.',
);
