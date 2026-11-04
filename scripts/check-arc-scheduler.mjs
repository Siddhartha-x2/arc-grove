// ARC daily briefing scheduler: controllable clock, temporary profile, no Grove.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createScheduler } from '../arc/core/scheduler.mjs';
import { createSettings } from '../arc/core/settings.mjs';
import { createArcService } from '../arc/service.mjs';
import { freePort } from './test-loopback.mjs';
import { fixtureModel } from './arc-fixture-model.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-sched-'));
const settings = createSettings(dir);
const ist = (date, hh, mm) => Date.parse(`${date}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
let clock = ist('2026-11-04', 6, 0),
  runs = 0,
  fail = false;
const make = () =>
  createScheduler({
    dataDir: dir,
    settings: settings.get,
    now: () => clock,
    run: async () => {
      runs++;
      if (fail) throw new Error('model down');
      return `Briefing #${runs}`;
    },
  });
try {
  let s = make();
  assert.equal(await s.tick(), null, 'off by default');
  assert.throws(() => settings.set({ briefingTime: 2000 }), /not valid/);
  settings.set({ briefingTime: 7 * 60 + 30 });
  assert.equal(await s.tick(), null, 'not before the set time');
  clock = ist('2026-11-04', 7, 31);
  assert.equal(await s.tick(), 'done');
  assert.equal(await s.tick(), null, 'once per day');
  assert.equal(runs, 1);
  const first = s.notifications();
  assert.equal(first.length, 1);
  assert.equal(first[0].text, 'Briefing #1');
  assert.deepEqual(s.notifications(first[0].id), [], 'only newer notifications');

  // Restart the same day: no repeat.
  s = make();
  assert.equal(await s.tick(), null);
  assert.equal(runs, 1);

  // A crash mid-run (claim left behind) becomes "uncertain" and is not retried.
  clock = ist('2026-11-05', 8, 0);
  fs.writeFileSync(path.join(dir, 'schedule.json'), JSON.stringify({ briefing: { date: '2026-11-05', status: 'claimed', at: 'x' } }));
  s = make();
  assert.equal(s.receipt().status, 'uncertain');
  assert.equal(await s.tick(), null);
  assert.equal(runs, 1);

  // Days missed while ARC was off are not replayed: only today counts.
  clock = ist('2026-11-09', 9, 0);
  assert.equal(await s.tick(), 'done');
  assert.equal(await s.tick(), null);
  assert.equal(runs, 2, 'one run, not one per missed day');

  // A failed run is recorded, not retried in a burst.
  clock = ist('2026-11-10', 9, 0);
  fail = true;
  assert.equal(await s.tick(), 'failed');
  assert.equal(await s.tick(), null);
  assert.equal(s.receipt().status, 'failed');
  fail = false;
  settings.set({ briefingTime: null });
  clock = ist('2026-11-11', 9, 0);
  assert.equal(await s.tick(), null, 'turning it off stops it');

  // Through the service: the scheduled briefing proposes nothing and is listed.
  const sdir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-sched-svc-'));
  const port = await freePort();
  let now = ist('2026-11-04', 9, 0);
  const svc = await createArcService({ dataDir: sdir, port, model: fixtureModel(), now: () => now });
  await svc.listen();
  try {
    const control = JSON.parse(fs.readFileSync(path.join(sdir, 'control.json'), 'utf8'));
    const api = async (method, route, body) =>
      (await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { Authorization: `Bearer ${control.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })).json();
    await api('POST', '/v1/settings', { briefingTime: 8 * 60 });
    assert.equal(await svc.scheduler.tick(), 'done');
    const n = await api('GET', '/v1/notifications');
    assert.equal(n.notifications.length, 1);
    assert.match(n.notifications[0].text, /Here's 2026-11-04/);
    assert.match(n.notifications[0].text, /Not included: Grove tasks \(not connected\)/);
    assert.equal(n.briefing.status, 'done');
    assert.equal((await api('GET', '/v1/status')).pending.length, 0, 'no proposal left waiting');
    assert.equal((await api('GET', `/v1/notifications?after=${n.notifications[0].id}`)).notifications.length, 0);
    now += 3600000;
    assert.equal(await svc.scheduler.tick(), null);
  } finally {
    await svc.close();
    fs.rmSync(sdir, { recursive: true, force: true });
  }
  console.log('PASS: ARC scheduler — off by default, set time respected, once per day across restarts, crashed run marked uncertain and not retried, missed days not replayed, failures not retried in bursts, can be turned off, service lists the briefing and leaves no proposal pending.');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
