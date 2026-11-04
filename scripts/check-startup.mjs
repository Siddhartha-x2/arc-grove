import net from 'node:net';
import './check-weekly-planner.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  runStartup,
  startupControl,
  startupUrl,
  warmModel,
  GROVE_ORIGIN,
} from './grove-startup.mjs';
const { initialState } = await import('../work/workflow-tests/planner.mjs');
const { dailyBrief, examPriorityActive } =
  await import('../work/workflow-tests/daily-pilot.mjs');
const { startupBriefing } = await import('../work/workflow-tests/briefing.mjs');
const { validStartup, startupScript } =
  await import('../work/workflow-tests/startup.mjs');
const now = Date.parse('2026-11-02T03:30:00Z');
const state = initialState(true);
state.tasks = [
  {
    id: 'career',
    title: 'Submit internship project',
    subject: 'Projects',
    due: '2026-11-02',
    priority: 'high',
    done: false,
  },
  {
    id: 'college',
    title: 'Read Java',
    subject: 'Java',
    due: '2026-11-08',
    priority: 'medium',
    done: false,
  },
  {
    id: 'done',
    title: 'Finished work',
    subject: 'DSA',
    due: '2026-11-02',
    priority: 'high',
    done: true,
    completedAt: '2026-11-01',
  },
];
const before = structuredClone(state);
const summary = startupBriefing(state, now, 'Alex');
assert.equal(summary.lead.task.id, 'career');
assert.equal(summary.energy, undefined);
assert.equal(summary.available, null);
assert(summary.text.includes('Set your availability'));
assert(summary.text.includes('Submit internship project'));
assert(!summary.text.includes('Finished work'));
assert.deepEqual(state, before);
assert(!examPriorityActive(state, '2026-11-02'));
state.dailyPilot = {
  examMode: false,
  checkins: [],
  history: [],
  preferences: {
    availability: [],
    sessionMinutes: 25,
    breakMinutes: 5,
    dailyLimitMinutes: 120,
    examPriority: 'off',
    postExamDate: '',
    goals: [
      {
        id: 'dsa',
        title: 'DSA practice',
        subject: 'DSA',
        category: 'dsa',
        weeklySessions: 3,
      },
    ],
  },
};
state.tasks.push({
  id: 'dsa',
  title: 'Practice graphs',
  subject: 'DSA',
  due: '2026-11-08',
  priority: 'medium',
  done: false,
});
assert(
  dailyBrief(state, '2026-11-02')
    .ranked.find((p) => p.task.id === 'dsa')
    .reason.includes('DSA practice'),
);
assert.equal(dailyBrief(state, '2026-11-02').ranked[0].task.id, 'career');
assert.equal(startupBriefing(state, now, 'Alex').available, 0);
state.dailyPilot.examOverride = true;
assert(
  examPriorityActive(state, '2026-11-02'),
  'An explicit Home override wins over balanced defaults',
);
state.dailyPilot.examOverride = false;
state.dailyPilot.preferences.examPriority = 'always';
assert(
  !examPriorityActive(state, '2026-11-02'),
  'Turning exam mode off must take effect immediately',
);
assert(!validStartup({ id: 'bad', expiresAt: Date.now() + 1000 }, Date.now()));
assert(
  !validStartup({ id: 'a'.repeat(32), expiresAt: Date.now() - 1 }, Date.now()),
);
assert(
  !validStartup(
    { id: 'a'.repeat(32), expiresAt: Date.now() + 999999 },
    Date.now(),
  ),
);
const url = new URL(
  startupUrl({ code: '12345678', expiresAt: Date.now() + 300000 }),
);
assert.equal(url.origin, GROVE_ORIGIN);
assert(!url.search.includes('12345678'));
let scrubbed = '',
  stored = null;
vm.runInNewContext(startupScript, {
  URLSearchParams,
  Date,
  window: {
    location: { hash: url.hash, pathname: '/', search: '?pilot=1' },
    history: { replaceState: (_, __, value) => (scrubbed = value) },
    sessionStorage: { setItem: (_, value) => (stored = JSON.parse(value)) },
  },
});
assert.equal(scrubbed, '/?pilot=1');
assert.equal(stored.code, '12345678');
assert(validStartup(stored, Date.now()));
console.log(
  'PASS: truthful briefing, dynamic career/DSA priorities, unknown energy/availability, no fabricated work, immutable data and short-lived fragment scrubbing.',
);

let calls = [],
  states = [];
const warm = async (sequence) => {
  calls = [];
  states = [...sequence];
  return warmModel({
    status: async () => ({ state: states.shift() || sequence.at(-1) }),
    execute: async (file, args) => calls.push([file, args]),
    wait: async () => {},
    lmsPath: 'C:/trusted/lms.exe',
  });
};
assert.equal(await warm(['ready']), 'ready');
assert.equal(calls.length, 0);
await warm(['server_offline', 'server_offline', 'model_unloaded', 'ready']);
assert.equal(calls.length, 2);
assert.deepEqual(calls[0][1], [
  'server',
  'start',
  '--port',
  '1235',
  '--bind',
  '127.0.0.1',
]);
assert.equal(calls[1][1].filter((v) => v === 'load').length, 1);
assert.deepEqual(calls[1][1], [
  'load', 'qwen/qwen3.5-9b', '--identifier', 'qwen/qwen3.5-9b',
  '--context-length', '16384', '--yes',
]);
await warm(['model_unsupported', 'model_unsupported']);
assert.equal(calls.length, 0);
await warm(['lm_auth_required', 'lm_auth_required']);
assert.equal(calls.length, 0);
await warm(['server_offline']);
assert.equal(calls.length, 1);
assert.equal(calls[0][1][0], 'server');
console.log(
  'PASS: slow boot, absent server/model, exact port/bind, one load attempt, ready/other-model/auth fallback and bounded retries without duplicate model loads.',
);

const dir = path.resolve(
  `work/startup-test-node-${randomBytes(5).toString('hex')}`,
);
fs.mkdirSync(dir);
fs.writeFileSync(
  path.join(dir, 'settings.json'),
  JSON.stringify({
    version: 1,
    autoConnect: true,
    startModel: false,
    lmsPath: '',
  }),
);
// A free OS-assigned loopback port: the real startup companion on 43177 stays untouched.
const testPort = await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});
assert.notEqual(testPort, 43177);
const testBase = `http://127.0.0.1:${testPort}`;
const opened = [];
let instance;
try {
  instance = await runStartup({
    dataDir: dir,
    port: testPort,
    openBrowser: async (url) => opened.push(url),
  });
  assert.equal(instance.companion.server.address().address, '127.0.0.1');
  assert.equal(opened.length, 1);
  await assert.rejects(
    runStartup({ dataDir: dir, port: testPort, openBrowser: async (url) => opened.push(url) }),
    (e) => e.code === 'EADDRINUSE',
  );
  assert.equal(opened.length, 1);
  const status = await startupControl(dir, 'status');
  assert.equal(status.running, true);
  assert.equal(status.lmStudio, 'http://127.0.0.1:1235');
  for (const headers of [
    { Origin: GROVE_ORIGIN },
    {
      Origin: 'https://evil.invalid',
      'X-Grove-Startup-Key': JSON.parse(
        fs.readFileSync(path.join(dir, 'running.json')),
      ).key,
    },
  ]) {
    assert.equal(
      (
        await fetch(`${testBase}/startup/stop`, {
          method: 'POST',
          headers,
        })
      ).status,
      403,
    );
  }
  assert.equal(
    (
      await fetch(`${testBase}/startup/stop`, {
        method: 'OPTIONS',
        headers: {
          Origin: GROVE_ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'x-grove-startup-key',
        },
      })
    ).status,
    403,
  );
  await startupControl(dir, 'open');
  assert.equal(opened.length, 2);
  const code = new URL(opened[1]).hash.match(/pair=(\d{8})/)[1];
  const paired = await (
    await fetch(`${testBase}/pair`, {
      method: 'POST',
      headers: { Origin: GROVE_ORIGIN, 'X-Grove-Pair-Code': code },
    })
  ).json();
  assert.equal(
    (
      await fetch(`${testBase}/startup/stop`, {
        method: 'POST',
        headers: { Origin: GROVE_ORIGIN, 'X-Grove-Startup-Key': paired.token },
      })
    ).status,
    403,
  );
  const log = fs.readFileSync(path.join(dir, 'startup.log'), 'utf8');
  assert(!log.includes(code));
  assert(!log.includes(paired.token));
  assert(!log.includes('grove-startup='));
  const closed = once(instance.companion.server, 'close');
  await startupControl(dir, 'stop');
  await closed;
  assert(!fs.existsSync(path.join(dir, 'running.json')));
  instance = await runStartup({
    dataDir: dir,
    port: testPort,
    noOpen: true,
    openBrowser: async (url) => opened.push(url),
  });
  assert.equal(opened.length, 2);
  assert.equal((await startupControl(dir, 'status')).running, true);
  console.log(
    'PASS: actual localhost launcher start/stop/restart, one instance/window, authorized controls, CORS/origin rejection, token separation and no credentials in logs.',
  );
} finally {
  if (instance?.companion.server.listening) {
    const closed = once(instance.companion.server, 'close');
    instance.stop();
    await closed;
  }
  for (const name of ['running.json', 'settings.json', 'startup.log'])
    if (fs.existsSync(path.join(dir, name)))
      fs.unlinkSync(path.join(dir, name));
  fs.rmdirSync(dir);
}
